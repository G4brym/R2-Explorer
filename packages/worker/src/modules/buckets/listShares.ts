import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireAdmin } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { type Share, importShares } from "../shares";

export async function listShares(
	c: AppContext,
	bucketName: string,
	cursor = "",
) {
	requireAdmin(c, bucketName);
	const bucket = c.env[bucketName];
	await importShares(c.env.DB, bucket, bucketName);
	const [before, beforeId] = cursor.split(":");
	const { results } = await c.env.DB.prepare(
		"SELECT * FROM shares WHERE bucket=?1 AND (?2='' OR created_at<?3 OR (created_at=?3 AND id<?4)) ORDER BY created_at DESC,id DESC LIMIT 26",
	)
		.bind(bucketName, before, Number(before) || 0, beforeId ?? "")
		.all<Share>();
	const page = results.slice(0, 25);
	const last = page.at(-1);
	const origin = new URL(c.req.url).origin;

	return {
		shares: page.map((share) => ({
			shareId: share.id,
			shareUrl: `${origin}/share/${share.id}`,
			key: share.key,
			expiresAt: share.expires_at ?? undefined,
			maxDownloads: share.max_downloads || undefined,
			currentDownloads: share.downloads,
			createdBy: share.created_by,
			createdAt: share.created_at,
			isExpired: !!share.expires_at && Date.now() > share.expires_at,
			hasPassword: !!share.password_hash,
		})),
		cursor: results.length > 25 ? `${last?.created_at}:${last?.id}` : null,
	};
}

export class ListShares extends OpenAPIRoute {
	schema = {
		operationId: "get-bucket-shares",
		tags: ["Buckets"],
		summary: "List shares in bucket, 25 per page",
		request: {
			query: z.object({ cursor: z.string().optional() }),
			params: z.object({
				bucket: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "List of active shares",
				content: {
					"application/json": {
						schema: z.object({
							shares: z.array(
								z.object({
									shareId: z.string(),
									shareUrl: z.string(),
									key: z.string(),
									expiresAt: z.number().optional(),
									maxDownloads: z.number().optional(),
									currentDownloads: z.number(),
									createdBy: z.string(),
									createdAt: z.number(),
									isExpired: z.boolean(),
									hasPassword: z.boolean(),
									missing: z.boolean().describe("The file no longer exists"),
								}),
							),
							cursor: z
								.string()
								.nullable()
								.describe("Pass it back to get the next page"),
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

		const { shares, cursor } = await listShares(
			c,
			bucketName,
			data.query.cursor,
		);
		const exists = async (key: string) =>
			key.endsWith("/")
				? (await bucket.list({ prefix: key, limit: 1 })).objects.length > 0
				: !!(await bucket.head(key));
		return c.json({
			shares: await Promise.all(
				shares.map(async (share) => ({
					...share,
					missing: !(await exists(share.key)),
				})),
			),
			cursor,
		});
	}
}
