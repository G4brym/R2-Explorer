import type { AppContext } from "../types";

export type Share = {
	id: string;
	bucket: string;
	key: string;
	expires_at: number | null;
	password_hash: string | null;
	max_downloads: number;
	downloads: number;
	created_by: string;
	created_at: number;
};

type LegacyShare = {
	key: string;
	expiresAt?: number;
	passwordHash?: string;
	maxDownloads?: number;
	currentDownloads?: number;
	createdBy?: string;
	createdAt?: number;
};

export const shareId = /^[a-f0-9]{10}$|^[a-f0-9]{32}$/;
const legacyPrefix = ".r2-explorer/sharable-links/";
const legacyKey = (id: string) => `${legacyPrefix}${id}.json`;

/** Service bindings answer to any method name, so check the type. */
export function isBucket(value: unknown): value is R2Bucket {
	return (value as object | undefined)?.constructor?.name === "R2Bucket";
}

const values = (share: Share) => [
	share.id,
	share.bucket,
	share.key,
	share.expires_at,
	share.password_hash,
	share.max_downloads,
	share.downloads,
	share.created_by,
	share.created_at,
];

export function insertShare(db: D1Database, share: Share) {
	return db
		.prepare("INSERT INTO shares VALUES(?,?,?,?,?,?,?,?,?)")
		.bind(...values(share));
}

/** Never brings back a link revoked while its old file was being read. */
function importShare(db: D1Database, share: Share) {
	return db
		.prepare(
			"INSERT OR IGNORE INTO shares SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9 WHERE NOT EXISTS(SELECT 1 FROM revoked_shares WHERE id=?1)",
		)
		.bind(...values(share));
}

export async function revokeShare(
	db: D1Database,
	bucket: R2Bucket,
	id: string,
) {
	await db.batch([
		db.prepare("INSERT OR IGNORE INTO revoked_shares VALUES(?)").bind(id),
		db.prepare("DELETE FROM shares WHERE id=?").bind(id),
		db.prepare("DELETE FROM share_attempts WHERE share=?").bind(id),
	]);
	await bucket.delete(legacyKey(id));
}

export function findShare(db: D1Database, id: string) {
	return db.prepare("SELECT * FROM shares WHERE id=?").bind(id).first<Share>();
}

async function readLegacy(bucket: R2Bucket, name: string, id: string) {
	const object = await bucket.get(legacyKey(id));
	const old = await object?.json<LegacyShare>().catch(() => null);
	if (!old?.key) return null;
	return {
		id,
		bucket: name,
		key: old.key,
		expires_at: old.expiresAt ?? null,
		password_hash: old.passwordHash ?? null,
		max_downloads: old.maxDownloads ?? 0,
		downloads: old.currentDownloads ?? 0,
		created_by: old.createdBy ?? "anonymous",
		created_at: old.createdAt ?? object?.uploaded.getTime() ?? 0,
	} satisfies Share;
}

/** Links created before 2.0 are JSON files in the bucket, import on first use. */
export async function openShare(c: AppContext, id: string) {
	if (!shareId.test(id)) return null;
	const share = await findShare(c.env.DB, id);
	if (share) return share;
	for (const [name, bucket] of Object.entries(c.env)) {
		if (!isBucket(bucket)) continue;
		const legacy = await readLegacy(bucket, name, id);
		if (!legacy) continue;
		await importShare(c.env.DB, legacy).run();
		return findShare(c.env.DB, id);
	}
	return null;
}

/**
 * Imports the old links of a bucket. Looks again after an hour, version 1 may
 * have been used in the meantime. Only new links are read, one page per call.
 * Returns true when there are no more.
 */
export async function importShares(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
) {
	const flag = `shares-imported:${name}`;
	const cursorFlag = `shares-cursor:${name}`;
	const get = (key: string) =>
		db
			.prepare("SELECT value FROM explorer_meta WHERE name=?")
			.bind(key)
			.first<string>("value");
	const set = (key: string, value: string) =>
		db
			.prepare("INSERT OR REPLACE INTO explorer_meta VALUES(?,?)")
			.bind(key, value);
	if (Date.now() - Number(await get(flag)) < 60 * 60 * 1000) return true;
	const page = await bucket.list({
		prefix: legacyPrefix,
		cursor: (await get(cursorFlag)) ?? undefined,
		limit: 200,
	});
	const ids = page.objects
		.map(({ key }) => key.slice(legacyPrefix.length, -".json".length))
		.filter((id) => shareId.test(id));
	const { results } = await db
		.prepare(
			"SELECT id FROM shares WHERE id IN (SELECT value FROM json_each(?1)) UNION SELECT id FROM revoked_shares WHERE id IN (SELECT value FROM json_each(?1))",
		)
		.bind(JSON.stringify(ids))
		.all<{ id: string }>();
	const known = new Set(results.map(({ id }) => id));
	const fresh = ids.filter((id) => !known.has(id));
	const statements: D1PreparedStatement[] = [];
	for (let i = 0; i < fresh.length; i += 5) {
		const found = await Promise.all(
			fresh.slice(i, i + 5).map((id) => readLegacy(bucket, name, id)),
		);
		for (const share of found)
			if (share) statements.push(importShare(db, share));
	}
	if (page.truncated) statements.push(set(cursorFlag, page.cursor));
	else
		statements.push(
			set(flag, String(Date.now())),
			db.prepare("DELETE FROM explorer_meta WHERE name=?").bind(cursorFlag),
		);
	await db.batch(statements);
	return !page.truncated;
}
