import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { admin, allowed, canBrowse } from "../../foundation/permissions";
import type { AppContext } from "../../types";

export class ListObjects extends OpenAPIRoute {
	schema = {
		operationId: "get-bucket-list-objects",
		tags: ["Buckets"],
		summary: "List objects",
		request: {
			params: z.object({
				bucket: z.string(),
			}),
			query: z.object({
				limit: z.number().optional(),
				prefix: z
					.string()
					.nullable()
					.optional()
					.describe("base64 encoded prefix"),
				cursor: z.string().nullable().optional(),
				delimiter: z.string().nullable().optional(),
				startAfter: z.string().nullable().optional(),
				include: z.enum(["httpMetadata", "customMetadata"]).array().optional(),
			}),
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

		const prefix = data.query.prefix
			? decodeURIComponent(escape(atob(data.query.prefix)))
			: "";
		if (!canBrowse(c, bucketName, prefix))
			return c.text("Permission denied", 403);
		const page = await bucket.list({
			limit: data.query.limit,
			prefix,
			cursor: data.query.cursor,
			startAfter: data.query.startAfter,
			delimiter: data.query.delimiter ? data.query.delimiter : "",
			// @ts-ignore
			include: data.query.include,
		});
		if (admin(c, bucketName)) return page;
		return {
			...page,
			objects: page.objects.filter((o) => allowed(c, bucketName, o.key)),
			delimitedPrefixes: page.delimitedPrefixes.filter((key) =>
				canBrowse(c, bucketName, key),
			),
		};
	}
}
