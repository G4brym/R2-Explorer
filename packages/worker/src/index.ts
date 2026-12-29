import { cloudflareAccess } from "@hono/cloudflare-access";
import {
	type OpenAPIObjectConfigV31,
	extendZodWithOpenApi,
	fromHono,
} from "chanfana";
import { type ExecutionContext, Hono, type MiddlewareHandler } from "hono";
import { basicAuth } from "hono/basic-auth";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { timingSafeEqual } from "hono/utils/buffer";
import { z } from "zod";
import { configProblem, retentionDays } from "./foundation/config";
import { migrate } from "./foundation/database";
import { readOnlyMiddleware } from "./foundation/middlewares/readonly";
import { settings } from "./foundation/settings";
import {
	apiErrors,
	errorBody,
	r2Error,
	registerApi,
} from "./modules/api/index";
import { tokenAuth } from "./modules/api/tokens";
import { CopyObject } from "./modules/buckets/copyObject";
import { CreateFolder } from "./modules/buckets/createFolder";
import { CreateShareLink } from "./modules/buckets/createShareLink";
import { DeleteObject } from "./modules/buckets/deleteObject";
import { DeleteShareLink } from "./modules/buckets/deleteShareLink";
import { GetObject } from "./modules/buckets/getObject";
import { GetShareLink, postShare } from "./modules/buckets/getShareLink";
import { HeadObject } from "./modules/buckets/headObject";
import { ListObjects } from "./modules/buckets/listObjects";
import { ListShares } from "./modules/buckets/listShares";
import { MoveObject } from "./modules/buckets/moveObject";
import { AbortUpload } from "./modules/buckets/multipart/abortUpload";
import { CompleteUpload } from "./modules/buckets/multipart/completeUpload";
import { CreateUpload } from "./modules/buckets/multipart/createUpload";
import { PartUpload } from "./modules/buckets/multipart/partUpload";
import { PutMetadata } from "./modules/buckets/putMetadata";
import { PutObject } from "./modules/buckets/putObject";
import { indexBucket, searchFiles } from "./modules/buckets/search";
import { purgeTrash, trash } from "./modules/buckets/transfer";
import { dashboardIndex, dashboardRedirect } from "./modules/dashboard";
import { listMarks, saveMark } from "./modules/marks";
import { registerNotes } from "./modules/notes/index";
import { registerPhotos, scanPhotos } from "./modules/photos/index";
import { GetInfo } from "./modules/server/getInfo";
import { isBucket } from "./modules/shares";
import type {
	AppContext,
	AppEnv,
	AppVariables,
	ConfigInput,
	R2ExplorerConfig,
} from "./types";

export type { ConfigInput, R2ExplorerConfig } from "./types";

function createApp(config: R2ExplorerConfig) {
	extendZodWithOpenApi(z);

	const openapiSchema: OpenAPIObjectConfigV31 = {
		openapi: "3.1.0",
		info: {
			title: "R2 Explorer API",
			version: settings.version,
		},
	};

	if (config.auth?.users) {
		openapiSchema["security"] = [
			{
				basicAuth: [],
			},
		];
	}

	const app = new Hono<{ Bindings: AppEnv; Variables: AppVariables }>();
	app.use("*", async (c, next) => {
		c.set("config", config);
		await next();
	});

	const openapi = fromHono(app, {
		schema: openapiSchema,
		raiseUnknownParameters: true,
		generateOperationIds: false,
	});

	let ready: Promise<void> | undefined;
	const prepare: MiddlewareHandler<{ Bindings: AppEnv }> = async (c, next) => {
		ready ??= migrate(c.env.DB);
		try {
			await ready;
		} catch (error) {
			ready = undefined;
			throw error;
		}
		await next();
	};

	if (config.cors === true) {
		app.use("/api/*", cors());
	}

	// Outside of everything that can fail
	app.use("/api/v2/*", apiErrors);
	app.use("/api/v2/*", tokenAuth);

	if (config.readonly === true) {
		app.use("/api/*", readOnlyMiddleware);
	}

	const publicRead = config.permissions?.some(
		(g) => g.public && g.role === "reader",
	);
	const access = config.auth?.access;
	if (access) {
		const verify = cloudflareAccess(access.team);
		app.use("/api/*", async (c, next) => {
			if (c.get("token")) return next();
			if (
				publicRead &&
				!c.req.header("cf-access-jwt-assertion") &&
				!c.req.header("cookie")?.includes("CF_Authorization=")
			)
				return next();
			return verify(c, async () => {
				const payload = c.get("accessPayload");
				// Service tokens have a name instead of an email
				const identity =
					payload.email || (payload as { common_name?: string }).common_name;
				if (
					!Array.isArray(payload.aud) ||
					!payload.aud.includes(access.audience) ||
					!Number.isFinite(payload.exp) ||
					payload.nbf > Date.now() / 1000 ||
					!identity
				)
					throw new HTTPException(401, { message: "Invalid Access identity" });
				c.set("authentication_type", "cloudflare-access");
				c.set("authentication_username", String(identity));
				await next();
			});
		});
	}

	if (config.auth?.users) {
		const users = [config.auth.users].flat();
		openapi.registry.registerComponent("securitySchemes", "basicAuth", {
			type: "http",
			scheme: "basic",
		});
		const verify = basicAuth({
			invalidUserMessage: "Authentication error: Basic Auth required",
			verifyUser: async (username, password, c: AppContext) => {
				for (const user of users) {
					if (
						user.username === username &&
						(await timingSafeEqual(user.password, password))
					) {
						c.set("authentication_type", "basic-auth");
						c.set("authentication_username", username);
						return true;
					}
				}
				return false;
			},
		});
		app.use("/api/*", (c, next) =>
			c.get("token") || (publicRead && !c.req.header("Authorization"))
				? next()
				: verify(c, next),
		);
	}

	if (config.permissions) {
		app.use("/api/*", async (c, next) => {
			if (
				!["GET", "HEAD"].includes(c.req.method) &&
				!c.get("authentication_username")
			)
				return c.text("Authentication required", 401);
			await next();
			if (!c.res.headers.get("Cache-Control")?.startsWith("private"))
				c.header("Cache-Control", "private, no-store");
		});
	}
	// Only after the request is authorized
	app.use("/api/*", prepare);
	app.use("/share/*", prepare);
	app.use("/api/buckets/:bucket/*", async (c, next) => {
		const name = c.req.param("bucket");
		if (!isBucket(c.env[name]))
			throw new HTTPException(500, {
				message: `Bucket binding not found: ${name}`,
			});
		await next();
	});

	app.onError((error, c) => {
		if (error instanceof HTTPException) {
			// Together with the headers that were already set
			const response = error.getResponse();
			return c.newResponse(response.body, response);
		}
		const known = r2Error(error);
		if (known) return c.text(known[1], known[0]);
		console.error(error);
		return c.text("Internal Server Error", 500);
	});

	registerApi(app);
	openapi.get("/api/server/config", GetInfo);
	app.get("/api/buckets/:bucket/marks", listMarks);
	app.put("/api/buckets/:bucket/marks", saveMark);
	const off = () => {
		throw new HTTPException(404, { message: "This app is turned off" });
	};
	if (config.apps?.notes !== false) registerNotes(app);
	else
		app
			.all("/api/buckets/:bucket/notes", off)
			.all("/api/buckets/:bucket/notes/*", off);
	if (config.apps?.photos !== false) registerPhotos(app);
	else
		for (const path of ["photos", "photos/*", "albums", "albums/*"])
			app.all(`/api/buckets/:bucket/${path}`, off);
	app.get("/api/buckets/:bucket/search/files", searchFiles);
	app.get("/api/buckets/:bucket/trash", trash);
	app.post("/api/buckets/:bucket/trash", trash);

	openapi.get("/api/buckets/:bucket", ListObjects);
	openapi.post("/api/buckets/:bucket/move", MoveObject);
	openapi.post("/api/buckets/:bucket/copy", CopyObject);
	openapi.post("/api/buckets/:bucket/folder", CreateFolder);
	openapi.post("/api/buckets/:bucket/upload", PutObject);
	openapi.post("/api/buckets/:bucket/multipart/create", CreateUpload);
	openapi.post("/api/buckets/:bucket/multipart/upload", PartUpload);
	openapi.post("/api/buckets/:bucket/multipart/complete", CompleteUpload);
	openapi.post("/api/buckets/:bucket/multipart/abort", AbortUpload);
	openapi.post("/api/buckets/:bucket/delete", DeleteObject);
	openapi.on("head", "/api/buckets/:bucket/:key", HeadObject);
	openapi.get("/api/buckets/:bucket/:key/head", HeadObject); // There are some issues with calling the head method

	// Share link routes
	openapi.post("/api/buckets/:bucket/:key/share", CreateShareLink);
	openapi.get("/api/buckets/:bucket/shares", ListShares);
	openapi.delete("/api/buckets/:bucket/share/:shareId", DeleteShareLink);

	// These object routes should be defined last
	openapi.get("/api/buckets/:bucket/:key", GetObject);
	openapi.post("/api/buckets/:bucket/:key", PutMetadata);

	// Public share access (no authentication required)
	openapi.get("/share/:shareId", GetShareLink);
	app.post("/share/:shareId", postShare);

	// Never answer API requests with the dashboard HTML
	app.all("/api/*", () =>
		Response.json({ msg: "404, not found!" }, { status: 404 }),
	);

	openapi.get("/", dashboardIndex);
	openapi.get("*", dashboardRedirect);

	app.all("*", () =>
		Response.json({ msg: "404, not found!" }, { status: 404 }),
	);

	return app;
}

type App = { app?: ReturnType<typeof createApp>; config: R2ExplorerConfig };

export function R2Explorer(input: ConfigInput = {}) {
	const apps = new WeakMap<object, App>();

	function load(env: AppEnv): App & { problem: string | null } {
		let entry = apps.get(env);
		if (!entry) {
			const source = typeof input === "function" ? input(env) : input;
			const config = {
				...source,
				readonly: source.readonly !== false,
				recycleBin: source.recycleBin ?? true,
			};
			const problem = configProblem(config, env);
			if (problem) {
				console.error(`[r2-explorer] ${problem}`);
				return { config, problem };
			}
			entry = { config, app: createApp(config) };
			apps.set(env, entry);
		}
		return { ...entry, problem: null };
	}

	return {
		async fetch(request: Request, env: unknown, context: ExecutionContext) {
			const { app, problem } = load(env as AppEnv);
			const { pathname } = new URL(request.url);
			if (problem !== null && /^\/(api|share)(\/|$)/.test(pathname))
				return Response.json(
					pathname.startsWith("/api/v2/")
						? errorBody("setup_required", problem)
						: { code: "setup_required", message: problem },
					{ status: 503, headers: { "Cache-Control": "no-store" } },
				);
			if (!app)
				return (
					(env as AppEnv).ASSETS?.fetch(request) ??
					new Response(problem, { status: 503 })
				);
			return app.fetch(request, env as AppEnv, context);
		},

		/** Cleans the recycle bin, looks for new photos and refreshes the index. */
		async scheduled(_event: unknown, env: unknown) {
			const { config, problem } = load(env as AppEnv);
			if (problem !== null) return;
			const db = (env as AppEnv).DB;
			await migrate(db);
			await db
				.prepare("DELETE FROM share_attempts WHERE reset_at<?")
				.bind(Date.now())
				.run();
			await db
				.prepare("DELETE FROM tokens WHERE expires_at<?")
				.bind(Date.now() - 30 * 24 * 60 * 60 * 1000)
				.run();
			for (const [name, bucket] of Object.entries(env as AppEnv)) {
				if (!isBucket(bucket)) continue;
				try {
					if (config.recycleBin) {
						let cursor: string | null | undefined;
						for (let i = 0; i < 100 && cursor !== null; i++)
							cursor = await purgeTrash(
								db,
								bucket,
								name,
								retentionDays(config),
								{ cursor },
							);
					}
					if (config.searchIndex)
						for (let i = 0; i < 10; i++)
							if (!(await indexBucket(db, bucket, name))) break;
					if (config.apps?.photos !== false)
						await scanPhotos(db, bucket, name, config);
				} catch (error) {
					console.error(`[r2-explorer] Maintenance of ${name} failed`, error);
				}
			}
		},
	};
}
