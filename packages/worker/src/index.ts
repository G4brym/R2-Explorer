import { searchFiles } from "./modules/buckets/search";
export { indexBucket } from "./modules/buckets/search";
import { cloudflareAccess } from "@hono/cloudflare-access";
import {
	type OpenAPIObjectConfigV31,
	extendZodWithOpenApi,
	fromHono,
} from "chanfana";
import { type ExecutionContext, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { readOnlyMiddleware } from "./foundation/middlewares/readonly";
import { settings } from "./foundation/settings";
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
import { trash } from "./modules/buckets/transfer";
import { dashboardIndex, dashboardRedirect } from "./modules/dashboard";
import { receiveEmail } from "./modules/emails/receiveEmail";
import { SendEmail } from "./modules/emails/sendEmail";
import { GetInfo } from "./modules/server/getInfo";
import type {
	AppContext,
	AppEnv,
	AppVariables,
	BasicAuthType,
	R2ExplorerConfig,
} from "./types";

const warned = new Set<string>();
function warnOnce(message: string) {
	if (warned.has(message)) return;
	warned.add(message);
	console.warn(`[r2-explorer] ${message}`);
}

export function R2Explorer(config?: R2ExplorerConfig) {
	extendZodWithOpenApi(z);
	config = config || {};
	if (config.readonly !== false) config.readonly = true;
	if (!config.basicAuth && !config.cfAccessTeamName)
		warnOnce(
			`No authentication is configured in R2-Explorer: unless something else protects this Worker, anyone with the URL can ${config.readonly ? "read" : "read and change"} your buckets. Version 2.0 will block access until authentication or public access is configured.`,
		);

	const openapiSchema: OpenAPIObjectConfigV31 = {
		openapi: "3.1.0",
		info: {
			title: "R2 Explorer API",
			version: settings.version,
		},
	};

	if (config.basicAuth) {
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

	if (config.cors === true) {
		app.use("/api/*", cors());
	}

	if (config.readonly === true) {
		app.use("/api/*", readOnlyMiddleware);
	}

	const publicRead = config.permissions?.some(
		(g) => g.public && g.role === "reader",
	);
	if (
		config.permissions &&
		config.cfAccessTeamName &&
		(!config.cfAccessAudience || config.basicAuth)
	)
		throw new Error(
			"Use one identity provider and set cfAccessAudience for Access grants",
		);
	if (config.cfAccessTeamName) {
		const verify = cloudflareAccess(config.cfAccessTeamName);
		app.use("/api/*", async (c, next) => {
			if (
				publicRead &&
				!c.req.header("cf-access-jwt-assertion") &&
				!c.req.header("cookie")?.includes("CF_Authorization=")
			)
				return next();
			return verify(c, async () => {
				const payload = c.get("accessPayload");
				if (
					config.cfAccessAudience &&
					(!Array.isArray(payload.aud) ||
						!payload.aud.includes(config.cfAccessAudience) ||
						!Number.isFinite(payload.exp) ||
						payload.nbf > Date.now() / 1000 ||
						!payload.email)
				)
					throw new HTTPException(401, { message: "Invalid Access identity" });
				c.set("authentication_type", "cloudflare-access");
				c.set("authentication_username", c.get("accessPayload").email);
				await next();
			});
		});
	}

	if (config.basicAuth) {
		openapi.registry.registerComponent("securitySchemes", "basicAuth", {
			type: "http",
			scheme: "basic",
		});
		const verify = basicAuth({
			invalidUserMessage: "Authentication error: Basic Auth required",
			verifyUser: (username, password, c: AppContext) => {
				const users = (
					Array.isArray(c.get("config").basicAuth)
						? c.get("config").basicAuth
						: [c.get("config").basicAuth]
				) as BasicAuthType[];

				for (const user of users) {
					if (user.username === username && user.password === password) {
						c.set("authentication_type", "basic-auth");
						c.set("authentication_username", username);
						return true;
					}
				}

				return false;
			},
		});
		app.use("/api/*", (c, next) =>
			publicRead && !c.req.header("Authorization") ? next() : verify(c, next),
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
			c.header("Cache-Control", "private, no-store");
		});
	}
	openapi.get("/api/server/config", GetInfo);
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

	openapi.post("/api/emails/send", SendEmail);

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

	return {
		// TODO: improve event type
		async email(
			event: { raw: unknown; rawSize: unknown },
			env: AppEnv,
			context: ExecutionContext,
		) {
			warnOnce(
				"Email support is deprecated and will be removed in version 2.0. Emails already stored in your bucket will not be deleted.",
			);
			await receiveEmail(event, env, context, config);
		},
		async fetch(request: Request, env: unknown, context: ExecutionContext) {
			return app.fetch(request, env as AppEnv, context);
		},
	};
}
