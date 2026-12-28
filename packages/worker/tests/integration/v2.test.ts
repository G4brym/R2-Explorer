import { createExecutionContext, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { R2Explorer } from "../../src";
import { migrate } from "../../src/foundation/database";
import { visitor } from "../../src/modules/buckets/getShareLink";
import { write } from "../../src/modules/buckets/transfer";
import { findShare, importShares, revokeShare } from "../../src/modules/shares";
import type { ConfigInput } from "../../src/types";
import { createTestRequest } from "./setup";

const bucket = env.MY_TEST_BUCKET_1 as R2Bucket;
const api = "/api/buckets/MY_TEST_BUCKET_1";
const open = { public: true, readonly: false };

function call(
	path: string,
	method = "GET",
	body?: unknown,
	config: ConfigInput = open,
	headers?: Record<string, string>,
	bindings: object = env,
) {
	return R2Explorer(config).fetch(
		createTestRequest(path, method, body, headers),
		bindings,
		createExecutionContext(),
	);
}

beforeEach(async () => {
	const { objects } = await bucket.list();
	if (objects.length) await bucket.delete(objects.map((o) => o.key));
});

describe("Access", () => {
	const blocked = async (config: ConfigInput, bindings: object = env) => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		await bucket.put("a.txt", "secret");
		for (const path of [`${api}/${btoa("a.txt")}`, "/share/abc", api]) {
			const response = await call(path, "GET", undefined, config, {}, bindings);
			expect(response.status).toBe(503);
			const body = await response.json<{ code: string; message: string }>();
			expect(body.code).toBe("setup_required");
			expect(body.message).not.toContain("hunter2");
			var message = body.message;
		}
		return message;
	};

	it("is blocked until it's configured", async () => {
		expect(await blocked({})).toContain("no authentication");
		expect(await blocked({ public: false, readonly: false })).toContain(
			"public: true",
		);
	});

	it("explains what replaced the old settings", async () => {
		expect(
			await blocked({
				basicAuth: { username: "a", password: "hunter2" },
			} as object),
		).toContain("auth: { users");
		expect(await blocked({ cfAccessTeamName: "x" } as object)).toContain(
			"auth: { access",
		);
	});

	it("is blocked when a secret is missing or the config is ambiguous", async () => {
		const user = { username: "a", password: "hunter2" };
		expect(
			await blocked((e) => ({
				auth: { users: { username: "a", password: e.MISSING } },
			})),
		).toContain("secrets");
		await blocked({ auth: { users: [] } });
		await blocked({ auth: {} } as object);
		await blocked({ public: true, auth: { users: user } });
		await blocked({ auth: { access: { team: "a", audience: "" } } });
		// Would empty the recycle bin
		await blocked({ public: true, recycleBin: {} } as object);
		await blocked({ public: true, recycleBin: { retentionDays: 0 } });
	});

	it("requires the database", async () => {
		expect(await blocked(open, { ...env, DB: undefined })).toContain("`DB`");
	});

	it("reads credentials from the bindings", async () => {
		const config: ConfigInput = (e) => ({
			auth: { users: { username: "a", password: e.SECRET } },
		});
		const login = (password: string) =>
			call(
				"/api/server/config",
				"GET",
				undefined,
				config,
				{ Authorization: `Basic ${btoa(`a:${password}`)}` },
				{ ...env, SECRET: "hunter2" },
			);
		expect((await login("wrong")).status).toBe(401);
		const response = await login("hunter2");
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain("hunter2");
	});

	it("never treats the database as a bucket", async () => {
		expect((await call("/api/buckets/DB")).status).toBe(500);
		expect((await call("/api/buckets/DB/notes")).status).toBe(500);
	});
});

describe("Links created before 2.0", () => {
	const id = "a".repeat(32);
	const file = `.r2-explorer/sharable-links/${id}.json`;
	const old = async (extra = {}) => {
		await bucket.put("file.txt", "content");
		await bucket.put(
			file,
			JSON.stringify({
				bucket: "MY_TEST_BUCKET_1",
				key: "file.txt",
				currentDownloads: 2,
				createdBy: "me",
				createdAt: 1000,
				...extra,
			}),
		);
	};
	const sha = async (text: string) =>
		Array.from(
			new Uint8Array(
				await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
			),
			(b) => b.toString(16).padStart(2, "0"),
		).join("");

	it("keep working, and get a stronger password hash", async () => {
		await old({ passwordHash: await sha("pw"), maxDownloads: 3 });
		expect((await call(`/share/${id}?password=no`)).status).toBe(401);
		const response = await call(`/share/${id}?password=pw`);
		expect(await response.text()).toBe("content");
		expect((await findShare(env.DB, id))?.password_hash).toMatch(/^pbkdf2/);
		expect((await call(`/share/${id}?password=pw`)).status).toBe(403);
	});

	it("are listed, and don't come back after being revoked", async () => {
		await old();
		const list = await (await call(`${api}/shares`)).json<{
			shares: object[];
		}>();
		expect(list.shares).toMatchObject([
			{ shareId: id, currentDownloads: 2, createdBy: "me" },
		]);
		expect((await call(`${api}/share/${id}`, "DELETE")).status).toBe(200);
		expect((await call(`/share/${id}`)).status).toBe(404);
	});
});

it("never imports a link revoked at the same time", async () => {
	const id = "c".repeat(32);
	await bucket.put("file.txt", "content");
	await bucket.put(
		`.r2-explorer/sharable-links/${id}.json`,
		JSON.stringify({ key: "file.txt" }),
	);
	await migrate(env.DB);
	// The file is read, and then someone revokes the link
	const slow = new Proxy(bucket, {
		get(target, name) {
			if (name === "constructor") return { name: "R2Bucket" };
			if (name !== "get") return Reflect.get(target, name).bind(target);
			return async (key: string) => {
				const object = await target.get(key);
				const text = await object?.text();
				await revokeShare(env.DB, target, id);
				return (
					object && { ...object, json: async () => JSON.parse(text ?? "") }
				);
			};
		},
	});
	await importShares(env.DB, slow, "MY_TEST_BUCKET_1");
	expect(await findShare(env.DB, id)).toBeNull();
	expect((await call(`/share/${id}`)).status).toBe(404);
});

it("treats an IPv6 network as one visitor", () => {
	expect(visitor("1.2.3.4")).toBe("1.2.3.4");
	expect(visitor("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2");
	expect(visitor("2001:0DB8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
	expect(visitor("2001:db8::1")).toBe("2001:db8:0:0");
	expect(visitor("::1")).toBe("0:0:0:0");
});

it("doesn't replace files when asked to only create", async () => {
	const upload = () =>
		call(`${api}/upload?key=${btoa("new.txt")}&createOnly=true`, "POST", "x");
	expect((await upload()).status).toBe(200);
	expect((await upload()).status).toBe(409);
	const { uploadId } = await bucket.createMultipartUpload("new.txt");
	const response = await call(`${api}/multipart/complete`, "POST", {
		key: btoa("new.txt"),
		uploadId,
		parts: [],
		createOnly: true,
	});
	expect(response.status).toBe(409);
});

it("edits the metadata of a file that expires", async () => {
	await bucket.put("a.txt", "a");
	const cacheExpiry = "2030-01-01T00:00:00.000Z";
	const response = await call(`${api}/${btoa("a.txt")}`, "POST", {
		customMetadata: {},
		httpMetadata: { cacheExpiry },
	});
	expect(response.status).toBe(200);
	expect(
		(await bucket.head("a.txt"))?.httpMetadata?.cacheExpiry?.toISOString(),
	).toBe(cacheExpiry);
});

it("pages through shares", async () => {
	await bucket.put("file.txt", "content");
	for (let i = 0; i < 27; i++)
		await (await call(`${api}/${btoa("file.txt")}/share`, "POST", {})).text();
	type Page = { shares: { shareId: string }[]; cursor: string };
	const first = await (await call(`${api}/shares`)).json<Page>();
	const second = await (
		await call(`${api}/shares?cursor=${first.cursor}`)
	).json<Page>();
	const ids = [...first.shares, ...second.shares].map((s) => s.shareId);
	expect(first.shares).toHaveLength(25);
	expect(new Set(ids).size).toBe(27);
	expect(second.cursor).toBeNull();
});

it("limits password attempts per visitor", async () => {
	await bucket.put("file.txt", "content");
	const { shareId } = await (
		await call(`${api}/${btoa("file.txt")}/share`, "POST", { password: "pw" })
	).json<{ shareId: string }>();
	const attempt = async (password: string, ip: string) => {
		const response = await call(
			`/share/${shareId}?password=${password}`,
			"GET",
			undefined,
			open,
			{ "cf-connecting-ip": ip },
		);
		await response.text();
		return response.status;
	};
	const statuses = await Promise.all(
		Array.from({ length: 12 }, () => attempt("no", "1.1.1.1")),
	);
	expect(statuses.filter((s) => s === 401)).toHaveLength(10);
	expect(statuses.filter((s) => s === 429)).toHaveLength(2);
	expect(await attempt("pw", "1.1.1.1")).toBe(429);
	expect(await attempt("pw", "2.2.2.2")).toBe(200);
});

describe("Range requests", () => {
	const get = (range: string, extra = {}) =>
		call(`${api}/${btoa("r.txt")}`, "GET", undefined, open, {
			Range: range,
			...extra,
		});
	beforeEach(async () => {
		await bucket.put("r.txt", "0123456789");
	});
	it.each([
		["bytes=2-4", "234", "bytes 2-4/10"],
		["bytes=7-", "789", "bytes 7-9/10"],
		["bytes=-2", "89", "bytes 8-9/10"],
		["bytes=8-99", "89", "bytes 8-9/10"],
		["bytes=-99", "0123456789", "bytes 0-9/10"],
	])("%s", async (range, text, header) => {
		const response = await get(range);
		expect(response.status).toBe(206);
		expect(response.headers.get("content-range")).toBe(header);
		expect(response.headers.get("content-length")).toBe(String(text.length));
		expect(await response.text()).toBe(text);
	});
	it("rejects ranges after the end and ignores the ones it can't serve", async () => {
		for (const range of ["bytes=10-", "bytes=-0"]) {
			const response = await get(range);
			expect(response.status).toBe(416);
			expect(response.headers.get("content-range")).toBe("bytes */10");
		}
		for (const range of [
			"bytes=0-1,4-5",
			"lines=1-2",
			"bytes=5-2",
			"bytes=-",
		]) {
			const response = await get(range);
			expect(response.status).toBe(200);
			expect(await response.text()).toBe("0123456789");
		}
		const changed = await get("bytes=2-4", { "If-Range": '"old"' });
		expect(changed.status).toBe(200);
		await changed.text();
	});
});

describe("Large files", () => {
	const mb = 1024 ** 2;
	it("are copied in parts, with their metadata", async () => {
		const data = new Uint8Array(11 * mb).map((_, i) => i % 251);
		await bucket.put("big", data, { customMetadata: { owner: "me" } });
		const source = (await bucket.head("big")) as R2Object;
		const result = await write(
			bucket,
			source,
			"copy",
			source,
			false,
			mb,
			5 * mb,
		);
		expect(result?.size).toBe(data.length);
		const copy = await bucket.get("copy");
		expect(copy?.customMetadata).toEqual({ owner: "me" });
		const bytes = new Uint8Array((await copy?.arrayBuffer()) as ArrayBuffer);
		expect(bytes.every((b, i) => b === i % 251)).toBe(true);
		// Never replaces unless asked to
		expect(
			await write(bucket, source, "copy", source, false, mb, 5 * mb),
		).toBeNull();
	});
	it("aren't mixed when they change during the copy", async () => {
		await bucket.put("big", new Uint8Array(6 * mb));
		const source = (await bucket.head("big")) as R2Object;
		await bucket.put("big", new Uint8Array(6 * mb).fill(1));
		await expect(
			write(bucket, source, "copy", source, false, mb, 5 * mb),
		).rejects.toThrow("changed");
		expect(await bucket.head("copy")).toBeNull();
	});
});

describe("Recycle bin", () => {
	const remove = (key: string, config: ConfigInput = open) =>
		call(`${api}/delete`, "POST", { key: btoa(key) }, config);
	it("is on by default and is cleaned after the retention", async () => {
		await bucket.put("a.txt", "a");
		await remove("a.txt");
		const count = async () =>
			(await bucket.list({ prefix: ".r2-explorer/trash/" })).objects.length;
		expect(await count()).toBe(1);
		await R2Explorer(open).scheduled({}, env);
		expect(await count()).toBe(1);
		vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 864e5);
		await R2Explorer(open).scheduled({}, env);
		vi.restoreAllMocks();
		expect(await count()).toBe(0);
	});
	it("can delete one entry forever", async () => {
		await bucket.put("a.txt", "a");
		await remove("a.txt");
		const { items } = await (await call(`${api}/trash`)).json<{
			items: { id: string }[];
		}>();
		await call(`${api}/trash`, "POST", { id: items[0].id, purge: true });
		expect((await bucket.list()).objects).toHaveLength(0);
	});
});

it("migrates only once", async () => {
	await migrate(env.DB);
	await env.DB.prepare("INSERT INTO albums VALUES('a','b','keep','',0)").run();
	await migrate(env.DB);
	expect(await env.DB.prepare("SELECT name FROM albums").first("name")).toBe(
		"keep",
	);
});

it("adds what is missing to a database from an earlier version", async () => {
	await migrate(env.DB);
	await env.DB.batch([
		env.DB.prepare("DROP TABLE revoked_shares"),
		env.DB.prepare("UPDATE explorer_meta SET value='1' WHERE name='schema'"),
	]);
	await migrate(env.DB);
	expect(
		(await env.DB.prepare("SELECT * FROM revoked_shares").all()).results,
	).toEqual([]);
});

it("doesn't let one visitor block a link for everyone", async () => {
	await bucket.put("a.txt", "a");
	const created = await call(`${api}/${btoa("a.txt")}/share`, "POST", {
		password: "right",
	});
	const { shareId } = await created.json<{ shareId: string }>();
	const open = (password: string, ip: string) =>
		R2Explorer({ public: true, readonly: false }).fetch(
			new Request(`http://localhost/share/${shareId}?password=${password}`, {
				headers: { "cf-connecting-ip": ip },
			}),
			env,
			createExecutionContext(),
		);
	for (let i = 0; i < 40; i++) await (await open("no", "1.1.1.1")).text();
	const row = await env.DB.prepare(
		"SELECT count FROM share_attempts WHERE share=? AND ip='*'",
	)
		.bind(shareId)
		.first<number>("count");
	expect(row).toBe(10);
	const other = await open("right", "2.2.2.2");
	expect(other.status).toBe(200);
	await other.text();
});

it("imports links created by version 1 after going back", async () => {
	const list = async () =>
		(
			await (await call(`${api}/shares`)).json<{ shares: { key: string }[] }>()
		).shares.map((s) => s.key);
	const old = (id: string, key: string) =>
		bucket.put(
			`.r2-explorer/sharable-links/${id.repeat(32)}.json`,
			JSON.stringify({ key }),
		);
	await old("e", "first");
	expect(await list()).toEqual(["first"]);
	await old("f", "second");
	expect(await list()).toEqual(["first"]);
	vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 3600e3);
	expect((await list()).sort()).toEqual(["first", "second"]);
	vi.restoreAllMocks();
});

it("lists the last deleted files first", async () => {
	const names = ["a", "b", "c"];
	for (const key of names) {
		await bucket.put(key, key);
		await call(`${api}/delete`, "POST", { key: btoa(key) });
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	const { items } = await (await call(`${api}/trash`)).json<{
		items: { id: string; key: string }[];
	}>();
	expect(items.map((item) => item.key)).toEqual(["c", "b", "a"]);
	expect(items[0].id).toMatch(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\//);
});

it("cleans the expired files when the recycle bin opens, behind many new ones", async () => {
	const limit = 0xffffffffffff;
	const entry = (age: number) => {
		const time = (limit - (Date.now() - age * 864e5)).toString(16);
		return `.r2-explorer/trash/${time.slice(0, 8)}-${time.slice(8)}-4000-8000-000000000000/a`;
	};
	await bucket.put(entry(40), "old");
	await bucket.put(entry(1), "new");
	// The date of the object can't be changed, look at the listing instead
	const list = vi.spyOn(bucket, "list");
	await (await call(`${api}/trash`)).text();
	expect(list.mock.calls[0]?.[0]?.startAfter ?? "").toMatch(
		/^\.r2-explorer\/trash\/[a-f0-9]{8}-[a-f0-9]{4}$/,
	);
	const from = String(list.mock.calls[0]?.[0]?.startAfter);
	expect(from > entry(1) && from < entry(40)).toBe(true);
	vi.restoreAllMocks();
});

it("keeps links when files and folders move, and says when one is missing", async () => {
	await bucket.put("a/one.txt", "1");
	await bucket.put("a/b/two.txt", "2");
	const share = async (key: string) =>
		(
			await (
				await call(`${api}/${btoa(key)}/share`, "POST", {})
			).json<{
				shareId: string;
			}>()
		).shareId;
	const ids = [await share("a/one.txt"), await share("a/b/")];
	const move = (oldKey: string, newKey: string) =>
		call(`${api}/move`, "POST", { oldKey: btoa(oldKey), newKey: btoa(newKey) });
	expect((await move("a/one.txt", "c/one.txt")).status).toBe(200);
	expect((await move("a/b/two.txt", "c/b/two.txt")).status).toBe(200);
	expect((await move("a/", "c/")).status).toBe(200);
	const list = async () =>
		(
			await (
				await call(`${api}/shares`)
			).json<{
				shares: { shareId: string; key: string; missing: boolean }[];
			}>()
		).shares;
	const shares = await list();
	expect(ids.map((id) => shares.find((s) => s.shareId === id)?.key)).toEqual([
		"c/one.txt",
		"c/b/",
	]);
	expect(shares.some((s) => s.missing)).toBe(false);
	await bucket.delete("c/one.txt");
	expect((await list()).filter((s) => s.missing).map((s) => s.key)).toEqual([
		"c/one.txt",
	]);
});

it("asks for the password once, and again when it's wrong", async () => {
	await bucket.put("f/relatório.txt", "x");
	const { shareId } = await (
		await call(`${api}/${btoa("f/")}/share`, "POST", { password: "right" })
	).json<{ shareId: string }>();
	const open = (init: RequestInit = {}, query = "") =>
		R2Explorer({ public: true }).fetch(
			new Request(`http://localhost/share/${shareId}${query}`, init),
			env,
			createExecutionContext(),
		);
	const send = (password: string) =>
		open({ method: "POST", body: new URLSearchParams({ password }) });
	const wrong = await send("no");
	expect(wrong.status).toBe(401);
	expect(await wrong.text()).toMatch(
		/Incorrect password.*<form|<form.*Incorrect password/s,
	);
	const right = await send("right");
	const cookie = right.headers.get("set-cookie")?.split(";")[0] ?? "";
	expect(await right.text()).toContain("relatório.txt");
	const query = `?file=${encodeURIComponent("relatório.txt")}`;
	const file = await open({ headers: { cookie } }, query);
	expect(file.headers.get("content-disposition")).toContain(
		"filename*=UTF-8''relat%C3%B3rio.txt",
	);
	expect(await file.text()).toBe("x");
	const other = await open({ headers: { cookie: "share=abc" } }, query);
	expect(other.status).toBe(401);
	await other.text();
});

it("rejects invalid limits and changes made over another version", async () => {
	const first = await bucket.put("a.txt", "a");
	for (const options of [{ expiresIn: -5 }, { maxDownloads: -1 }])
		expect(
			(await call(`${api}/${btoa("a.txt")}/share`, "POST", options)).status,
		).toBe(400);
	const save = (etag: string) =>
		call(`${api}/upload?key=${btoa("a.txt")}&etag=${etag}`, "POST", "mine");
	expect((await save(first.etag)).status).toBe(200);
	expect((await save(first.etag)).status).toBe(409);
});
