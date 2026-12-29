import { createExecutionContext, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findShare } from "../../src/modules/shares";
import { createTestApp, createTestRequest } from "./setup";

const bucket = env.MY_TEST_BUCKET_1 as R2Bucket;
const api = "/api/buckets/MY_TEST_BUCKET_1";

function call(
	path: string,
	method = "GET",
	body?: unknown,
	config = {},
	bindings = env,
) {
	return createTestApp({ readonly: false, ...config }).fetch(
		createTestRequest(path, method, body as any),
		bindings,
		createExecutionContext(),
	);
}

async function share(options: object) {
	const response = await call(
		`${api}/${btoa("file.txt")}/share`,
		"POST",
		options,
	);
	expect(response.status).toBe(200);
	return ((await response.json()) as { shareId: string }).shareId;
}

async function stored(id: string) {
	const share = await findShare(env.DB, id);
	return {
		maxDownloads: share?.max_downloads,
		currentDownloads: share?.downloads,
	};
}

beforeEach(async () => {
	const { objects } = await bucket.list();
	if (objects.length) await bucket.delete(objects.map((o) => o.key));
	await bucket.put("file.txt", "content");
});

describe("Simultaneous share downloads", () => {
	async function download(id: string, count: number) {
		const responses = await Promise.all(
			Array.from({ length: count }, () => call(`/share/${id}`)),
		);
		await Promise.all(responses.map((r) => r.text()));
		return responses.map((r) => r.status);
	}

	it("all succeed when there is no limit", async () => {
		const id = await share({ expiresIn: 3600 });
		expect(await download(id, 8)).toEqual(Array(8).fill(200));
	});

	it("never exceed the limit", async () => {
		const id = await share({ maxDownloads: 3 });
		const statuses = await download(id, 6);
		expect(statuses.filter((s) => s === 200)).toHaveLength(3);
		expect(statuses.filter((s) => s === 403)).toHaveLength(3);
		expect((await stored(id)).currentDownloads).toBe(3);
	});
});

describe("HEAD on a share", () => {
	it("returns the headers without using a download", async () => {
		const id = await share({ maxDownloads: 1 });
		const head = await call(`/share/${id}`, "HEAD");
		expect(head.status).toBe(200);
		expect(head.headers.get("etag")).toBeTruthy();
		expect(await head.text()).toBe("");
		expect((await stored(id)).currentDownloads).toBe(0);
		const get = await call(`/share/${id}`);
		expect(await get.text()).toBe("content");
	});
});

describe("Editing shares", () => {
	it("keeps the download limit when omitted and removes it with 0", async () => {
		const id = await share({ maxDownloads: 5 });
		await share({ shareId: id, expiresIn: 3600 });
		expect((await stored(id)).maxDownloads).toBe(5);
		await share({ shareId: id, maxDownloads: 0 });
		expect((await stored(id)).maxDownloads).toBe(0);
		const response = await call(`/share/${id}`);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("content");
	});
});

describe("Unknown API routes", () => {
	it("return 404 instead of the dashboard", async () => {
		const ASSETS = { fetch: vi.fn(async () => new Response("<html>")) };
		const response = await call(`${api}/Sm/Do28ucGRm`, "GET", undefined, {}, {
			...env,
			ASSETS,
		} as any);
		expect(response.status).toBe(404);
		expect(ASSETS.fetch).not.toHaveBeenCalled();
	});
});

describe("Recycle bin", () => {
	const config = { recycleBin: true };
	const encode = (key: string) => btoa(unescape(encodeURIComponent(key)));

	it.each(["short.txt", "a".repeat(1000), `${"é".repeat(500)}.txt`, "~long"])(
		"deletes and restores %.12s",
		async (key) => {
			await bucket.put(key, "keep me");
			const removed = await call(
				`${api}/delete`,
				"POST",
				{ key: encode(key) },
				config,
			);
			expect(removed.status).toBe(200);
			expect(await bucket.head(key)).toBeNull();

			const list = await call(`${api}/trash`, "GET", undefined, config);
			const { items } = (await list.json()) as {
				items: { id: string; key: string }[];
			};
			expect(items.map((i) => i.key)).toEqual([key]);

			const restored = await call(
				`${api}/trash`,
				"POST",
				{ id: items[0].id },
				config,
			);
			expect(restored.status).toBe(200);
			expect(await (await bucket.get(key))?.text()).toBe("keep me");
			const left = await bucket.list({ prefix: ".r2-explorer/trash/" });
			expect(left.objects).toHaveLength(0);
		},
	);

	it("leaves nothing behind when a long key doesn't exist", async () => {
		const response = await call(
			`${api}/delete`,
			"POST",
			{ key: encode("b".repeat(1000)) },
			config,
		);
		expect(response.status).toBe(200);
		const left = await bucket.list({ prefix: ".r2-explorer/trash/" });
		expect(left.objects).toHaveLength(0);
	});
});

it("uploads keep every metadata field sent as JSON", async () => {
	const httpMetadata = {
		contentType: "text/plain",
		cacheControl: "max-age=60",
		cacheExpiry: "2030-01-01T00:00:00.000Z",
	};
	const response = await createTestApp({ readonly: false }).fetch(
		new Request(
			`http://localhost${api}/upload?key=${btoa("m.txt")}&httpMetadata=${encodeURIComponent(btoa(JSON.stringify(httpMetadata)))}`,
			{ method: "POST", body: "x" },
		),
		env,
		createExecutionContext(),
	);
	expect(response.status).toBe(200);
	await response.text();
	const saved = await bucket.head("m.txt");
	expect(JSON.parse(JSON.stringify(saved?.httpMetadata))).toEqual(httpMetadata);
});
