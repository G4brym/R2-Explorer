import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoMoved } from "../photos/index";
import { transfer } from "./transfer";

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

		requireKey(c, bucketName, oldKey);
		requireKey(c, bucketName, newKey);
		const moved = await transfer(
			bucket,
			oldKey,
			newKey,
			true,
			data.body.replace,
		);
		await photoMoved(c.env.DB, bucket, bucketName, oldKey, newKey);
		return moved;
	}
}
