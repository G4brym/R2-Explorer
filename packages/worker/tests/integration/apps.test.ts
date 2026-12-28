import { createExecutionContext, env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { R2Explorer } from "../../src";
import { noteTags } from "../../src/modules/notes";
import { dateFromName, readPhoto } from "../../src/modules/photos/metadata";
import type { ConfigInput } from "../../src/types";
import { createTestRequest } from "./setup";

const bucket = env.MY_TEST_BUCKET_1 as R2Bucket;
const api = "/api/buckets/MY_TEST_BUCKET_1";
const open: ConfigInput = { public: true, readonly: false };

async function call<T = Record<string, unknown>>(
	path: string,
	method = "GET",
	body?: unknown,
	config: ConfigInput = open,
	user?: string,
) {
	const response = await R2Explorer(config).fetch(
		createTestRequest(
			`${api}${path}`,
			method,
			body,
			user ? { Authorization: `Basic ${btoa(`${user}:pw`)}` } : {},
		),
		env,
		createExecutionContext(),
	);
	const text = await response.text();
	let data = {} as T;
	try {
		data = JSON.parse(text);
	} catch {}
	return { status: response.status, data, text, headers: response.headers };
}

const team: ConfigInput = {
	readonly: false,
	auth: {
		users: ["owner", "anna", "ben"].map((username) => ({
			username,
			password: "pw",
		})),
	},
	permissions: [
		{ bucket: "MY_TEST_BUCKET_1", user: "owner", role: "admin" },
		{
			bucket: "MY_TEST_BUCKET_1",
			user: "anna",
			role: "editor",
			prefix: "Photos/anna/",
		},
		{
			bucket: "MY_TEST_BUCKET_1",
			user: "ben",
			role: "reader",
			prefix: "Photos/ben/",
		},
	],
};

beforeEach(async () => {
	const { objects } = await bucket.list();
	if (objects.length) await bucket.delete(objects.map((o) => o.key));
});

describe("Notes", () => {
	type List = { notes: { key: string; title: string; tags: string[] }[] };
	const save = (key: string, content: string, etag?: string) =>
		call<{ etag: string }>("/notes/file", "PUT", { key, content, etag });

	it("finds tags outside of code", () => {
		expect(
			noteTags(
				"# Title\n#work and #Férias, not a#b or #123\n`#code`\n```\n#no\n```",
			),
		).toEqual(["work", "férias"]);
	});

	it("creates, reads and refuses to overwrite newer versions", async () => {
		const first = await save("Notes/a.md", "one");
		expect(first.status).toBe(200);
		expect((await save("Notes/a.md", "other")).status).toBe(409);
		const second = await save("Notes/a.md", "two", first.data.etag);
		expect(second.status).toBe(200);
		expect((await save("Notes/a.md", "stale", first.data.etag)).status).toBe(
			409,
		);
		const read = await call("/notes/file?key=Notes/a.md");
		expect(read.data).toMatchObject({ content: "two" });
		expect(await (await bucket.get("Notes/a.md"))?.text()).toBe("two");
	});

	it("follows files changed outside of the app", async () => {
		await bucket.put("Notes/deep/Café.md", "Plan #work");
		await bucket.put("Notes/image.png", "x");
		await bucket.put("other.md", "x");
		let list = await call<List>("/notes?q=CAFÉ");
		expect(list.data.notes).toMatchObject([
			{ key: "Notes/deep/Café.md", title: "Café", tags: ["work"] },
		]);
		await bucket.put("Notes/deep/Café.md", "Plan #home");
		list = await call<List>("/notes?tag=home");
		expect(list.data.notes).toHaveLength(1);
		await bucket.delete("Notes/deep/Café.md");
		list = await call<List>("/notes");
		expect(list.data.notes).toEqual([]);
	});

	it("counts as saved when only the index fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		await call("/notes");
		const DB = {
			prepare: (sql: string) => {
				if (sql.startsWith("INSERT OR REPLACE INTO notes"))
					throw new Error("D1 is down");
				return env.DB.prepare(sql);
			},
			batch: (list: D1PreparedStatement[]) => env.DB.batch(list),
		};
		const response = await R2Explorer(open).fetch(
			createTestRequest(`${api}/notes/file`, "PUT", {
				key: "Notes/a.md",
				content: "x",
			}),
			{ ...env, DB },
			createExecutionContext(),
		);
		expect(response.status).toBe(200);
		await response.text();
		vi.restoreAllMocks();
		expect((await call<List>("/notes")).data.notes).toHaveLength(1);
	});

	it("stays inside its folder and respects the settings", async () => {
		await bucket.put("secret.md", "x");
		expect((await call("/notes/file?key=secret.md")).status).toBe(404);
		expect((await save("secret2.md", "x")).status).toBe(400);
		expect((await save("Notes/x.txt", "x")).status).toBe(400);
		const off = { ...open, apps: { notes: false as const } };
		expect((await call("/notes", "GET", undefined, off)).status).not.toBe(200);
		expect((await call("/notes", "GET", undefined, team, "ben")).status).toBe(
			403,
		);
		const readonly = await call(
			"/notes/file",
			"PUT",
			{ key: "Notes/a.md", content: "x" },
			{ public: true },
		);
		expect(readonly.status).toBe(401);
	});
});

/** A small JPEG header with a date, orientation and embedded preview. */
function jpeg({
	date = "2024:06:01 10:20:30",
	zone = "+01:00",
	orientation = 6,
	width = 4000,
	height = 3000,
} = {}) {
	const preview = new Uint8Array(800).fill(7);
	preview.set([0xff, 0xd8]);
	const tiff = new Uint8Array(160 + preview.length);
	const view = new DataView(tiff.buffer);
	const ascii = (text: string, at: number) =>
		tiff.set(new TextEncoder().encode(text), at);
	const entry = (
		at: number,
		tag: number,
		type: number,
		count: number,
		value: number,
	) => {
		view.setUint16(at, tag, true);
		view.setUint16(at + 2, type, true);
		view.setUint32(at + 4, count, true);
		view.setUint32(at + 8, value, true);
	};
	ascii("II", 0);
	view.setUint16(2, 42, true);
	view.setUint32(4, 8, true);
	view.setUint16(8, 2, true);
	entry(10, 0x0112, 3, 1, orientation);
	entry(22, 0x8769, 4, 1, 38);
	view.setUint32(34, 100, true);
	view.setUint16(38, 2, true);
	entry(40, 0x9003, 2, 20, 70);
	entry(52, 0x9011, 2, 7, 90);
	ascii(date, 70);
	ascii(zone, 90);
	view.setUint16(100, 2, true);
	entry(102, 0x0201, 4, 1, 160);
	entry(114, 0x0202, 4, 1, preview.length);
	tiff.set(preview, 160);
	const length = tiff.length + 8;
	return new Uint8Array([
		0xff,
		0xd8,
		0xff,
		0xe1,
		length >> 8,
		length & 255,
		...new TextEncoder().encode("Exif\0\0"),
		...tiff,
		0xff,
		0xc0,
		0,
		17,
		8,
		height >> 8,
		height & 255,
		width >> 8,
		width & 255,
		...new Array(20).fill(0),
	]);
}

describe("Photo metadata", () => {
	it("reads date, size, rotation and preview", () => {
		const info = readPhoto(jpeg());
		expect(info).toMatchObject({ width: 4000, height: 3000, orientation: 6 });
		expect(new Date(info.taken as number).toISOString()).toBe(
			"2024-06-01T10:20:30.000Z",
		);
		expect(info.preview).toHaveLength(800);
	});
	it("survives damaged files", () => {
		const good = jpeg();
		for (let i = 0; i < good.length; i += 7)
			expect(() => readPhoto(good.slice(0, i))).not.toThrow();
		for (let i = 0; i < 200; i++) {
			const bad = good.slice();
			bad[i] ^= 0xff;
			expect(() => readPhoto(bad)).not.toThrow();
		}
	});
	it("uses the file name when there is no date", () => {
		expect(
			new Date(
				dateFromName("a/IMG_20240102_030405.jpg") as number,
			).toISOString(),
		).toBe("2024-01-02T03:04:05.000Z");
		expect(dateFromName("a/99999999999.jpg")).toBeUndefined();
		expect(dateFromName("a/holiday.jpg")).toBeUndefined();
	});
});

describe("Photos", () => {
	type Photo = {
		id: string;
		key: string;
		etag: string;
		thumb: number;
		favorite: number;
		taken: number;
	};
	type List = { photos: Photo[]; cursor: string | null };
	const scan = (folder = "Photos/", config = open, user?: string) =>
		call<{ cursor: string | null; found: number; added: number }>(
			"/photos/scan",
			"POST",
			{ folder },
			config,
			user,
		);
	const list = async (query = "", config = open, user?: string) =>
		(await call<List>(`/photos${query}`, "GET", undefined, config, user)).data
			.photos;
	const webp = new TextEncoder().encode("RIFF1234WEBPdata");

	it("indexes only the library folders, newest first", async () => {
		await bucket.put("Photos/old.jpg", jpeg({ date: "2020:01:01 00:00:00" }));
		await bucket.put("Photos/new.jpg", jpeg());
		await bucket.put("Photos/notes.txt", "x");
		await bucket.put("logo.png", "x");
		expect((await scan()).data).toMatchObject({
			cursor: null,
			found: 2,
			added: 2,
		});
		expect((await scan()).data).toMatchObject({ found: 2, added: 0 });
		const photos = await list();
		expect(photos.map((p) => p.key)).toEqual([
			"Photos/new.jpg",
			"Photos/old.jpg",
		]);
		expect(photos[0].thumb).toBe(1);
		const preview = await call(`/photos/${photos[0].id}/thumbnail`);
		expect(preview.status).toBe(200);
		expect(preview.headers.get("cache-control")).toContain("immutable");
		expect((await scan("logos/")).status).toBe(400);
	});

	it("adds and removes folders without touching the files", async () => {
		await bucket.put("Trip/a.jpg", jpeg());
		await call("/photos/folders", "POST", { folder: "/Trip" });
		await scan("Trip/");
		expect(await list()).toHaveLength(1);
		await call("/photos/folders?folder=Trip/", "DELETE");
		expect(await list()).toHaveLength(0);
		expect((await bucket.list()).objects.map((o) => o.key)).toEqual([
			"Trip/a.jpg",
		]);
	});

	it("stores thumbnails and rejects invalid or outdated ones", async () => {
		await bucket.put("Photos/a.png", "x");
		await scan();
		const [photo] = await list();
		const put = (data: BodyInit, etag = photo.etag) =>
			call(`/photos/${photo.id}/thumbnail?etag=${etag}`, "PUT", data);
		expect((await put("<svg onload=alert(1)>")).status).toBe(400);
		expect((await put(webp, "old")).status).toBe(409);
		expect((await put(new Uint8Array(600 * 1024))).status).toBe(413);
		expect((await put(webp)).status).toBe(200);
		expect((await list())[0].thumb).toBe(2);
		expect(await list("?missing=1")).toHaveLength(0);
		// A new version needs a new thumbnail
		await bucket.put("Photos/a.png", "changed");
		await scan();
		const [changed] = await list();
		expect(changed).toMatchObject({ id: photo.id, thumb: 0 });
	});

	it("keeps albums when files move, are deleted and restored", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await scan();
		const [{ id }] = await list();
		const album = (
			await call<{ id: string }>("/albums", "POST", { name: "Summer" })
		).data.id;
		await call(`/albums/${album}`, "POST", { add: [id, "unknown"] });
		await call(`/photos/${id}/favorite`, "POST", { favorite: true });
		await call("/move", "POST", {
			oldKey: btoa("Photos/a.jpg"),
			newKey: btoa("Photos/b.jpg"),
		});
		await scan();
		expect(await list(`?album=${album}`)).toMatchObject([
			{ id, key: "Photos/b.jpg", favorite: 1 },
		]);
		const backup = await bucket.get(`.r2-explorer/albums/${album}.json`);
		expect(await backup?.json()).toEqual({
			name: "Summer",
			photos: ["Photos/b.jpg"],
		});

		await call("/delete", "POST", { key: btoa("Photos/b.jpg") });
		await scan();
		expect(await list()).toHaveLength(0);
		const { items } = (await call<{ items: { id: string }[] }>("/trash")).data;
		await call("/trash", "POST", { id: items[0].id });
		expect(await list(`?album=${album}`)).toHaveLength(1);
		expect(await list("?favorites=1")).toHaveLength(1);

		await call("/delete", "POST", { key: btoa("Photos/b.jpg") });
		const again = (await call<{ items: { id: string }[] }>("/trash")).data;
		await call("/trash", "POST", { id: again.items[0].id, purge: true });
		expect(
			(await bucket.list({ prefix: ".r2-explorer/thumbnails/" })).objects,
		).toHaveLength(0);
		expect(
			(await call<{ albums: { count: number }[] }>("/albums")).data.albums,
		).toMatchObject([{ count: 0 }]);
	});

	it("drops files deleted outside of the app, but not new uploads", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await bucket.put("Photos/b.jpg", jpeg());
		await scan();
		await bucket.delete("Photos/a.jpg");
		await bucket.put("Photos/c.jpg", jpeg());
		expect(
			(await call("/photos/index", "POST", { key: "Photos/c.jpg" })).status,
		).toBe(200);
		expect((await call("/photos/index", "POST", { key: "c.jpg" })).status).toBe(
			400,
		);
		await scan();
		expect((await list()).map((p) => p.key).sort()).toEqual([
			"Photos/b.jpg",
			"Photos/c.jpg",
		]);
	});

	it("pages through large libraries", async () => {
		for (let i = 0; i < 205; i++) await bucket.put(`Photos/${i}.png`, "x");
		let cursor: string | null | undefined;
		let cycle: string | undefined;
		do {
			const { data } = await call<{ cursor: string | null; cycle: string }>(
				"/photos/scan",
				"POST",
				{ folder: "Photos/", cursor, cycle },
			);
			({ cursor, cycle } = data);
		} while (cursor);
		const first = (await call<List>("/photos")).data;
		const second = (await call<List>(`/photos?cursor=${first.cursor}`)).data;
		expect(first.photos).toHaveLength(200);
		expect(
			new Set([...first.photos, ...second.photos].map((p) => p.id)).size,
		).toBe(205);
		expect(second.cursor).toBeNull();
	});

	it("keeps albums of files moved or restored during a scan", async () => {
		for (let i = 100; i < 250; i++) await bucket.put(`Photos/${i}.png`, "x");
		type Page = { cursor: string | null; cycle: string };
		const step = async (page?: Partial<Page>) =>
			(
				await call<Page>("/photos/scan", "POST", {
					folder: "Photos/",
					...page,
				})
			).data;
		await step(await step());
		const target = (await list()).find((p) => p.key === "Photos/240.png");
		const album = (await call("/albums", "POST", { name: "A" })).data.id;
		await call(`/albums/${album}`, "POST", { add: [target?.id] });
		const first = await step();
		// Lands before the cursor, this scan never sees it
		await call("/move", "POST", {
			oldKey: btoa("Photos/240.png"),
			newKey: btoa("Photos/000.png"),
		});
		await step(first);
		expect(await list(`?album=${album}`)).toMatchObject([
			{ id: target?.id, key: "Photos/000.png" },
		]);
		const backup = await bucket.get(`.r2-explorer/albums/${album}.json`);
		expect(await backup?.json()).toMatchObject({ photos: ["Photos/000.png"] });
	});

	it("hides photos moved out of the library and remembers them for a while", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await scan();
		const [{ id }] = await list();
		const move = (from: string, to: string) =>
			call("/move", "POST", { oldKey: btoa(from), newKey: btoa(to) });
		await move("Photos/a.jpg", "Archive/a.jpg");
		expect(await list()).toHaveLength(0);
		expect((await call(`/photos/${id}/thumbnail`)).status).toBe(404);
		await R2Explorer(open).scheduled({}, env);
		await move("Archive/a.jpg", "Photos/a.jpg");
		expect(await list()).toMatchObject([{ id }]);
		await move("Photos/a.jpg", "Archive/a.jpg");
		vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 864e5);
		await R2Explorer(open).scheduled({}, env);
		vi.restoreAllMocks();
		expect(
			(await bucket.list({ prefix: ".r2-explorer/thumbnails/" })).objects,
		).toHaveLength(0);
	});

	it("removes everything about a replaced photo", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await bucket.put("Photos/b.jpg", jpeg());
		await scan();
		await call("/move", "POST", {
			oldKey: btoa("Photos/a.jpg"),
			newKey: btoa("Photos/b.jpg"),
			replace: true,
		});
		expect(await list()).toHaveLength(1);
		expect(
			(await bucket.list({ prefix: ".r2-explorer/thumbnails/" })).objects,
		).toHaveLength(1);
	});

	it("keeps the embedded preview when a thumbnail can't be created", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await scan();
		const [photo] = await list();
		await call(
			`/photos/${photo.id}/thumbnail?failed=1&etag=${photo.etag}`,
			"PUT",
		);
		expect((await list())[0].thumb).toBe(4);
		expect(await list("?missing=1")).toHaveLength(0);
	});

	it("works with many folder permissions", async () => {
		await bucket.put("Photos/70/a.jpg", jpeg());
		await scan();
		const many: ConfigInput = {
			auth: { users: { username: "anna", password: "pw" } },
			permissions: Array.from({ length: 120 }, (_, i) => ({
				bucket: "MY_TEST_BUCKET_1",
				user: "anna",
				role: "reader" as const,
				prefix: `Photos/${i}/`,
			})),
		};
		expect(await list("", many, "anna")).toHaveLength(1);
		for (const path of ["/albums", "/photos/library"])
			expect((await call(path, "GET", undefined, many, "anna")).status).toBe(
				200,
			);
	});

	it("is scanned on schedule", async () => {
		await bucket.put("Photos/a.jpg", jpeg());
		await R2Explorer(open).scheduled({}, env);
		expect(await list()).toHaveLength(1);
	});

	it("shows each person only what they can access", async () => {
		await bucket.put("Photos/anna/a.jpg", jpeg());
		await bucket.put("Photos/ben/b.jpg", jpeg());
		await scan("Photos/", team, "owner");
		const all = await list("", team, "owner");
		expect(all).toHaveLength(2);
		const anna = await list("", team, "anna");
		expect(anna.map((p) => p.key)).toEqual(["Photos/anna/a.jpg"]);
		const hidden = all.find((p) => p.key.includes("ben")) as Photo;
		const get = (path: string, method = "GET", body?: unknown, user = "anna") =>
			call(path, method, body, team, user);
		expect((await get(`/photos/${hidden.id}/thumbnail`)).status).toBe(404);
		expect(
			(await get(`/photos/${hidden.id}/favorite`, "POST", { favorite: true }))
				.status,
		).toBe(404);
		expect(
			(await get("/photos/scan", "POST", { folder: "Photos/" })).status,
		).toBe(403);
		expect((await get("/photos/folders", "POST", { folder: "x" })).status).toBe(
			403,
		);
		const album = (await get("/albums", "POST", { name: "Mine" })).data.id;
		await get(`/albums/${album}`, "POST", { add: all.map((p) => p.id) });
		expect(await list(`?album=${album}`, team, "owner")).toHaveLength(1);
		expect((await get("/albums", "GET", undefined, "ben")).data.albums).toEqual(
			[],
		);
		expect((await get("/albums", "POST", { name: "x" }, "ben")).status).toBe(
			403,
		);
		expect(
			(
				await get(
					`/photos/${hidden.id}/thumbnail?etag=${hidden.etag}`,
					"PUT",
					webp,
					"ben",
				)
			).status,
		).toBe(403);
		// Favorites are personal
		const [mine] = anna;
		await get(`/photos/${mine.id}/favorite`, "POST", { favorite: true });
		expect(await list("?favorites=1", team, "anna")).toHaveLength(1);
		expect(await list("?favorites=1", team, "owner")).toHaveLength(0);
	});
});
