import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireAdmin } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { legacyKey, openShare } from "../shares";

export class DeleteShareLink extends OpenAPIRoute {
	schema = {
		operationId: "delete-bucket-share-link",
		tags: ["Buckets"],
		summary: "Revoke/delete a share link",
		request: {
			params: z.object({
				bucket: z.string(),
				shareId: z.string().describe("10-character share ID"),
			}),
		},
		responses: {
			"200": {
				description: "Share link deleted successfully",
				content: {
					"application/json": {
						schema: z.object({
							success: z.boolean(),
						}),
					},
				},
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();

		requireAdmin(c, data.params.bucket);
		const bucketName = data.params.bucket;
		const bucket = c.env[bucketName] as R2Bucket | undefined;

		if (!bucket) {
			throw new HTTPException(500, {
				message: `Bucket binding not found: ${bucketName}`,
			});
		}

		const { shareId } = data.params;
		const share = await openShare(c, shareId);
		if (share?.bucket !== bucketName) {
			throw new HTTPException(404, {
				message: `Share link not found: ${shareId}`,
			});
		}

		// The old file goes first, or the link could be imported again
		await bucket.delete(legacyKey(shareId));
		await c.env.DB.batch([
			c.env.DB.prepare("DELETE FROM shares WHERE id=?").bind(shareId),
			c.env.DB.prepare("DELETE FROM share_attempts WHERE share=?").bind(
				shareId,
			),
		]);

		return c.json({ success: true });
	}
}
