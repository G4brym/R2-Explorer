import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { parseMetadata } from "../../foundation/dates";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { photoAdded } from "../photos/index";

export class PutObject extends OpenAPIRoute {
	schema = {
		operationId: "post-bucket-upload-object",
		tags: ["Buckets"],
		summary: "Upload object",
		request: {
			body: {
				content: {
					"application/octet-stream": {
						schema: z.object({}).openapi({
							type: "string",
							format: "binary",
						}),
					},
				},
			},
			params: z.object({
				bucket: z.string(),
			}),
			query: z.object({
				key: z.string().describe("base64 encoded file key"),
				createOnly: z
					.enum(["true", "false"])
					.optional()
					.describe("Answer 409 instead of replacing a file"),
				etag: z
					.string()
					.optional()
					.describe("Answer 409 when the file is no longer this version"),
				customMetadata: z
					.string()
					.nullable()
					.optional()
					.describe("base64 encoded json string"),
				httpMetadata: z
					.string()
					.nullable()
					.optional()
					.describe("base64 encoded json string"),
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

		const key = decodeURIComponent(escape(atob(data.query.key)));

		let customMetadata = undefined;
		if (data.query.customMetadata) {
			try {
				customMetadata = JSON.parse(
					decodeURIComponent(escape(atob(data.query.customMetadata))),
				);
			} catch {
				throw new HTTPException(400, {
					message: "Invalid customMetadata: expected base64-encoded JSON",
				});
			}
		}

		let httpMetadata = undefined;
		if (data.query.httpMetadata) {
			try {
				httpMetadata = JSON.parse(
					decodeURIComponent(escape(atob(data.query.httpMetadata))),
				);
			} catch {
				throw new HTTPException(400, {
					message: "Invalid httpMetadata: expected base64-encoded JSON",
				});
			}
		}

		requireKey(c, bucketName, key);
		const saved = await bucket.put(key, c.req.raw.body, {
			customMetadata: customMetadata,
			httpMetadata: parseMetadata(httpMetadata),
			onlyIf:
				data.query.createOnly === "true"
					? new Headers({ "If-None-Match": "*" })
					: data.query.etag
						? { etagMatches: data.query.etag }
						: undefined,
		});
		if (!saved)
			throw new HTTPException(409, {
				message: data.query.etag
					? "This file was changed elsewhere"
					: "Destination already exists",
			});
		await photoAdded(c, bucketName, saved);
		return saved;
	}
}
