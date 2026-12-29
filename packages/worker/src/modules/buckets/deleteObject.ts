import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoMoved, photosDeleted } from "../photos/index";
import { unindexFile } from "./search";
import { moveToTrash, trashPrefix } from "./transfer";

/** Sends it to the recycle bin when it's on, and returns its place there. */
export async function deleteObject(
	c: AppContext,
	bucketName: string,
	key: string,
) {
	const bucket = c.env[bucketName];
	requireKey(c, bucketName, key);
	if (c.get("config").recycleBin && !key.startsWith(".r2-explorer/")) {
		try {
			const { key: entry } = await moveToTrash(bucket, key);
			await unindexFile(c, bucketName, key);
			await photoMoved(c.env.DB, bucket, bucketName, key, entry);
			return entry.slice(trashPrefix.length);
		} catch (error) {
			if (!(error instanceof HTTPException && error.status === 404))
				throw error;
		}
	} else {
		await bucket.delete(key);
		await unindexFile(c, bucketName, key);
		await photosDeleted(c.env.DB, bucket, bucketName, [key]);
	}
}

export class DeleteObject extends OpenAPIRoute {
	schema = {
		operationId: "post-bucket-delete-object",
		tags: ["Buckets"],
		summary: "Delete object",
		request: {
			params: z.object({
				bucket: z.string(),
			}),
			body: {
				content: {
					"application/json": {
						schema: z.object({
							key: z.string().describe("base64 encoded file key"),
						}),
					},
				},
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();

		const bucketName = data.params.bucket; // Store bucket name
		const bucket = c.env[bucketName] as R2Bucket | undefined; // Explicitly type as potentially undefined

		if (!bucket) {
			// Using Hono's HTTPException for proper error response
			throw new HTTPException(500, {
				message: `Bucket binding not found: ${bucketName}`,
			});
		}

		const key = decodeURIComponent(escape(atob(data.body.key)));

		const trash = await deleteObject(c, bucketName, key);
		return { success: true, ...(trash ? { trash } : {}) };
	}
}
