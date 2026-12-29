import {
	createExecutionContext,
	env,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { R2Explorer } from "../../src";
import type { ConfigInput, R2ExplorerConfig } from "../../src/types";

const name = "MY_TEST_BUCKET_1";
const bucket = env[name] as R2Bucket;
const base = `/api/v2/buckets/${name}`;
const users = [
	{ username: "admin", password: "pw" },
	{ username: "anna", password: "pw" },
];
const open: R2ExplorerConfig = { public: true, readonly: false };
const secured: R2ExplorerConfig = { auth: { users }, readonly: false };
const limited: R2ExplorerConfig = {
	...secured,
	permissions: [
		{ bucket: name, role: "admin", user: "admin" },
		{ bucket: name, role: "editor", user: "anna", prefix: "team/" },
	],
};
const basic = (user: string) => ({
	Authorization: `Basic ${btoa(`${user}:pw`)}`,
});
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function call(
	path: string,
	method = "GET",
	body?: unknown,
	config: ConfigInput = open,
	headers: Record<string, string> = {},
) {
	const raw = typeof body === "string" || body === undefined;
	const context = createExecutionContext();
	const response = await R2Explorer(config).fetch(
		new Request(`http://localhost${path}`, {
			method,
			body: raw ? (body as string) : JSON.stringify(body),
			headers: {
				...(raw ? {} : { "Content-Type": "application/json" }),
				...(typeof body === "string"
					? { "Content-Length": String(body.length) }
					: {}),
				...headers,
			},
		}),
		env,
		context,
	);
	await waitOnExecutionContext(context);
	// The storage of each test needs every body to be read
	const content = await response.arrayBuffer();
	return new Response(content.byteLength ? content : null, response);
}
const error = async (response: Response) => {
	const { error } = await response.json<{
		error: { code: string; message: string };
	}>();
	expect(error.message).toBeTruthy();
	return `${response.status} ${error.code}`;
};
async function token(
	options: object,
	user = "admin",
	config: ConfigInput = secured,
) {
	const response = await call(
		"/api/v2/tokens",
		"POST",
		{ name: "test", ...options },
		config,
		basic(user),
	);
	expect(response.status).toBe(201);
	return response.json<{ id: string; token: string }>();
}

beforeEach(async () => {
	const { objects } = await bucket.list();
	if (objects.length) await bucket.delete(objects.map((o) => o.key));
	vi.restoreAllMocks();
});

describe("Objects", () => {
	const path = `${base}/objects/a%20folder/%C3%A7%23%3F.txt`;
	const key = "a folder/ç#?.txt";

	it("uses readable paths to write, read, change and delete", async () => {
		const created = await call(path, "PUT", "hello", open, {
			"Content-Type": "text/plain",
			"Cache-Control": "max-age=60",
			"X-Meta-Author": "me",
		});
		expect(created.status).toBe(201);
		expect(await created.json()).toMatchObject({
			key,
			size: 5,
			httpMetadata: { contentType: "text/plain", cacheControl: "max-age=60" },
			customMetadata: { author: "me" },
		});
		const read = await call(path);
		expect(await read.text()).toBe("hello");
		const etag = read.headers.get("etag") ?? "";
		const same = await call(path, "GET", undefined, open, {
			"If-None-Match": etag,
		});
		expect(same.status).toBe(304);
		const part = await call(path, "GET", undefined, open, {
			Range: "bytes=1-2",
		});
		expect([part.status, await part.text()]).toEqual([206, "el"]);
		const head = await call(path, "HEAD");
		expect(head.headers.get("content-length")).toBe("5");
		expect(await head.text()).toBe("");
		expect((await call(`${base}/objects/no`, "HEAD")).status).toBe(404);

		const patched = await call(path, "PATCH", {
			customMetadata: { b: "1" },
		});
		expect(await patched.json()).toMatchObject({
			httpMetadata: { contentType: "text/plain" },
			customMetadata: { b: "1" },
		});
		expect((await call(path, "DELETE")).status).toBe(204);
		expect(await bucket.head(key)).toBeNull();
		expect(
			(await bucket.list({ prefix: ".r2-explorer/trash/" })).objects,
		).toHaveLength(1);
	});

	it("writes only when the condition matches", async () => {
		const create = { "If-None-Match": "*" };
		expect((await call(path, "PUT", "1", open, create)).status).toBe(201);
		expect(await error(await call(path, "PUT", "2", open, create))).toBe(
			"412 precondition_failed",
		);
		const stale = { "If-Match": '"00000000000000000000000000000000"' };
		expect(await error(await call(path, "PUT", "2", open, stale))).toBe(
			"412 precondition_failed",
		);
	});

	it("lists by page and by folder", async () => {
		for (const k of ["a/1", "a/2", "b"]) await bucket.put(k, "x");
		const list = async (query: string) =>
			(await call(`${base}/objects?${query}`)).json<any>();
		const first = await list("limit=2");
		expect(first.objects.map((o: any) => o.key)).toEqual(["a/1", "a/2"]);
		const second = await list(`cursor=${encodeURIComponent(first.cursor)}`);
		expect(second).toMatchObject({ objects: [{ key: "b" }], cursor: null });
		expect(await list("delimiter=/")).toMatchObject({
			objects: [{ key: "b" }],
			prefixes: ["a/"],
		});
	});

	it("copies and moves", async () => {
		await bucket.put("a", "1");
		await bucket.put("b", "2");
		const send = (action: string, body: object) =>
			call(`${base}/${action}`, "POST", body);
		expect(await error(await send("copy", { from: "a", to: "b" }))).toBe(
			"409 conflict",
		);
		expect((await send("copy", { from: "a", to: "c/d" })).status).toBe(200);
		expect(
			await (await send("move", { from: "a", to: "b", replace: true })).json(),
		).toMatchObject({ key: "b", size: 1 });
		expect(await bucket.head("a")).toBeNull();
		expect(await error(await send("move", { from: "no", to: "x" }))).toBe(
			"404 not_found",
		);
	});

	it("uploads in parts", async () => {
		const started = await call(`${base}/uploads`, "POST", {
			key: "big file",
			httpMetadata: { contentType: "text/plain" },
		});
		const { id } = await started.json<{ id: string }>();
		const url = `${base}/uploads/${encodeURIComponent(id)}`;
		const part = await call(`${url}/parts/1?key=big%20file`, "PUT", "content");
		const done = await call(`${url}/complete`, "POST", {
			key: "big file",
			parts: [await part.json()],
		});
		expect(await done.json()).toMatchObject({ key: "big file", size: 7 });
		expect(
			await error(
				await call(`${url}/complete`, "POST", {
					key: "big file",
					parts: [{ partNumber: 1, etag: "x" }],
				}),
			),
		).toBe("404 not_found");
	});

	it("manages share links", async () => {
		await bucket.put("a.txt", "shared");
		const created = await call(`${base}/shares`, "POST", {
			key: "a.txt",
			maxDownloads: 2,
		});
		const { id, url } = await created.json<{ id: string; url: string }>();
		expect(await (await call(new URL(url).pathname)).text()).toBe("shared");
		const { shares } = await (await call(`${base}/shares`)).json<any>();
		expect(shares.find((s: any) => s.id === id)).toMatchObject({
			key: "a.txt",
			downloads: 1,
			maxDownloads: 2,
			hasPassword: false,
		});
		expect((await call(`${base}/shares/${id}`, "DELETE")).status).toBe(204);
		expect(await error(await call(`${base}/shares/${id}`, "DELETE"))).toBe(
			"404 not_found",
		);
	});
});

it("keeps the metadata that isn't mentioned", async () => {
	await bucket.put("a", "x", {
		httpMetadata: { contentType: "text/plain", cacheControl: "no-cache" },
		customMetadata: { a: "1", b: "2" },
	});
	const response = await call(`${base}/objects/a`, "PATCH", {
		httpMetadata: { contentLanguage: "pt", cacheControl: null },
		customMetadata: { b: null, c: "3" },
	});
	const data = await response.json<any>();
	expect(data.httpMetadata).toEqual({
		contentType: "text/plain",
		contentLanguage: "pt",
	});
	expect(data.customMetadata).toEqual({ a: "1", c: "3" });
});

it("respects If-Match everywhere", async () => {
	const saved = await bucket.put("a", "x");
	const send = (method: string, etag: string, body?: unknown) =>
		call(`${base}/objects/a`, method, body, open, { "If-Match": etag });
	const patch = { customMetadata: { a: "1" } };
	for (const [method, body] of [["GET"], ["PATCH", patch], ["DELETE"]] as const)
		expect(await error(await send(method, '"other"', body))).toBe(
			"412 precondition_failed",
		);
	expect(await error(await send("GET", "unquoted"))).toBe(
		"400 invalid_request",
	);
	expect((await send("GET", saved.httpEtag)).status).toBe(200);
	expect((await send("DELETE", saved.httpEtag)).status).toBe(204);
});

it("explains mistakes instead of asking to try again", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const long = "x".repeat(1025);
	await bucket.put("a", "x");
	for (const response of [
		call(`${base}/objects/${long}`),
		call(`${base}/objects/${long}`, "PUT", "x"),
		call(`${base}/copy`, "POST", { from: "a", to: long }),
		call(`${base}/objects/a`, "PATCH", {
			customMetadata: { a: "x".repeat(9000) },
		}),
		call(`${base}/shares`, "POST", { key: "a", expiresIn: 1e13 }),
	])
		expect(await error(await response)).toBe("400 invalid_request");
});

it("lists links with dates that are too large", async () => {
	await call(`${base}/shares`);
	await env.DB.prepare("INSERT INTO shares VALUES(?,?,?,?,?,?,?,?,?)")
		.bind("d".repeat(32), name, "a", 1e17, null, 0, 0, "x", Date.now())
		.run();
	const response = await call(`${base}/shares`);
	expect(response.status).toBe(200);
	expect((await response.json<any>()).shares[0].expiresAt).toBeNull();
});

it("answers every error in the same format", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const cases: [Promise<Response>, string][] = [
		[call("/api/v2/nothing"), "404 not_found"],
		[call("/api/v2/buckets/DB/objects"), "404 not_found"],
		[call(`${base}/objects/no.txt`), "404 not_found"],
		[call(`${base}/objects/%E0%A4%A`), "400 invalid_request"],
		[call(`${base}/objects/`), "400 invalid_request"],
		[call(`${base}/objects?limit=0`), "400 invalid_request"],
		[call(`${base}/copy`, "POST", { from: "a" }), "400 invalid_request"],
		[
			call(`${base}/copy`, "POST", '{"from":"a","to":"b"}', open, {
				"Content-Type": "text/plain",
			}),
			"415 unsupported_media_type",
		],
		[call(`${base}/objects`, "GET", undefined, secured), "401 unauthorized"],
		[call(`${base}/objects/a`, "PUT", "x", { public: true }), "403 read_only"],
		[call(`${base}/objects`, "GET", undefined, {}), "503 setup_required"],
	];
	for (const [response, expected] of cases)
		expect(await error(await response)).toBe(expected);
	vi.spyOn(bucket.constructor.prototype, "list").mockRejectedValueOnce(
		new Error("internal detail"),
	);
	const response = await call(`${base}/objects`);
	expect(response.status).toBe(500);
	expect(await response.text()).not.toContain("internal detail");
});

describe("Access tokens", () => {
	const get = (
		secret: string,
		path = "/objects",
		config: ConfigInput = secured,
	) => call(base + path, "GET", undefined, config, bearer(secret));
	const put = (secret: string, key: string, config: ConfigInput = secured) =>
		call(`${base}/objects/${key}`, "PUT", "x", config, bearer(secret));

	it("give only the chosen access, and stop when revoked", async () => {
		await bucket.put("in/a", "1");
		await bucket.put("out", "2");
		const reader = await token({ bucket: name, prefix: "in/" });
		expect((await get(reader.token, "/objects/in/a")).status).toBe(200);
		expect(await error(await get(reader.token, "/objects/out"))).toBe(
			"403 forbidden",
		);
		expect(await error(await put(reader.token, "in/b"))).toBe("403 forbidden");
		const { objects } = await (
			await get(reader.token, "/objects?prefix=in/")
		).json<any>();
		expect(objects).toHaveLength(1);
		const editor = await token({ role: "editor" });
		expect((await put(editor.token, "new")).status).toBe(201);
		expect(await error(await get(editor.token, "/shares"))).toBe(
			"403 forbidden",
		);
		expect(
			await error(await get(editor.token, "/objects/.r2-explorer/x")),
		).toBe("403 forbidden");
		const other = await token({ bucket: "MY_TEST_BUCKET_2" });
		expect(await error(await get(other.token))).toBe("404 not_found");

		const { tokens } = await (
			await call("/api/v2/tokens", "GET", undefined, secured, basic("admin"))
		).json<any>();
		expect(tokens.find((t: any) => t.id === reader.id)).toMatchObject({
			role: "reader",
			prefix: "in/",
			user: "admin",
		});
		expect(JSON.stringify(tokens)).not.toContain(reader.token);
		const stored = await env.DB.prepare("SELECT * FROM tokens").all();
		expect(JSON.stringify(stored.results)).not.toContain(reader.token.slice(4));

		// Also on instances where files can't change
		const revoke = await call(
			`/api/v2/tokens/${reader.id}`,
			"DELETE",
			undefined,
			{ auth: { users } },
			basic("admin"),
		);
		expect(revoke.status).toBe(204);
		expect(await error(await get(reader.token))).toBe("401 unauthorized");
	});

	it("are limited to a folder, not to names that start the same", async () => {
		await bucket.put("team/a", "1");
		await bucket.put("team-secret/a", "1");
		for (const prefix of ["team", "/team/"]) {
			const { token: secret } = await token({ prefix });
			expect((await get(secret, "/objects/team/a")).status).toBe(200);
			expect((await get(secret, "/objects/team-secret/a")).status).toBe(403);
		}
	});

	it("never have more access than their owner", async () => {
		await bucket.put("team/a", "1");
		await bucket.put("other/a", "1");
		const anna = await token({ role: "admin" }, "anna", limited);
		expect((await put(anna.token, "team/b", limited)).status).toBe(201);
		for (const path of ["/objects/other/a", "/shares"])
			expect(await error(await get(anna.token, path, limited))).toBe(
				"403 forbidden",
			);
		// Removed from the configuration
		const without = { ...limited, auth: { users: users.slice(0, 1) } };
		expect(await error(await get(anna.token, "/objects", without))).toBe(
			"401 unauthorized",
		);
	});

	it("are private to each person, except for administrators", async () => {
		const mine = await token({}, "admin", limited);
		const as = (user: string, path = "", method = "GET") =>
			call(`/api/v2/tokens${path}`, method, undefined, limited, basic(user));
		const ids = async (user: string) =>
			(await (await as(user)).json<any>()).tokens.map((t: any) => t.id);
		expect(await ids("anna")).not.toContain(mine.id);
		expect(await ids("admin")).toContain(mine.id);
		expect(await error(await as("anna", `/${mine.id}`, "DELETE"))).toBe(
			"404 not_found",
		);
		// Neither from another token, nor without signing in
		const manage = (config: ConfigInput, headers = {}) =>
			call("/api/v2/tokens", "POST", { name: "x" }, config, headers);
		expect(await error(await manage(limited, bearer(mine.token)))).toBe(
			"403 forbidden",
		);
		expect(await error(await manage(open))).toBe("403 forbidden");
	});

	it("expire, and only work in this API", async () => {
		const { token: secret } = await token({ expiresIn: 1 });
		expect((await get(secret)).status).toBe(200);
		const old = await call(
			`/api/buckets/${name}`,
			"GET",
			undefined,
			secured,
			bearer(secret),
		);
		expect(old.status).toBeGreaterThanOrEqual(400);
		vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 3600e3);
		expect(await error(await get(secret))).toBe("401 unauthorized");
		expect(await error(await get(`r2e_${"0".repeat(64)}`))).toBe(
			"401 unauthorized",
		);
		expect(await error(await get("anything"))).toBe("401 unauthorized");
	});
});
