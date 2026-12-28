import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { followMove } from "../marks";
import { photoAdded, photoMoved } from "../photos/index";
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
	await photoMoved(c.env.DB, bucket, bucketName, from, to);
	await photoAdded(c, bucketName, moved);
	await followMove(c.env.DB, bucket, bucketName, from, to);
	return moved;
}

/** The last step, after moving each file: the folder itself and its links. */
async function moveFolder(
	c: AppContext,
	bucketName: string,
	from: string,
	to: string,
) {
	const bucket = c.env[bucketName];
	if (!to.endsWith("/") || to.startsWith(from))
		throw new HTTPException(400, { message: "Choose a different destination" });
	requireKey(c, bucketName, from);
	requireKey(c, bucketName, to);
	// Folders created by other tools don't have an object
	if (await bucket.head(from)) await transfer(bucket, from, to, true, true);
	await followMove(c.env.DB, bucket, bucketName, from, to);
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

		if (oldKey.endsWith("/")) return moveFolder(c, bucketName, oldKey, newKey);
		return moveObject(c, bucketName, oldKey, newKey, data.body.replace);
	}
}
