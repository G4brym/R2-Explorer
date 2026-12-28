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
export const legacyKey = (id: string) => `${legacyPrefix}${id}.json`;

/** Service bindings answer to any method name, so check the type. */
export function isBucket(value: unknown): value is R2Bucket {
	return (value as object | undefined)?.constructor?.name === "R2Bucket";
}

export function insertShare(db: D1Database, share: Share, ignore = false) {
	return db
		.prepare(
			`INSERT ${ignore ? "OR IGNORE " : ""}INTO shares VALUES(?,?,?,?,?,?,?,?,?)`,
		)
		.bind(
			share.id,
			share.bucket,
			share.key,
			share.expires_at,
			share.password_hash,
			share.max_downloads,
			share.downloads,
			share.created_by,
			share.created_at,
		);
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
	const { results } = await c.env.DB.prepare(
		"SELECT name FROM explorer_meta WHERE name LIKE 'shares-imported:%'",
	).all<{ name: string }>();
	const imported = new Set(results.map((r) => r.name));
	for (const [name, bucket] of Object.entries(c.env)) {
		if (!isBucket(bucket) || imported.has(`shares-imported:${name}`)) continue;
		const legacy = await readLegacy(bucket, name, id);
		if (!legacy) continue;
		await insertShare(c.env.DB, legacy, true).run();
		return findShare(c.env.DB, id);
	}
	return null;
}

/** Imports every old link of a bucket, once. */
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
	if (await get(flag)) return;
	const page = await bucket.list({
		prefix: legacyPrefix,
		cursor: (await get(cursorFlag)) ?? undefined,
		limit: 200,
	});
	const statements: D1PreparedStatement[] = [];
	for (let i = 0; i < page.objects.length; i += 5) {
		const found = await Promise.all(
			page.objects.slice(i, i + 5).map(({ key }) => {
				const id = key.slice(legacyPrefix.length, -".json".length);
				return shareId.test(id) ? readLegacy(bucket, name, id) : null;
			}),
		);
		for (const share of found)
			if (share) statements.push(insertShare(db, share, true));
	}
	statements.push(
		page.truncated ? set(cursorFlag, page.cursor) : set(flag, "1"),
	);
	await db.batch(statements);
}
