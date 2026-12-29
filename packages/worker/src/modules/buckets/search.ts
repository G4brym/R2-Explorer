import { admin, allowed, canBrowse } from "../../foundation/permissions";
import type { AppContext } from "../../types";

// One page per scheduled invocation. Keep the previous index searchable during refresh.
export async function indexBucket(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
) {
	const state = await db
		.prepare("SELECT cursor,cycle FROM explorer_cursors WHERE bucket=?")
		.bind(name)
		.first<{ cursor: string; cycle: string }>();
	const cycle = state?.cycle ?? crypto.randomUUID();
	const page = await bucket.list({ cursor: state?.cursor, limit: 500 });
	const rows = page.objects
		.filter((o) => !o.key.endsWith("/") && !o.key.startsWith(".r2-explorer/"))
		.map((o) => [o.key, o.key.toLowerCase(), o.size, o.uploaded.getTime()]);
	const statements = [];
	for (let i = 0; i < rows.length; i += 50) {
		statements.push(
			db
				.prepare(
					`INSERT OR REPLACE INTO explorer_files SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),? FROM json_each(?)`,
				)
				.bind(name, cycle, JSON.stringify(rows.slice(i, i + 50))),
		);
	}
	if (page.truncated)
		statements.push(
			db
				.prepare("INSERT OR REPLACE INTO explorer_cursors VALUES(?,?,?)")
				.bind(name, page.cursor, cycle),
		);
	else
		statements.push(
			db
				.prepare("DELETE FROM explorer_files WHERE bucket=? AND cycle<>?")
				.bind(name, cycle),
			db.prepare("DELETE FROM explorer_cursors WHERE bucket=?").bind(name),
		);
	await db.batch(statements);
	return page.truncated;
}

/** Changes made in the app are found right away, without waiting for the cron. */
export async function indexFile(c: AppContext, name: string, object: R2Object) {
	const { key, size, uploaded } = object;
	if (!c.get("config").searchIndex || /^\.r2-explorer\/|\/$/.test(key)) return;
	try {
		await c.env.DB.prepare(
			"INSERT OR REPLACE INTO explorer_files VALUES(?1,?2,?3,?4,?5,coalesce((SELECT cycle FROM explorer_cursors WHERE bucket=?1),''))",
		)
			.bind(name, key, key.toLowerCase(), size, uploaded.getTime())
			.run();
	} catch (error) {
		console.error("[r2-explorer] Search index not updated", error);
	}
}
export async function unindexFile(c: AppContext, name: string, key: string) {
	if (!c.get("config").searchIndex) return;
	try {
		await c.env.DB.prepare(
			"DELETE FROM explorer_files WHERE bucket=? AND key=?",
		)
			.bind(name, key)
			.run();
	} catch (error) {
		console.error("[r2-explorer] Search index not updated", error);
	}
}

export async function searchFiles(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const bucket = c.env[name];
	if (!bucket?.list) return c.notFound();
	const {
		prefix = "",
		q = "",
		extension = "",
		recursive,
		cursor,
		min,
		max,
		after,
		before,
	} = c.req.query();
	if (!canBrowse(c, name, prefix)) return c.text("Permission denied", 403);
	const term = q.toLowerCase();
	const suffix = extension
		? `.${extension.replace(/^\./, "").toLowerCase()}`
		: "";
	const lo = Number(min || 0);
	const hi = Number(max || Number.MAX_SAFE_INTEGER);
	const from = Number(after || 0);
	const until = Number(before || Number.MAX_SAFE_INTEGER);
	if (![lo, hi, from, until].every(Number.isFinite) || lo > hi || from > until)
		return c.text("Invalid filters", 400);
	if (c.get("config").searchIndex && admin(c, name)) {
		const db = c.env.DB;
		const { results } = await db
			.prepare(
				`SELECT key,size,uploaded FROM explorer_files WHERE bucket=? AND key>? AND substr(key,1,length(?))=? AND (? OR instr(substr(key,length(?)+1),'/')=0) AND instr(substr(folded,length(?)+1),?)>0 AND (?='' OR substr(folded,-length(?))=?) AND size BETWEEN ? AND ? AND uploaded BETWEEN ? AND ? ORDER BY key LIMIT 101`,
			)
			.bind(
				name,
				cursor || "",
				prefix,
				prefix,
				recursive === "true" ? 1 : 0,
				prefix,
				prefix,
				term,
				suffix,
				suffix,
				suffix,
				lo,
				hi,
				from,
				until,
			)
			.all<{ key: string; size: number; uploaded: number }>();
		return c.json({
			objects: results.slice(0, 100),
			truncated: results.length > 100,
			cursor: results[99]?.key,
		});
	}
	const page = await bucket.list({
		prefix,
		delimiter: recursive === "true" ? "" : "/",
		cursor,
	});
	const objects = page.objects.filter((o) => {
		const key = o.key.toLowerCase();
		const time = o.uploaded.getTime();
		return (
			allowed(c, name, o.key) &&
			!o.key.startsWith(".r2-explorer/") &&
			!key.endsWith("/") &&
			key.slice(prefix.length).includes(term) &&
			key.endsWith(suffix) &&
			o.size >= lo &&
			o.size <= hi &&
			time >= from &&
			time <= until
		);
	});
	return c.json({
		objects,
		truncated: page.truncated,
		cursor: page.truncated ? page.cursor : null,
	});
}
