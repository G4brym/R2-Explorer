import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { canBrowse, requireKey } from "../foundation/permissions";
import type { AppContext } from "../types";
import { importShares } from "./shares";

const maxRecent = 30;

/** Favorites and recent files of each person, the same on every device. */
function owner(c: AppContext) {
	const user = c.get("authentication_username");
	if (!user) throw new HTTPException(401, { message: "Sign in first" });
	return user;
}

export async function listMarks(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const user = owner(c);
	const read = async (column: "starred" | "opened", limit: number) => {
		const { results } = await c.env.DB.prepare(
			`SELECT key FROM file_marks WHERE user=? AND bucket=? AND ${column}>0 ORDER BY ${column} DESC LIMIT ?`,
		)
			.bind(user, name, limit)
			.all<{ key: string }>();
		return results
			.map(({ key }) => key)
			.filter((key) => canBrowse(c, name, key));
	};
	return c.json({
		favorites: await read("starred", 500),
		recent: await read("opened", maxRecent),
	});
}

const mark = z.object({
	key: z.string().min(1).max(1024),
	starred: z.boolean().optional(),
	opened: z.literal(true).optional(),
});

export async function saveMark(c: AppContext) {
	const name = c.req.param("bucket") ?? "";
	const user = owner(c);
	const { data } = mark.safeParse(await c.req.json().catch(() => null));
	if (!data) throw new HTTPException(400, { message: "Invalid request" });
	if (!canBrowse(c, name, data.key)) requireKey(c, name, data.key, false);
	const db = c.env.DB;
	const now = Date.now();
	const statements = [
		db
			.prepare(
				"INSERT OR IGNORE INTO file_marks(user,bucket,key) VALUES(?,?,?)",
			)
			.bind(user, name, data.key),
	];
	for (const [column, value] of [
		["starred", data.starred && now],
		["opened", data.opened && now],
	] as const)
		if (value !== undefined)
			statements.push(
				db
					.prepare(
						`UPDATE file_marks SET ${column}=? WHERE user=? AND bucket=? AND key=?`,
					)
					.bind(Number(value), user, name, data.key),
			);
	statements.push(
		db
			.prepare(
				"DELETE FROM file_marks WHERE user=?1 AND bucket=?2 AND starred=0 AND key NOT IN (SELECT key FROM file_marks WHERE user=?1 AND bucket=?2 AND opened>0 ORDER BY opened DESC LIMIT ?3)",
			)
			.bind(user, name, maxRecent),
	);
	await db.batch(statements);
	return c.json({ success: true });
}

/** Links, favorites and recent files follow a file, or a folder, that moves. */
export async function followMove(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	from: string,
	to: string,
	links = true,
) {
	try {
		// Links of version 1 are files until they are used
		for (let i = 0; i < 5 && !(await importShares(db, bucket, name)); i++);
		const tables = links ? ["shares", "file_marks"] : ["file_marks"];
		// The files of a folder move one by one, here only the folders inside it
		const where = from.endsWith("/")
			? "substr(key,1,length(?2))=?2 AND substr(key,-1)='/'"
			: "key=?2";
		// What the replaced file had is kept too
		const other = (column: string) =>
			`${column}=max(${column},coalesce((SELECT o.${column} FROM file_marks o WHERE o.user=file_marks.user AND o.bucket=?3 AND o.key=?1||substr(file_marks.key,length(?2)+1)),0))`;
		await db.batch(
			[
				`UPDATE file_marks SET ${other("starred")},${other("opened")} WHERE bucket=?3 AND ${where}`,
				...tables.map(
					(table) =>
						`UPDATE OR REPLACE ${table} SET key=?1||substr(key,length(?2)+1) WHERE bucket=?3 AND ${where}`,
				),
			].map((sql) => db.prepare(sql).bind(to, from, name)),
		);
	} catch (error) {
		// The file was moved
		console.error("[r2-explorer] Links and favorites not updated", error);
	}
}
