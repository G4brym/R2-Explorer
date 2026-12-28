import type { Hono, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { parseMetadata } from "../../foundation/dates";
import {
	allowed,
	canBrowse,
	grants,
	requireKey,
} from "../../foundation/permissions";
import type { AppContext, AppEnv, AppVariables } from "../../types";
import { maxExpiry, saveShare } from "../buckets/createShareLink";
import { deleteObject } from "../buckets/deleteObject";
import { deleteShare } from "../buckets/deleteShareLink";
import { serveObject } from "../buckets/getObject";
import { listShares } from "../buckets/listShares";
import { moveObject } from "../buckets/moveObject";
import { transfer, write } from "../buckets/transfer";
import { photoAdded } from "../photos/index";
import { isBucket } from "../shares";
import { jsonBody } from "./body";
import { createToken, deleteToken, listTokens } from "./tokens";

type Env = { Bindings: AppEnv; Variables: AppVariables };

const codes: Record<number, string> = {
	400: "invalid_request",
	401: "unauthorized",
	403: "forbidden",
	404: "not_found",
	409: "conflict",
	411: "length_required",
	412: "precondition_failed",
	415: "unsupported_media_type",
	416: "range_not_satisfiable",
	429: "too_many_requests",
	503: "unavailable",
};

/** R2 errors that aren't failures of the server, by the number in the message. */
const r2Errors: Record<string, [400 | 404 | 429, string]> = {
	10007: [404, "File not found"],
	10011: [400, "Every part except the last needs at least 5 MB"],
	10012: [400, "The metadata is too large, the limit is 8192 bytes"],
	10013: [400, "The body is incomplete"],
	10020: [400, "The file name is too long or has invalid characters"],
	10024: [404, "Upload not found"],
	10025: [400, "One of the parts doesn't exist"],
	10048: [400, "Every part except the last needs the same size"],
	10058: [429, "Too many requests, try again in a moment"],
	100100: [400, "The file is too large"],
};

export const r2Error = (error: unknown) =>
	error instanceof Error
		? r2Errors[/\((\d+)\)\s*$/.exec(error.message)?.[1] ?? ""]
		: undefined;

export const errorBody = (code: string, message: string) => ({
	error: { code, message },
});

/** Every error has the same format: `{ error: { code, message } }`. */
export const apiErrors: MiddlewareHandler<Env> = async (c, next) => {
	await next();
	const { res } = c;
	if (res.status < 400) return;
	const text = await res.text();
	let message = text;
	let { status } = res;
	let code = codes[status] ?? "error";
	try {
		const data = JSON.parse(text);
		const [first] = data.errors ?? [];
		message = first?.message ?? data.msg ?? data.message ?? "";
		if (first?.code === 10005) {
			code = "read_only";
			status = 403;
		}
	} catch {}
	if (status >= 500) {
		code = "internal_error";
		message = "Something went wrong, try again";
	}
	const headers = new Headers(res.headers);
	headers.delete("content-length");
	headers.set("content-type", "application/json");
	// Without this Hono merges the old headers
	c.res = undefined;
	c.res = new Response(JSON.stringify(errorBody(code, message || code)), {
		status,
		headers,
	});
};

const fail = (status: 400 | 404 | 409 | 411 | 412, message: string): never => {
	throw new HTTPException(status, { message });
};

const name = (c: AppContext) => c.req.param("bucket") ?? "";

/** The limit of R2. */
const validKey = (key: string) => new TextEncoder().encode(key).length <= 1024;
const checkKey = (key: string) =>
	validKey(key) ? key : fail(400, "The file name is too long");
const keyField = z
	.string()
	.min(1)
	.refine(validKey, "The file name is too long");

/** Values of `If-Match` and `If-None-Match`: `*` or ETags with their quotes. */
function etags(c: AppContext, header: string) {
	const value = c.req.header(header)?.trim();
	if (!value) return null;
	if (!/^(\*|(W\/)?"[^"]*"(\s*,\s*(W\/)?"[^"]*")*)$/.test(value))
		fail(400, `${header} needs the ETag with its quotes`);
	return value;
}
/** Stops when the file isn't the version this person knows. */
async function requireMatch(c: AppContext, key: string) {
	const value = etags(c, "If-Match");
	if (!value) return;
	const object = await c.env[name(c)].head(key);
	if (!object || (value !== "*" && !value.includes(object.httpEtag)))
		fail(412, "The file doesn't match the condition");
}

/** The path after `/objects/`, with its slashes. */
function objectKey(c: AppContext) {
	const { pathname } = new URL(c.req.url);
	const path = pathname.split("/").slice(6).join("/");
	let key = "";
	try {
		key = decodeURIComponent(path);
	} catch {
		fail(400, "The path isn't correctly encoded");
	}
	return checkKey(key || fail(400, "The file name is missing"));
}

/** Null when there is none, or when it's too far away to be a valid date. */
const date = (time?: number) =>
	time && time <= 8.64e15 ? new Date(time).toISOString() : null;

const describe = (object: R2Object) => ({
	key: object.key,
	size: object.size,
	etag: object.httpEtag,
	uploaded: object.uploaded.toISOString(),
	httpMetadata: object.httpMetadata ?? {},
	customMetadata: object.customMetadata ?? {},
});

const metadata = z.object({
	httpMetadata: z
		.object({
			contentType: z.string().nullable(),
			contentLanguage: z.string().nullable(),
			contentDisposition: z.string().nullable(),
			contentEncoding: z.string().nullable(),
			cacheControl: z.string().nullable(),
			cacheExpiry: z.iso.datetime({ offset: true }).nullable(),
		})
		.partial()
		.strict()
		.optional(),
	customMetadata: z.record(z.string(), z.string().nullable()).optional(),
});
/** Keeps what isn't mentioned, and removes what is null. */
const merge = <T>(old: object | undefined, changes: object = {}) =>
	Object.fromEntries(
		Object.entries({ ...old, ...changes }).filter(
			([, value]) => value !== null,
		),
	) as T;

const destination = z.object({
	from: keyField,
	to: keyField,
	replace: z.boolean().default(false),
});

async function listObjects(c: AppContext) {
	const bucket = name(c);
	const { prefix = "", delimiter, cursor, limit = "1000" } = c.req.query();
	if (!canBrowse(c, bucket, prefix)) requireKey(c, bucket, prefix, false);
	const max = Number(limit);
	if (!Number.isInteger(max) || max < 1 || max > 1000)
		fail(400, "limit must be between 1 and 1000");
	const page = await c.env[bucket]
		.list({
			prefix,
			delimiter: delimiter || undefined,
			cursor: cursor || undefined,
			limit: max,
			include: ["httpMetadata", "customMetadata"],
		} as R2ListOptions)
		.catch((error) => {
			if (cursor) return fail(400, "Invalid cursor");
			throw error;
		});
	return c.json({
		objects: page.objects
			.filter((object) => allowed(c, bucket, object.key))
			.map(describe),
		prefixes: page.delimitedPrefixes.filter((path) =>
			canBrowse(c, bucket, path),
		),
		cursor: page.truncated ? page.cursor : null,
	});
}

async function putObject(c: AppContext) {
	const bucket = name(c);
	const key = objectKey(c);
	requireKey(c, bucket, key);
	const { headers, body } = c.req.raw;
	if (body && !headers.has("content-length"))
		fail(411, "Content-Length is required");
	const customMetadata: Record<string, string> = {};
	for (const [header, value] of headers)
		if (header.startsWith("x-meta-")) customMetadata[header.slice(7)] = value;
	const onlyIf = new Headers();
	for (const header of ["If-Match", "If-None-Match"]) {
		const value = etags(c, header);
		if (value) onlyIf.set(header, value);
	}
	const saved = await c.env[bucket].put(key, body ?? "", {
		httpMetadata: headers,
		customMetadata,
		onlyIf: [...onlyIf].length ? onlyIf : undefined,
	});
	if (!saved) return fail(412, "The file doesn't match the condition");
	await photoAdded(c, bucket, saved);
	return c.json(describe(saved), 201);
}

async function patchObject(c: AppContext) {
	const bucket = name(c);
	const key = objectKey(c);
	requireKey(c, bucket, key);
	const data = await jsonBody(c, metadata);
	await requireMatch(c, key);
	const object = await c.env[bucket].head(key);
	if (!object) return fail(404, "File not found");
	const saved = await write(
		c.env[bucket],
		object,
		key,
		{
			httpMetadata: parseMetadata(
				merge(object.httpMetadata, data.httpMetadata),
			),
			customMetadata: merge(object.customMetadata, data.customMetadata),
		},
		true,
	);
	return c.json(describe(saved as R2Object));
}

function resume(c: AppContext, key: string) {
	if (!key) fail(400, "key is required");
	requireKey(c, name(c), key);
	return c.env[name(c)].resumeMultipartUpload(key, c.req.param("id") ?? "");
}

export function registerApi(app: Hono<Env>) {
	const base = "/api/v2/buckets/:bucket" as const;

	app.get("/api/v2/tokens", listTokens);
	app.post("/api/v2/tokens", createToken);
	app.delete("/api/v2/tokens/:id", deleteToken);

	app.get("/api/v2/buckets", (c) =>
		c.json({
			buckets: Object.entries(c.env)
				.filter(([, value]) => isBucket(value))
				.map(([bucket]) => ({
					name: bucket,
					access: grants(c, bucket).map(({ role, prefix = "" }) => ({
						role,
						prefix,
					})),
				}))
				.filter(({ access }) => access.length),
		}),
	);
	const known: MiddlewareHandler<Env> = async (c, next) => {
		// Same answer for buckets this person can't see
		if (!isBucket(c.env[name(c)]) || !grants(c, name(c)).length)
			fail(404, "Bucket not found");
		await next();
	};
	app.use(`${base}/*`, known);

	app.get(`${base}/objects`, listObjects);
	app.get(`${base}/objects/*`, async (c) => {
		const key = objectKey(c);
		requireKey(c, name(c), key, false);
		etags(c, "If-None-Match");
		await requireMatch(c, key);
		return serveObject(c, name(c), key);
	});
	app.put(`${base}/objects/*`, putObject);
	app.patch(`${base}/objects/*`, patchObject);
	app.delete(`${base}/objects/*`, async (c) => {
		const key = objectKey(c);
		requireKey(c, name(c), key);
		await requireMatch(c, key);
		await deleteObject(c, name(c), key);
		return c.body(null, 204);
	});
	app.post(`${base}/copy`, async (c) => {
		const { from, to, replace } = await jsonBody(c, destination);
		requireKey(c, name(c), from, false);
		requireKey(c, name(c), to);
		const copy = await transfer(c.env[name(c)], from, to, false, replace);
		await photoAdded(c, name(c), copy);
		return c.json(describe(copy));
	});
	app.post(`${base}/move`, async (c) => {
		const { from, to, replace } = await jsonBody(c, destination);
		return c.json(describe(await moveObject(c, name(c), from, to, replace)));
	});

	app.post(`${base}/uploads`, async (c) => {
		const data = await jsonBody(c, metadata.extend({ key: keyField }));
		requireKey(c, name(c), data.key);
		const { uploadId, key } = await c.env[name(c)].createMultipartUpload(
			data.key,
			{
				httpMetadata: parseMetadata(merge({}, data.httpMetadata)),
				customMetadata: merge({}, data.customMetadata),
			},
		);
		return c.json({ id: uploadId, key }, 201);
	});
	app.put(`${base}/uploads/:id/parts/:part`, async (c) => {
		const target = resume(c, c.req.query("key") ?? "");
		const part = Number(c.req.param("part"));
		const { body, headers } = c.req.raw;
		if (!Number.isInteger(part) || part < 1 || part > 10_000)
			fail(400, "Part numbers go from 1 to 10000");
		if (!body || !headers.has("content-length"))
			return fail(411, "Content-Length is required");
		return c.json(await target.uploadPart(part, body));
	});
	app.post(`${base}/uploads/:id/complete`, async (c) => {
		const data = await jsonBody(
			c,
			z.object({
				key: z.string().min(1),
				parts: z
					.array(z.object({ partNumber: z.number().int(), etag: z.string() }))
					.min(1),
				replace: z.boolean().default(true),
			}),
		);
		const target = resume(c, data.key);
		// Can't be atomic, R2 has no conditional multipart uploads
		if (!data.replace && (await c.env[name(c)].head(data.key)))
			fail(409, "Destination already exists");
		const saved = await target.complete(data.parts);
		await photoAdded(c, name(c), saved);
		return c.json(describe(saved));
	});
	app.delete(`${base}/uploads/:id`, async (c) => {
		const target = resume(c, c.req.query("key") ?? "");
		await target.abort();
		return c.body(null, 204);
	});

	const link = (
		share: Awaited<ReturnType<typeof listShares>>["shares"][0],
	) => ({
		id: share.shareId,
		url: share.shareUrl,
		key: share.key,
		expiresAt: date(share.expiresAt),
		maxDownloads: share.maxDownloads ?? null,
		downloads: share.currentDownloads,
		hasPassword: share.hasPassword,
		createdBy: share.createdBy,
		createdAt: new Date(share.createdAt).toISOString(),
	});
	app.get(`${base}/shares`, async (c) => {
		const { shares, cursor } = await listShares(
			c,
			name(c),
			c.req.query("cursor"),
		);
		return c.json({ shares: shares.map(link), cursor });
	});
	app.post(`${base}/shares`, async (c) => {
		const { key, ...options } = await jsonBody(
			c,
			z.object({
				key: z.string().min(1),
				password: z.string().min(1).optional(),
				expiresIn: z.number().int().positive().max(maxExpiry).optional(),
				maxDownloads: z.number().int().positive().optional(),
			}),
		);
		const share = await saveShare(c, name(c), key, options);
		return c.json(
			{
				id: share.shareId,
				url: share.shareUrl,
				key,
				expiresAt: date(share.expiresAt),
			},
			201,
		);
	});
	app.delete(`${base}/shares/:id`, async (c) => {
		await deleteShare(c, name(c), c.req.param("id"));
		return c.body(null, 204);
	});

	app.all("/api/v2/*", () => fail(404, "This endpoint doesn't exist"));
}
