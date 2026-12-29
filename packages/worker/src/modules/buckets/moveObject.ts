import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { followMove } from "../marks";
import { fileSaved, photoMoved } from "../photos/index";
import { unindexFile } from "./search";
import { transfer } from "./transfer";

export async function moveObject(
	c: AppContext,
	bucketName: string,
	from: string,
	to: string,
	replace?: boolean,
) {
	const bucket = c.env[bucketName];
	requireKey(c, bucketName, from);
	requireKey(c, bucketName, to);
	const moved = await transfer(bucket, from, to, true, replace);
	await unindexFile(c, bucketName, from);
	await photoMoved(c.env.DB, bucket, bucketName, from, to);
	await fileSaved(c, bucketName, moved);
	// The object of a folder can move without its files, here in the API
	if (
		!from.endsWith("/") ||
		(to.endsWith("/") && (await isEmpty(bucket, from)))
	)
		await followMove(c.env.DB, bucket, bucketName, from, to);
	return moved;
}

async function isEmpty(bucket: R2Bucket, folder: string) {
	const { objects } = await bucket.list({ prefix: folder, limit: 2 });
	return objects.every(({ key }) => key === folder);
}

/** The last step, after moving each file: the folder itself and its links. */
async function moveFolder(
	c: AppContext,
	bucketName: string,
	from: string,
	to: string,
	merged = false,
) {
	const bucket = c.env[bucketName];
	if (!to.endsWith("/") || to.startsWith(from))
		throw new HTTPException(400, { message: "Choose a different destination" });
	requireKey(c, bucketName, from);
	requireKey(c, bucketName, to);
	if (!(await isEmpty(bucket, from)))
		throw new HTTPException(409, { message: "The folder still has files" });
	// Folders created by other tools don't have an object
	if (await bucket.head(from)) await transfer(bucket, from, to, true, true);
	// A link never starts to share what was already in another folder
	await followMove(c.env.DB, bucket, bucketName, from, to, !merged);
	return { success: true };
}

export class MoveObject extends OpenAPIRoute {
	schema = {
		operationId: "post-bucket-move-object",
		tags: ["Buckets"],
		summary: "Move object",
		request: {
			params: z.object({
				bucket: z.string(),
			}),
			body: {
				content: {
					"application/json": {
						schema: z.object({
							replace: z.boolean().optional(),
							merged: z
								.boolean()
								.optional()
								.describe("The new folder already had files"),
							oldKey: z.string().describe("base64 encoded file key"),
							newKey: z.string().describe("base64 encoded file key"),
						}),
					},
				},
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();

		const bucketName = data.params.bucket;
		const bucket = c.env[bucketName] as R2Bucket | undefined;

		if (!bucket) {
			throw new HTTPException(500, {
				message: `Bucket binding not found: ${bucketName}`,
			});
		}

		const oldKey = decodeURIComponent(escape(atob(data.body.oldKey)));
		const newKey = decodeURIComponent(escape(atob(data.body.newKey)));

		if (oldKey.endsWith("/"))
			return moveFolder(c, bucketName, oldKey, newKey, data.body.merged);
		return moveObject(c, bucketName, oldKey, newKey, data.body.replace);
	}
}
