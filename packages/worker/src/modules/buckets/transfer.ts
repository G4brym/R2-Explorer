import { HTTPException } from "hono/http-exception";
import { requireAdmin } from "../../foundation/permissions";
import type { AppContext } from "../../types";

export const trashPrefix = ".r2-explorer/trash/";

export async function transfer(
	bucket: R2Bucket,
	source: string,
	target: string,
	move: boolean,
	replace = false,
) {
	if (!target || source === target)
		throw new HTTPException(400, { message: "Choose a different destination" });
	const object = await bucket.get(source);
	if (!object)
		throw new HTTPException(404, {
			message: `Source object not found: ${source}`,
		});
	const result = await bucket.put(target, object.body, {
		customMetadata: object.customMetadata,
		httpMetadata: object.httpMetadata,
		onlyIf: replace ? undefined : new Headers({ "If-None-Match": "*" }),
	});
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

export async function trash(c: AppContext) {
	requireAdmin(c, c.req.param("bucket") ?? "");
	if (!c.get("config").recycleBin) return c.notFound();
	const bucket = c.env[c.req.param("bucket") ?? ""];
	if (!bucket?.list) return c.notFound();
	if (c.req.method === "GET") {
		const page = await bucket.list({
			prefix: trashPrefix,
			cursor: c.req.query("cursor"),
			limit: 100,
		});
		return c.json({
			items: page.objects.map((o) => ({
				id: o.key.slice(trashPrefix.length),
				deleted: o.uploaded,
			})),
			cursor: page.truncated ? page.cursor : null,
		});
	}
	const { id } = await c.req.json();
	if (
		typeof id !== "string" ||
		!/^[a-f0-9-]{36}\/.+/.test(id) ||
		id.slice(37).startsWith(".r2-explorer/")
	)
		return c.text("Invalid trash entry", 400);
	await transfer(bucket, trashPrefix + id, id.slice(37), true);
	return c.json({ success: true });
}
