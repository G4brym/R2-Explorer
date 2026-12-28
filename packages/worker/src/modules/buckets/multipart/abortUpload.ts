import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { requireKey } from "../../../foundation/permissions";
import type { AppContext } from "../../../types";

export class AbortUpload extends OpenAPIRoute {
	schema = {
		operationId: "post-multipart-abort-upload",
		tags: ["Multipart"],
		summary: "Abort upload",
		request: {
			params: z.object({
				bucket: z.string(),
			}),
			body: {
				content: {
					"application/json": {
						schema: z.object({
							uploadId: z.string(),
							key: z.string().describe("base64 encoded file key"),
						}),
					},
				},
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();

		const bucket = c.env[data.params.bucket];

		if (
			!bucket ||
			typeof bucket !== "object" ||
			!("resumeMultipartUpload" in bucket)
		) {
			return Response.json(
				{ error: `Bucket binding not found: ${data.params.bucket}` },
				{ status: 500 },
			);
		}

		const key = decodeURIComponent(escape(atob(data.body.key)));
		requireKey(c, data.params.bucket, key);

		try {
			await bucket.resumeMultipartUpload(key, data.body.uploadId).abort();

			return { success: true };
		} catch (error: any) {
			return Response.json({ msg: error.message }, { status: 400 });
		}
	}
}
