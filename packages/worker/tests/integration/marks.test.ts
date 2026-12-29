import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import { R2Explorer } from "../../src";
import type { R2ExplorerConfig } from "../../src/types";

const bucket = env.MY_TEST_BUCKET_1 as R2Bucket;
const config: R2ExplorerConfig = {
	readonly: false,
	auth: {
		users: ["ana", "rui", "eva"].map((username) => ({
			username,
			password: "x",
		})),
	},
	permissions: [
		{ bucket: "MY_TEST_BUCKET_1", role: "admin", user: "ana" },
		{ bucket: "MY_TEST_BUCKET_1", role: "reader", user: "rui", prefix: "p/" },
		{ bucket: "MY_TEST_BUCKET_1", role: "editor", user: "eva", prefix: "p/" },
	],
};
const call = (
	user: string,
	path: string,
	method = "GET",
	body?: unknown,
	extra: Partial<R2ExplorerConfig> = {},
) =>
	R2Explorer({ ...config, ...extra }).fetch(
		new Request(`http://localhost/api/buckets/MY_TEST_BUCKET_1${path}`, {
			method,
			body: body ? JSON.stringify(body) : undefined,
			headers: {
				Authorization: `Basic ${btoa(`${user}:x`)}`,
				...(body ? { "Content-Type": "application/json" } : {}),
			},
		}),
		env,
		createExecutionContext(),
	);
const marks = async (user: string) =>
	(await call(user, "/marks")).json<{
		favorites: string[];
		recent: string[];
	}>();

it("keeps favorites and recent files of each person, and follows moves", async () => {
	await bucket.put("p/a.txt", "a");
	const save = (user: string, body: unknown, readonly = false) =>
		call(user, "/marks", "PUT", body, { readonly });
	expect((await save("ana", { key: "p/a.txt", starred: true })).status).toBe(
		200,
	);
	// Not a change to the files
	expect(
		(await save("rui", { key: "p/a.txt", opened: true }, true)).status,
	).toBe(200);
	expect((await save("rui", { key: "secret", starred: true })).status).toBe(
		403,
	);
	expect((await save("rui", { key: 1 })).status).toBe(400);
	expect(await marks("ana")).toEqual({ favorites: ["p/a.txt"], recent: [] });
	await call("ana", "/move", "POST", {
		oldKey: btoa("p/a.txt"),
		newKey: btoa("p/b.txt"),
	});
	expect(await marks("ana")).toEqual({ favorites: ["p/b.txt"], recent: [] });
	expect(await marks("rui")).toEqual({ favorites: [], recent: ["p/b.txt"] });
	await save("ana", { key: "p/b.txt", starred: false });
	expect(await marks("ana")).toEqual({ favorites: [], recent: [] });
	for (let i = 0; i < 32; i++)
		await save("ana", { key: `p/${i}`, opened: true });
	expect((await marks("ana")).recent).toHaveLength(30);
});

it("shows photos copied or uploaded to the library, without a scan", async () => {
	await bucket.put("x.jpg", "x");
	await call("ana", "/copy", "POST", {
		sourceKey: btoa("x.jpg"),
		destinationKey: btoa("Photos/x.jpg"),
	});
	const { photos } = await (await call("ana", "/photos")).json<{
		photos: { key: string }[];
	}>();
	expect(photos.map((photo) => photo.key)).toEqual(["Photos/x.jpg"]);
});

it("answers 404 when an app is turned off", async () => {
	for (const path of ["/notes", "/notes/file?key=a", "/photos", "/albums"]) {
		const response = await call("ana", path, "GET", undefined, {
			apps: { notes: false, photos: false },
		});
		expect(response.status).toBe(404);
		await response.text();
	}
	expect((await call("ana", "/ã")).status).toBe(400);
});

it("lets editors undo what they delete, and only administrators empty the bin", async () => {
	await bucket.put("p/a", "a");
	await bucket.put("q", "q");
	const remove = async (user: string, key: string) =>
		(
			await (
				await call(user, "/delete", "POST", { key: btoa(key) })
			).json<{ trash: string }>()
		).trash;
	const trash = async (user: string, body: unknown) => {
		const response = await call(user, "/trash", "POST", body);
		await response.text();
		return response.status;
	};
	const [mine, other] = [await remove("eva", "p/a"), await remove("ana", "q")];
	expect(await trash("eva", { id: other })).toBe(403);
	expect(await trash("eva", { id: mine, purge: true })).toBe(403);
	expect(await trash("eva", { empty: true })).toBe(403);
	expect(await trash("rui", { id: mine })).toBe(403);
	expect(await trash("eva", { id: mine })).toBe(200);
	expect(await (await bucket.get("p/a"))?.text()).toBe("a");
	expect(await trash("ana", { empty: true })).toBe(200);
	expect(
		(await bucket.list({ prefix: ".r2-explorer/trash/" })).objects,
	).toEqual([]);
});

it("never shares the files of another folder when folders move", async () => {
	const move = async (from: string, to: string, merged?: boolean) => {
		const response = await call("ana", "/move", "POST", {
			oldKey: btoa(from),
			newKey: btoa(to),
			merged,
		});
		await response.text();
		return response.status;
	};
	const shared = async () =>
		(
			await env.DB.prepare(
				"SELECT key FROM shares WHERE id='moveshare1'",
			).first<{
				key: string;
			}>()
		)?.key;
	await (await call("ana", "/marks")).text();
	await env.DB.prepare(
		"INSERT INTO shares(id,bucket,key,created_by,created_at) VALUES('moveshare1','MY_TEST_BUCKET_1','f/','ana',1)",
	).run();
	await bucket.put("f/a", "a");
	// Its files are still there
	expect(await move("f/", "g/")).toBe(409);
	expect(await move("f/a", "g/a")).toBe(200);
	expect(await move("f/", "g/", true)).toBe(200);
	expect(await shared()).toBe("f/");
	expect(await move("f/", "h/")).toBe(200);
	expect(await shared()).toBe("h/");
});

it("keeps a favorite when another file replaces it", async () => {
	await bucket.put("r1", "1");
	await bucket.put("r2", "2");
	await call("ana", "/marks", "PUT", { key: "r1", opened: true });
	await call("ana", "/marks", "PUT", { key: "r2", starred: true });
	await call("ana", "/move", "POST", {
		oldKey: btoa("r1"),
		newKey: btoa("r2"),
		replace: true,
	});
	expect((await marks("ana")).favorites).toEqual(["r2"]);
	expect((await marks("ana")).recent).toContain("r2");
});

it("finds changes in the search index without the cron", async () => {
	const index = { searchIndex: true };
	const find = async (query: string) =>
		(
			await (
				await call(
					"ana",
					`/search/files?recursive=true&${query}`,
					"GET",
					undefined,
					index,
				)
			).json<{ objects: { key: string }[] }>()
		).objects.map(({ key }) => key);
	const key = btoa("words/zeta.txt");
	await (
		await call(
			"ana",
			`/upload?key=${encodeURIComponent(key)}`,
			"POST",
			"x",
			index,
		)
	).text();
	expect(await find("q=zeta")).toEqual(["words/zeta.txt"]);
	expect(await find("q=words&prefix=words/")).toEqual([]);
	await (await call("ana", "/delete", "POST", { key }, index)).text();
	expect(await find("q=zeta")).toEqual([]);
});
