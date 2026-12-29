import { HTTPException } from "hono/http-exception";
import { retentionDays } from "../../foundation/config";
import { admin, requireAdmin, requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoAdded, photoMoved, photosDeleted } from "../photos/index";

export const trashPrefix = ".r2-explorer/trash/";

// R2 accepts about 5 GB per write, larger objects are copied in parts
const maxWrite = 4 * 1024 ** 3;
const changed = () =>
	new HTTPException(409, { message: "Source changed during copy" });

/** Copies the content of an object. Returns null when the target exists. */
export async function write(
	bucket: R2Bucket,
	object: R2Object,
	target: string,
	metadata: Pick<R2Object, "customMetadata" | "httpMetadata">,
	replace: boolean,
	limit = maxWrite,
	partSize = 512 * 1024 ** 2,
) {
	const options = {
		customMetadata: metadata.customMetadata,
		httpMetadata: metadata.httpMetadata,
	};
	const onlyIf = { etagMatches: object.etag };
	if (object.size <= limit) {
		const source = await bucket.get(object.key, { onlyIf });
		if (!source || !("body" in source)) throw changed();
		return bucket.put(target, source.body, {
			...options,
			onlyIf: replace ? undefined : new Headers({ "If-None-Match": "*" }),
		});
	}

	const free = async () => replace || !(await bucket.head(target));
	if (!(await free())) return null;
	const upload = await bucket.createMultipartUpload(target, options);
	try {
		const parts: R2UploadedPart[] = [];
		for (let offset = 0; offset < object.size; offset += partSize) {
			const part = await bucket.get(object.key, {
				onlyIf,
				range: { offset, length: Math.min(partSize, object.size - offset) },
			});
			if (!part || !("body" in part)) throw changed();
			parts.push(await upload.uploadPart(parts.length + 1, part.body));
		}
		// Completing can't be conditional, check as late as possible
		if (!(await free())) {
			await upload.abort();
			return null;
		}
		return await upload.complete(parts);
	} catch (error) {
		await upload.abort().catch(() => {});
		throw error;
	}
}

export async function transfer(
	bucket: R2Bucket,
	source: string,
	target: string,
	move: boolean,
	replace = false,
) {
	if (!target || source === target)
		throw new HTTPException(400, { message: "Choose a different destination" });
	const object = await bucket.head(source);
	if (!object)
		throw new HTTPException(404, {
			message: `Source object not found: ${source}`,
		});
	const result = await write(bucket, object, target, object, replace);
	if (!result)
		throw new HTTPException(409, { message: "Destination already exists" });
	if (move) {
		// R2 has no atomic rename. Never delete a version known to have changed.
		if ((await bucket.head(source))?.version !== object.version)
			throw new HTTPException(409, {
				message: "Source changed during copy; both versions retained",
			});
		await bucket.delete(source);
	}
	return result;
}

// Trash entries are `<uuid>/<key>`. When that exceeds the R2 key limit the
// object is stored as `<uuid>/~long` and its key as the content of `<uuid>`.
const longEntry = "~long";
const maxKeyBytes = 1024;

/** Entries sort the newest first, because R2 lists by name. */
function trashTime(time: number) {
	const hex = (0xffffffffffff - time).toString(16).padStart(12, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8)}`;
}
/** Looks like a UUID. */
const trashId = () => trashTime(Date.now()) + crypto.randomUUID().slice(13);

export async function moveToTrash(bucket: R2Bucket, key: string) {
	const entry = trashPrefix + trashId();
	const target = `${entry}/${key}`;
	if (new TextEncoder().encode(target).length <= maxKeyBytes)
		return transfer(bucket, key, target, true);

	await bucket.put(entry, key);
	try {
		return await transfer(bucket, key, `${entry}/${longEntry}`, true);
	} catch (error) {
		// Keep the name only if a copy was made
		if (!(await bucket.head(`${entry}/${longEntry}`)))
			await bucket.delete(entry);
		throw error;
	}
}

/** Original key of a trash entry, `name` is set for the long ones. */
async function originalKey(bucket: R2Bucket, id: string) {
	const key = id.slice(37);
	if (key !== longEntry) return { key };
	const name = trashPrefix + id.slice(0, 36);
	const stored = await bucket.get(name);
	return stored ? { key: await stored.text(), name } : { key };
}

export async function trash(c: AppContext) {
	if (!c.get("config").recycleBin) return c.notFound();
	const name = c.req.param("bucket") ?? "";
	const bucket = c.env[name];
	if (!bucket?.list) return c.notFound();
	if (c.req.method === "GET") {
		requireAdmin(c, name);
		// Also works for people that didn't add the scheduled maintenance
		if (!c.req.query("cursor") && !c.get("config").readonly)
			await purgeTrash(c.env.DB, bucket, name, retentionDays(c.get("config")), {
				startAfter:
					trashPrefix +
					trashTime(Date.now() - retentionDays(c.get("config")) * 864e5),
			});
		const page = await bucket.list({
			prefix: trashPrefix,
			cursor: c.req.query("cursor"),
			limit: 100,
		});
		return c.json({
			items: await Promise.all(
				page.objects
					.map((o) => ({
						id: o.key.slice(trashPrefix.length),
						deleted: o.uploaded,
					}))
					.filter(({ id }) => id.includes("/"))
					.map(async (item) => ({
						...item,
						key: (await originalKey(bucket, item.id)).key,
					})),
			),
			cursor: page.truncated ? page.cursor : null,
		});
	}
	const { id, purge, empty } = await c.req.json();
	if (purge || empty) requireAdmin(c, name);
	if (empty === true) {
		const page = await bucket.list({ prefix: trashPrefix });
		const keys = page.objects.map((o) => o.key);
		if (keys.length) await bucket.delete(keys);
		await photosDeleted(c.env.DB, bucket, name, keys);
		return c.json({ more: page.truncated });
	}
	if (
		typeof id !== "string" ||
		!/^[a-f0-9-]{36}\/.+/.test(id) ||
		id.slice(37).startsWith(".r2-explorer/")
	)
		return c.text("Invalid trash entry", 400);
	const original = await originalKey(bucket, id);
	// To undo their own changes, people need the id that deleting returned
	if (!admin(c, name)) requireKey(c, name, original.key);
	if (purge === true) {
		await bucket.delete(trashPrefix + id);
		await photosDeleted(c.env.DB, bucket, name, [trashPrefix + id]);
	} else {
		const restored = await transfer(
			bucket,
			trashPrefix + id,
			original.key,
			true,
		);
		await photoMoved(c.env.DB, bucket, name, trashPrefix + id, original.key);
		await photoAdded(c, name, restored);
	}
	if (original.name) await bucket.delete(original.name);
	return c.json({ success: true });
}

/** Removes entries older than the retention, one page per call. */
export async function purgeTrash(
	db: D1Database,
	bucket: R2Bucket,
	name: string,
	days: number,
	from: { cursor?: string; startAfter?: string } = {},
) {
	const limit = Date.now() - days * 24 * 60 * 60 * 1000;
	const page = await bucket.list({ prefix: trashPrefix, ...from });
	const keys = page.objects
		.filter((o) => o.uploaded.getTime() < limit)
		.map((o) => o.key);
	if (keys.length) {
		await bucket.delete(keys);
		await photosDeleted(db, bucket, name, keys);
	}
	return page.truncated ? page.cursor : null;
}
