import type { Hono } from "hono";
import { allowed, canBrowse, requireKey } from "../../foundation/permissions";
import type {
	AppContext,
	AppEnv,
	AppVariables,
	R2ExplorerConfig,
} from "../../types";
import { indexFile } from "../buckets/search";

export function notesFolder(config: R2ExplorerConfig) {
	const folder =
		(config.apps?.notes ? config.apps.notes.folder : undefined) || "Notes/";
	return folder.endsWith("/") ? folder : `${folder}/`;
}

const maxNote = 1024 ** 2;
const isNote = (key: string, folder: string) =>
	key.startsWith(folder) && /[^/]\.md$/i.test(key);

export function noteTags(text: string) {
	const plain = text.replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, " ");
	const tags = new Set<string>();
	for (const [, tag] of plain.matchAll(
		/(?:^|\s)#([\p{L}\p{N}_-]*\p{L}[\p{L}\p{N}_-]*)/gu,
	))
		tags.add(tag.toLowerCase());
	return [...tags].slice(0, 50);
}

function saveIndex(
	db: D1Database,
	bucket: string,
	object: R2Object,
	text: string,
) {
	const title = (object.key.split("/").pop() ?? "").replace(/\.md$/i, "");
	const body = text.slice(0, 100_000);
	return db
		.prepare("INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?,?,?,?)")
		.bind(
			bucket,
			object.key,
			object.etag,
			title,
			body.slice(0, 300),
			`${title}\n${body}`.toLowerCase(),
			JSON.stringify(noteTags(body)),
			object.uploaded.getTime(),
		);
}

/** The files are the source of truth. Returns whether some are still pending. */
async function syncNotes(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	folder: string,
) {
	const { results } = await db
		.prepare("SELECT key,etag FROM notes WHERE bucket=?")
		.bind(name)
		.all<{ key: string; etag: string }>();
	const known = new Map(results.map((r) => [r.key, r.etag]));
	const pending: R2Object[] = [];
	let cursor: string | undefined;
	let complete = false;
	for (let i = 0; i < 10 && !complete; i++) {
		const page = await bucket.list({ prefix: folder, cursor });
		for (const object of page.objects) {
			if (!isNote(object.key, folder) || object.size > maxNote) continue;
			if (known.get(object.key) !== object.etag) pending.push(object);
			known.delete(object.key);
		}
		complete = !page.truncated;
		if (page.truncated) cursor = page.cursor;
	}
	const statements: D1PreparedStatement[] = [];
	const batch = pending.slice(0, 100);
	for (let i = 0; i < batch.length; i += 5)
		statements.push(
			...(await Promise.all(
				batch.slice(i, i + 5).map(async ({ key }) => {
					const object = await bucket.get(key);
					return object
						? saveIndex(db, name, object, await object.text())
						: db
								.prepare("DELETE FROM notes WHERE bucket=? AND key=?")
								.bind(name, key);
				}),
			)),
		);
	if (complete && known.size)
		statements.push(
			db
				.prepare(
					"DELETE FROM notes WHERE bucket=? AND key IN (SELECT value FROM json_each(?))",
				)
				.bind(name, JSON.stringify([...known.keys()])),
		);
	if (statements.length) await db.batch(statements);
	return pending.length > batch.length;
}

async function listNotes(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const folder = notesFolder(c.get("config"));
	if (!canBrowse(c, name, folder)) return c.text("Permission denied", 403);
	const pending = await syncNotes(c.env.DB, c.env[name], name, folder);
	const { results } = await c.env.DB.prepare(
		"SELECT key,title,body AS excerpt,tags,updated FROM notes WHERE bucket=? AND instr(folded,?)>0 ORDER BY updated DESC,key",
	)
		.bind(name, (c.req.query("q") ?? "").toLowerCase())
		.all<{ key: string; tags: string }>();
	const tag = c.req.query("tag");
	const notes = results
		.filter((note) => allowed(c, name, note.key))
		.map((note) => ({ ...note, tags: JSON.parse(note.tags) as string[] }))
		.filter((note) => !tag || note.tags.includes(tag));
	return c.json({ notes, pending });
}

async function readNote(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const key = c.req.query("key") ?? "";
	if (!isNote(key, notesFolder(c.get("config")))) return c.notFound();
	requireKey(c, name, key, false);
	const object = await c.env[name].get(key);
	if (!object) return c.notFound();
	return c.json({
		key,
		content: await object.text(),
		etag: object.etag,
		updated: object.uploaded.getTime(),
	});
}

async function saveNote(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const { key, content, etag } = await c.req
		.json<{ key?: unknown; content?: unknown; etag?: unknown }>()
		.catch(() => ({}) as Record<string, undefined>);
	if (
		typeof key !== "string" ||
		typeof content !== "string" ||
		!isNote(key, notesFolder(c.get("config")))
	)
		return c.text("Invalid note", 400);
	const encoder = new TextEncoder();
	if (encoder.encode(key).length > 1024) return c.text("Name is too long", 400);
	if (encoder.encode(content).length > maxNote)
		return c.text("Notes are limited to 1 MB", 413);
	requireKey(c, name, key);
	// Without an etag this is a new note, never replace another one
	const saved = await c.env[name].put(key, content, {
		httpMetadata: { contentType: "text/markdown; charset=utf-8" },
		onlyIf:
			typeof etag === "string"
				? { etagMatches: etag }
				: new Headers({ "If-None-Match": "*" }),
	});
	if (!saved)
		return c.text(
			etag ? "This note was changed elsewhere" : "This name is already in use",
			409,
		);
	await indexFile(c, name, saved);
	try {
		await saveIndex(c.env.DB, name, saved, content).run();
	} catch (error) {
		// The note is saved, the next listing updates the index
		console.error("[r2-explorer] Note index not updated", error);
	}
	return c.json({ key, etag: saved.etag, updated: saved.uploaded.getTime() });
}

export function registerNotes(
	app: Hono<{ Bindings: AppEnv; Variables: AppVariables }>,
) {
	app.get("/api/buckets/:bucket/notes", listNotes);
	app.get("/api/buckets/:bucket/notes/file", readNote);
	app.put("/api/buckets/:bucket/notes/file", saveNote);
}
