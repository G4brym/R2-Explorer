import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoMoved } from "../photos/index";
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
	return moved;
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

		return moveObject(c, bucketName, oldKey, newKey, data.body.replace);
	}
}
