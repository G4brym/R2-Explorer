import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoAdded } from "../photos/index";
import { transfer } from "./transfer";

export class CopyObject extends OpenAPIRoute {
	schema = {
		operationId: "post-bucket-copy-object",
		tags: ["Buckets"],
		summary: "Copy object",
		request: {
			params: z.object({
				bucket: z.string(),
			}),
			body: {
				content: {
					"application/json": {
						schema: z.object({
							replace: z.boolean().optional(),
							sourceKey: z.string().describe("base64 encoded source file key"),
							destinationKey: z
								.string()
								.describe("base64 encoded destination file key"),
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

		const sourceKey = decodeURIComponent(escape(atob(data.body.sourceKey)));
		const destinationKey = decodeURIComponent(
			escape(atob(data.body.destinationKey)),
		);

		requireKey(c, bucketName, sourceKey, false);
		requireKey(c, bucketName, destinationKey);
		const copy = await transfer(
			bucket,
			sourceKey,
			destinationKey,
			false,
			data.body.replace,
		);
		await photoAdded(c, bucketName, copy);
		return copy;
	}
}
