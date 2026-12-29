import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
	admin,
	allowed,
	canBrowse,
	grants,
	requireAdmin,
	requireKey,
} from "../../foundation/permissions";
import type {
	AppContext,
	AppEnv,
	AppVariables,
	R2ExplorerConfig,
} from "../../types";
import { indexFile } from "../buckets/search";
import { dateFromName, readPhoto } from "./metadata";

type Photo = {
	id: string;
	bucket: string;
	key: string;
	etag: string;
	size: number;
	video: number;
	taken: number;
	width: number | null;
	height: number | null;
	orientation: number;
	thumb: number;
};

// Values of `photos.thumb`
const NONE = 0;
const PREVIEW = 1; // The small one that cameras embed in the file
const READY = 2;
const FAILED = 3;
const ONLY_PREVIEW = 4; // Failed, but the file had an embedded one

const images = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i;
const videos = /\.(mp4|m4v|mov|webm)$/i;
const isPhoto = (key: string) =>
	!key.startsWith(".r2-explorer/") && (images.test(key) || videos.test(key));
const thumbKey = (id: string) => `.r2-explorer/thumbnails/${id}`;
const headerSize = 128 * 1024;

const normalize = (folder: string) => {
	const clean = folder.replace(/^\/+/, "");
	return !clean || clean.endsWith("/") ? clean : `${clean}/`;
};

async function photoFolders(
	db: D1Database,
	name: string,
	config: R2ExplorerConfig,
) {
	const { results } = await db
		.prepare("SELECT folder FROM photo_folders WHERE bucket=? ORDER BY folder")
		.bind(name)
		.all<{ folder: string }>();
	const fixed = (
		(config.apps?.photos ? config.apps.photos.folders : undefined) ?? [
			"Photos/",
		]
	)
		.map(normalize)
		.filter(Boolean);
	return {
		fixed,
		all: [...new Set([...fixed, ...results.map((r) => r.folder)])],
	};
}

/** Finds a new file in the search and the library, without waiting for a scan. */
export async function fileSaved(c: AppContext, name: string, object: R2Object) {
	await indexFile(c, name, object);
	const config = c.get("config");
	if (config.apps?.photos === false || !isPhoto(object.key)) return;
	try {
		const { all } = await photoFolders(c.env.DB, name, config);
		if (all.some((folder) => object.key.startsWith(folder)))
			await indexPhotos(
				c.env.DB,
				c.env[name],
				name,
				[object],
				String(Date.now()),
			);
	} catch (error) {
		// The file is saved, a scan fixes the index
		console.error("[r2-explorer] Photo index not updated", error);
	}
}

/** Files moved in the app keep their albums, also when sent to the trash. */
export async function photoMoved(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	from: string,
	to: string,
) {
	try {
		const { results } = await db
			.prepare("SELECT id,key FROM photos WHERE bucket=? AND key IN (?,?)")
			.bind(name, from, to)
			.all<{ id: string; key: string }>();
		const moved = results.find((row) => row.key === from);
		// The replaced file, when there was one. A scan adds it again if needed
		const replaced = results.filter((row) => row.key === to);
		await removePhotos(
			db,
			bucket,
			replaced.map((row) => row.id),
		);
		if (moved)
			await db
				.prepare(
					// A scan that already passed by the new place didn't see it
					"UPDATE photos SET key=?,cycle=max(cycle,?) WHERE id=?",
				)
				.bind(to, String(Date.now()), moved.id)
				.run();
	} catch (error) {
		// The file was moved, a scan fixes the index
		console.error("[r2-explorer] Photo index not updated", error);
	}
}

async function removePhotos(db: D1Database, bucket: R2Bucket, ids: string[]) {
	for (let i = 0; i < ids.length; i += 500) {
		const chunk = ids.slice(i, i + 500);
		const list = JSON.stringify(chunk);
		await bucket.delete(chunk.map(thumbKey));
		await db.batch(
			[
				"DELETE FROM album_photos WHERE photo IN (SELECT value FROM json_each(?))",
				"DELETE FROM photo_favorites WHERE photo IN (SELECT value FROM json_each(?))",
				"DELETE FROM photos WHERE id IN (SELECT value FROM json_each(?))",
			].map((sql) => db.prepare(sql).bind(list)),
		);
	}
}

export async function photosDeleted(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	keys: string[],
) {
	try {
		const { results } = await db
			.prepare(
				"SELECT id FROM photos WHERE bucket=? AND key IN (SELECT value FROM json_each(?))",
			)
			.bind(name, JSON.stringify(keys))
			.all<{ id: string }>();
		await removePhotos(
			db,
			bucket,
			results.map((r) => r.id),
		);
	} catch (error) {
		console.error("[r2-explorer] Photo index not updated", error);
	}
}

/** Adds or refreshes files in the index, reading only the start of each one. */
async function indexPhotos(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	objects: R2Object[],
	cycle: string,
) {
	const { results } = await db
		.prepare(
			"SELECT id,key,etag FROM photos WHERE bucket=? AND key IN (SELECT value FROM json_each(?))",
		)
		.bind(name, JSON.stringify(objects.map((o) => o.key)))
		.all<{ id: string; key: string; etag: string }>();
	const known = new Map(results.map((r) => [r.key, r]));
	const same = objects.filter((o) => known.get(o.key)?.etag === o.etag);
	const statements: D1PreparedStatement[] = [];
	if (same.length)
		statements.push(
			db
				.prepare(
					"UPDATE photos SET cycle=max(cycle,?) WHERE bucket=? AND key IN (SELECT value FROM json_each(?))",
				)
				.bind(cycle, name, JSON.stringify(same.map((o) => o.key))),
		);
	const fresh = objects.filter((o) => known.get(o.key)?.etag !== o.etag);
	const read = async (object: R2Object) => {
		const id = known.get(object.key)?.id ?? crypto.randomUUID();
		const video = videos.test(object.key);
		let info: ReturnType<typeof readPhoto> = { orientation: 1 };
		if (!video && object.size) {
			const start = await bucket.get(object.key, {
				range: { offset: 0, length: Math.min(headerSize, object.size) },
			});
			if (start) info = readPhoto(new Uint8Array(await start.arrayBuffer()));
		}
		let thumb = NONE;
		if (info.preview && info.preview.length > 500) {
			await bucket.put(thumbKey(id), info.preview, {
				httpMetadata: { contentType: "image/jpeg" },
			});
			thumb = PREVIEW;
		}
		return db
			.prepare(
				"INSERT INTO photos VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(bucket,key) DO UPDATE SET etag=excluded.etag,size=excluded.size,taken=excluded.taken,width=excluded.width,height=excluded.height,orientation=excluded.orientation,thumb=excluded.thumb,cycle=excluded.cycle",
			)
			.bind(
				id,
				name,
				object.key,
				object.etag,
				object.size,
				video ? 1 : 0,
				info.taken ?? dateFromName(object.key) ?? object.uploaded.getTime(),
				info.width ?? null,
				info.height ?? null,
				info.orientation,
				thumb,
				cycle,
			);
	};
	for (let i = 0; i < fresh.length; i += 5)
		statements.push(...(await Promise.all(fresh.slice(i, i + 5).map(read))));
	if (statements.length) await db.batch(statements);
	return fresh.length;
}

/** Ids of the entries whose file doesn't exist. */
async function gone(bucket: R2Bucket, rows: { id: string; key: string }[]) {
	const ids: string[] = [];
	for (let i = 0; i < rows.length; i += 5) {
		const found = await Promise.all(
			rows.slice(i, i + 5).map(({ key }) => bucket.head(key)),
		);
		for (const [index, object] of found.entries())
			if (!object) ids.push(rows[i + index].id);
	}
	return ids;
}

/**
 * Entries outside of the library are hidden, but kept for a while: moving a file
 * away and back, or restoring it from the trash, keeps its albums.
 */
async function forgetOutside(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	folders: string[],
) {
	const { results } = await db
		.prepare(
			"SELECT id,key FROM photos p WHERE bucket=? AND cycle<? AND NOT EXISTS(SELECT 1 FROM json_each(?) WHERE substr(p.key,1,length(value))=value) ORDER BY cycle LIMIT 200",
		)
		.bind(name, String(Date.now() - 30 * 864e5), JSON.stringify(folders))
		.all<{ id: string; key: string }>();
	const inTrash = results.filter((row) => row.key.startsWith(".r2-explorer/"));
	await removePhotos(db, bucket, [
		...results.filter((row) => !inTrash.includes(row)).map((row) => row.id),
		...(await gone(bucket, inTrash)),
	]);
}

async function scanPage(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	folder: string,
	cycle: string,
	cursor?: string,
) {
	const page = await bucket.list({ prefix: folder, cursor, limit: 100 });
	const found = page.objects.filter((o) => isPhoto(o.key));
	const added = found.length
		? await indexPhotos(db, bucket, name, found, cycle)
		: 0;
	if (page.truncated)
		return { cursor: page.cursor, found: found.length, added };
	// Not seen in this scan. Files can move while it runs, so check each one. The
	// ones above the limit are left for the next scan
	const { results } = await db
		.prepare(
			"SELECT id,key FROM photos WHERE bucket=? AND substr(key,1,length(?))=? AND cycle<? LIMIT 500",
		)
		.bind(name, folder, folder, cycle)
		.all<{ id: string; key: string }>();
	await removePhotos(db, bucket, await gone(bucket, results));
	return { cursor: null, found: found.length, added };
}

/** Scheduled scan, continues where the previous one stopped. */
export async function scanPhotos(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	config: R2ExplorerConfig,
) {
	const flag = `photos-scan:${name}`;
	const saved = await db
		.prepare("SELECT value FROM explorer_meta WHERE name=?")
		.bind(flag)
		.first<string>("value");
	const { all } = await photoFolders(db, name, config);
	let state: { folder: string; cycle: string; cursor?: string } | null = saved
		? JSON.parse(saved)
		: null;
	if (!state || !all.includes(state.folder))
		state = all[0] ? { folder: all[0], cycle: String(Date.now()) } : null;
	if (!state) return;
	const save = () =>
		db
			.prepare("INSERT OR REPLACE INTO explorer_meta VALUES(?,?)")
			.bind(flag, state && JSON.stringify(state))
			.run();
	for (let i = 0; i < 5 && state; i++) {
		const { cursor } = await scanPage(
			db,
			bucket,
			name,
			state.folder,
			state.cycle,
			state.cursor,
		);
		if (cursor) state = { ...state, cursor };
		else {
			const next = all[all.indexOf(state.folder) + 1];
			state = next ? { folder: next, cycle: String(Date.now()) } : null;
		}
		// Now, the limits of the plan can stop this at any moment
		await save();
	}
	if (state) return;
	await forgetOutside(db, bucket, name, all);
	await backupAlbums(db, bucket, name);
}

const bucketName = (c: AppContext) => c.req.param("bucket") ?? "";
const user = (c: AppContext) => c.get("authentication_username") ?? "";
const canWriteSome = (c: AppContext) =>
	grants(c, bucketName(c)).some((g) => g.role !== "reader");

async function body<T extends object>(c: AppContext): Promise<Partial<T>> {
	const data = await c.req.json().catch(() => null);
	if (!data || typeof data !== "object")
		throw new HTTPException(400, { message: "Invalid request" });
	return data;
}

/** SQL limiting `p` to the photos of the library this person can see. */
async function visible(c: AppContext) {
	const name = bucketName(c);
	const { all } = await photoFolders(c.env.DB, name, c.get("config"));
	// Lists go in a single parameter, D1 only accepts 100 per query
	const inside =
		"EXISTS(SELECT 1 FROM json_each(?) WHERE substr(p.key,1,length(value))=value)";
	const values: string[] = [name, JSON.stringify(all)];
	let sql = `p.bucket=? AND ${inside} AND substr(p.key,1,13)<>'.r2-explorer/'`;
	if (!admin(c, name)) {
		const prefixes = grants(c, name).map((g) => g.prefix ?? "");
		if (!prefixes.length)
			throw new HTTPException(403, { message: "Permission denied" });
		sql += ` AND ${inside}`;
		values.push(JSON.stringify(prefixes));
	}
	return { sql, values };
}

async function findPhoto(c: AppContext, write: boolean) {
	const { sql, values } = await visible(c);
	const photo = await c.env.DB.prepare(
		`SELECT p.* FROM photos p WHERE ${sql} AND p.id=?`,
	)
		.bind(...values, c.req.param("id") ?? "")
		.first<Photo>();
	if (!photo) throw new HTTPException(404, { message: "Photo not found" });
	if (write) requireKey(c, bucketName(c), photo.key);
	return photo;
}

async function listPhotos(c: AppContext) {
	const { sql, values } = await visible(c);
	const { cursor = "", album, favorites, missing } = c.req.query();
	const [taken, id] = cursor.split(":");
	const conditions = [sql];
	const args: (string | number)[] = [user(c), ...values];
	if (album) {
		conditions.push(
			"p.id IN (SELECT photo FROM album_photos JOIN albums a ON a.id=album WHERE a.id=? AND a.bucket=p.bucket)",
		);
		args.push(album);
	}
	if (favorites) conditions.push("f.photo IS NOT NULL");
	if (missing) conditions.push(`p.thumb<${READY}`);
	if (id) {
		conditions.push("(p.taken<? OR (p.taken=? AND p.id<?))");
		args.push(Number(taken), Number(taken), id);
	}
	const { results } = await c.env.DB.prepare(
		`SELECT p.id,p.key,p.etag,p.size,p.video,p.taken,p.width,p.height,p.orientation,p.thumb,f.photo IS NOT NULL AS favorite FROM photos p LEFT JOIN photo_favorites f ON f.photo=p.id AND f.user=? WHERE ${conditions.join(" AND ")} ORDER BY p.taken DESC,p.id DESC LIMIT 201`,
	)
		.bind(...args)
		.all<Photo>();
	const photos = results.slice(0, 200);
	const last = photos.at(-1);
	return c.json({
		photos,
		cursor: results.length > 200 ? `${last?.taken}:${last?.id}` : null,
	});
}

async function library(c: AppContext) {
	const name = bucketName(c);
	const { sql, values } = await visible(c);
	const [{ fixed, all }, counts] = await Promise.all([
		photoFolders(c.env.DB, name, c.get("config")),
		c.env.DB.prepare(
			`SELECT count(*) AS total,coalesce(sum(p.thumb<${READY}),0) AS missing,coalesce(sum(CASE WHEN p.thumb<${READY} THEN p.size END),0) AS missingSize FROM photos p WHERE ${sql}`,
		)
			.bind(...values)
			.first(),
	]);
	return c.json({
		...counts,
		folders: all
			.filter((folder) => canBrowse(c, name, folder))
			.map((folder) => ({ folder, fixed: fixed.includes(folder) })),
	});
}

async function addFolder(c: AppContext) {
	const name = bucketName(c);
	requireAdmin(c, name);
	const { folder } = await body<{ folder: string }>(c);
	const clean = typeof folder === "string" ? normalize(folder.trim()) : "";
	if (!clean || clean.startsWith(".r2-explorer/"))
		return c.text("Choose a folder", 400);
	await c.env.DB.prepare("INSERT OR IGNORE INTO photo_folders VALUES(?,?)")
		.bind(name, clean)
		.run();
	return c.json({ folder: clean });
}

/** Only leaves the library, the files stay in the bucket. */
async function removeFolder(c: AppContext) {
	const name = bucketName(c);
	requireAdmin(c, name);
	const folder = c.req.query("folder") ?? "";
	const db = c.env.DB;
	await db
		.prepare("DELETE FROM photo_folders WHERE bucket=? AND folder=?")
		.bind(name, folder)
		.run();
	const { all } = await photoFolders(db, name, c.get("config"));
	const { results } = await db
		.prepare(
			"SELECT id,key FROM photos WHERE bucket=? AND substr(key,1,length(?))=?",
		)
		.bind(name, folder, folder)
		.all<{ id: string; key: string }>();
	await removePhotos(
		db,
		c.env[name],
		results
			.filter((p) => !all.some((other) => p.key.startsWith(other)))
			.map((p) => p.id),
	);
	return c.json({ success: true });
}

async function scan(c: AppContext) {
	const name = bucketName(c);
	const input = await body<{ folder: string; cursor: string; cycle: string }>(
		c,
	);
	const { all } = await photoFolders(c.env.DB, name, c.get("config"));
	const folder = String(input.folder);
	if (!all.includes(folder)) return c.text("Folder not in the library", 400);
	requireKey(c, name, folder);
	const now = Date.now();
	const cycle = Number(input.cycle) || now;
	if (cycle > now || cycle < now - 864e5) return c.text("Scan expired", 400);
	const result = await scanPage(
		c.env.DB,
		c.env[name],
		name,
		folder,
		String(cycle),
		typeof input.cursor === "string" ? input.cursor : undefined,
	);
	if (!result.cursor) await backupAlbums(c.env.DB, c.env[name], name);
	return c.json({ ...result, cycle: String(cycle) });
}

/** One file, right after an upload. */
async function indexOne(c: AppContext) {
	const name = bucketName(c);
	const { key } = await body<{ key: string }>(c);
	if (typeof key !== "string" || !isPhoto(key))
		return c.text("Unsupported file", 400);
	requireKey(c, name, key);
	const { all } = await photoFolders(c.env.DB, name, c.get("config"));
	if (!all.some((folder) => key.startsWith(folder)))
		return c.text("Folder not in the library", 400);
	const object = await c.env[name].head(key);
	if (!object) return c.notFound();
	await indexPhotos(c.env.DB, c.env[name], name, [object], String(Date.now()));
	const photo = await c.env.DB.prepare(
		"SELECT id,key,etag,size,video,taken,width,height,orientation,thumb,0 AS favorite FROM photos WHERE bucket=? AND key=?",
	)
		.bind(name, key)
		.first();
	return c.json(photo);
}

async function getThumbnail(c: AppContext) {
	const photo = await findPhoto(c, false);
	const object = await c.env[photo.bucket].get(thumbKey(photo.id));
	if (!object) return c.notFound();
	return new Response(object.body, {
		headers: {
			"Content-Type": object.httpMetadata?.contentType ?? "image/jpeg",
			"X-Content-Type-Options": "nosniff",
			// The URL has the version of the photo and of the thumbnail
			"Cache-Control": "private, max-age=31536000, immutable",
		},
	});
}

async function putThumbnail(c: AppContext) {
	const photo = await findPhoto(c, true);
	if (c.req.query("etag") !== photo.etag)
		return c.text("The photo has changed", 409);
	const update = (thumb: number) =>
		c.env.DB.prepare("UPDATE photos SET thumb=? WHERE id=? AND etag=?")
			.bind(thumb, photo.id, photo.etag)
			.run();
	if (c.req.query("failed")) {
		// A preview is better than nothing
		const thumb = [PREVIEW, ONLY_PREVIEW].includes(photo.thumb)
			? ONLY_PREVIEW
			: photo.thumb === READY
				? READY
				: FAILED;
		await update(thumb);
		return c.json({ thumb });
	}
	if (Number(c.req.header("content-length") ?? 0) > 512 * 1024)
		return c.text("Thumbnail is too large", 413);
	const data = new Uint8Array(await c.req.arrayBuffer());
	if (data.length > 512 * 1024) return c.text("Thumbnail is too large", 413);
	const jpeg = data[0] === 0xff && data[1] === 0xd8;
	const webp =
		String.fromCharCode(...data.subarray(0, 4), ...data.subarray(8, 12)) ===
		"RIFFWEBP";
	if (!jpeg && !webp) return c.text("Use a JPEG or WebP image", 400);
	await c.env[photo.bucket].put(thumbKey(photo.id), data, {
		httpMetadata: { contentType: webp ? "image/webp" : "image/jpeg" },
	});
	await update(READY);
	return c.json({ thumb: READY });
}

async function setFavorite(c: AppContext) {
	const photo = await findPhoto(c, false);
	const { favorite } = await body<{ favorite: boolean }>(c);
	await c.env.DB.prepare(
		favorite
			? "INSERT OR IGNORE INTO photo_favorites VALUES(?,?)"
			: "DELETE FROM photo_favorites WHERE photo=? AND user=?",
	)
		.bind(photo.id, user(c))
		.run();
	return c.json({ favorite: !!favorite });
}

async function listAlbums(c: AppContext) {
	const { sql, values } = await visible(c);
	const name = bucketName(c);
	const { results } = await c.env.DB.prepare(
		`SELECT a.id,a.name,a.created_by,count(p.id) AS count,(SELECT p.id||':'||p.etag||':'||p.thumb||':'||p.orientation FROM album_photos x JOIN photos p ON p.id=x.photo WHERE x.album=a.id AND ${sql} ORDER BY p.thumb IN (${PREVIEW},${READY},${ONLY_PREVIEW}) DESC,p.taken DESC LIMIT 1) AS cover FROM albums a LEFT JOIN album_photos ap ON ap.album=a.id LEFT JOIN photos p ON p.id=ap.photo AND ${sql} WHERE a.bucket=? GROUP BY a.id ORDER BY a.name COLLATE NOCASE`,
	)
		.bind(...values, ...values, name)
		.all<{ id: string; created_by: string; count: number }>();
	return c.json({
		// Empty for this person means there is nothing they can see in it
		albums: results
			.filter((a) => a.count || admin(c, name) || a.created_by === user(c))
			.map(({ created_by, ...album }) => album),
	});
}

/** Albums only exist in D1, keep a copy next to the photos. */
async function backupAlbum(
	db: D1Database,
	bucket: R2Bucket,
	album: { id: string; name: string },
) {
	const { results } = await db
		.prepare(
			"SELECT p.key FROM album_photos JOIN photos p ON p.id=photo WHERE album=? ORDER BY p.key",
		)
		.bind(album.id)
		.all<{ key: string }>();
	const key = `.r2-explorer/albums/${album.id}.json`;
	const content = JSON.stringify({
		name: album.name,
		photos: results.map((r) => r.key),
	});
	await bucket.put(key, content, {
		httpMetadata: { contentType: "application/json" },
	});
}

/** After a scan, the paths may have changed. */
async function backupAlbums(db: D1Database, bucket: R2Bucket, name: string) {
	const { results } = await db
		.prepare("SELECT id,name FROM albums WHERE bucket=? LIMIT 100")
		.bind(name)
		.all<{ id: string; name: string }>();
	for (const album of results) await backupAlbum(db, bucket, album);
}

const albumName = (value: unknown) => {
	const name = typeof value === "string" ? value.trim() : "";
	if (!name || name.length > 200)
		throw new HTTPException(400, { message: "Choose a name for the album" });
	return name;
};

async function findAlbum(c: AppContext) {
	const album = await c.env.DB.prepare(
		"SELECT id,created_by FROM albums WHERE bucket=? AND id=?",
	)
		.bind(bucketName(c), c.req.param("album") ?? "")
		.first<{ id: string; created_by: string }>();
	if (!album) throw new HTTPException(404, { message: "Album not found" });
	if (!admin(c, bucketName(c)) && album.created_by !== user(c))
		throw new HTTPException(403, {
			message: "Only its author can change this album",
		});
	return album.id;
}

async function createAlbum(c: AppContext) {
	if (!canWriteSome(c)) return c.text("Permission denied", 403);
	const name = albumName((await body<{ name: string }>(c)).name);
	const id = crypto.randomUUID();
	await c.env.DB.prepare("INSERT INTO albums VALUES(?,?,?,?,?)")
		.bind(id, bucketName(c), name, user(c), Date.now())
		.run();
	await backupAlbum(c.env.DB, c.env[bucketName(c)], { id, name });
	return c.json({ id, name });
}

async function updateAlbum(c: AppContext) {
	const id = await findAlbum(c);
	const input = await body<{ name: string; add: string[]; remove: string[] }>(
		c,
	);
	const { sql, values } = await visible(c);
	const db = c.env.DB;
	const statements: D1PreparedStatement[] = [];
	if (input.name !== undefined)
		statements.push(
			db
				.prepare("UPDATE albums SET name=? WHERE id=?")
				.bind(albumName(input.name), id),
		);
	if (Array.isArray(input.add))
		statements.push(
			db
				.prepare(
					`INSERT OR IGNORE INTO album_photos SELECT ?,p.id,? FROM photos p WHERE ${sql} AND p.id IN (SELECT value FROM json_each(?))`,
				)
				.bind(id, Date.now(), ...values, JSON.stringify(input.add)),
		);
	if (Array.isArray(input.remove))
		statements.push(
			db
				.prepare(
					"DELETE FROM album_photos WHERE album=? AND photo IN (SELECT value FROM json_each(?))",
				)
				.bind(id, JSON.stringify(input.remove)),
		);
	if (statements.length) await db.batch(statements);
	const album = await db
		.prepare("SELECT id,name FROM albums WHERE id=?")
		.bind(id)
		.first<{ id: string; name: string }>();
	if (album) await backupAlbum(db, c.env[bucketName(c)], album);
	return c.json({ success: true });
}

async function deleteAlbum(c: AppContext) {
	const id = await findAlbum(c);
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM album_photos WHERE album=?").bind(id),
		c.env.DB.prepare("DELETE FROM albums WHERE id=?").bind(id),
	]);
	await c.env[bucketName(c)].delete(`.r2-explorer/albums/${id}.json`);
	return c.json({ success: true });
}

export function registerPhotos(
	app: Hono<{ Bindings: AppEnv; Variables: AppVariables }>,
) {
	const base = "/api/buckets/:bucket";
	app.get(`${base}/photos`, listPhotos);
	app.get(`${base}/photos/library`, library);
	app.post(`${base}/photos/folders`, addFolder);
	app.delete(`${base}/photos/folders`, removeFolder);
	app.post(`${base}/photos/scan`, scan);
	app.post(`${base}/photos/index`, indexOne);
	app.get(`${base}/photos/:id/thumbnail`, getThumbnail);
	app.put(`${base}/photos/:id/thumbnail`, putThumbnail);
	app.post(`${base}/photos/:id/favorite`, setFavorite);
	app.get(`${base}/albums`, listAlbums);
	app.post(`${base}/albums`, createAlbum);
	app.post(`${base}/albums/:album`, updateAlbum);
	app.delete(`${base}/albums/:album`, deleteAlbum);
}
