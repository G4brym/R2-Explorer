import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireAdmin } from "../../foundation/permissions";
import type { AppContext, ShareMetadata } from "../../types";

export class CreateShareLink extends OpenAPIRoute {
	schema = {
		operationId: "post-bucket-create-share-link",
		tags: ["Buckets"],
		summary: "Create shareable link for file",
		request: {
			params: z.object({
				bucket: z.string(),
				key: z.string(),
			}),
			body: {
				content: {
					"application/json": {
						schema: z.object({
							shareId: z
								.string()
								.regex(/^[a-f0-9]{10}$|^[a-f0-9]{32}$/)
								.optional(),
							expiresIn: z
								.number()
								.optional()
								.describe("Expiration time in seconds"),
							password: z.string().optional().describe("Optional password"),
							maxDownloads: z
								.number()
								.optional()
								.describe(
									"Maximum downloads, 0 for unlimited. Unchanged when omitted while editing",
								),
						}),
					},
				},
			},
		},
		responses: {
			"200": {
				description: "Share link created successfully",
				content: {
					"application/json": {
						schema: z.object({
							shareId: z.string(),
							shareUrl: z.string(),
							expiresAt: z.number().optional(),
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

		const key = decodeURIComponent(
			escape(atob(data.params.key.replaceAll("-", "+").replaceAll("_", "/"))),
		);

		// Verify the file exists
		if (!key || key.startsWith(".r2-explorer/"))
			return c.text("Cannot share internal objects", 400);
		const fileExists = key.endsWith("/")
			? (await bucket.list({ prefix: key, limit: 1 })).objects.length
			: await bucket.head(key);
		if (!fileExists) {
			throw new HTTPException(404, {
				message: `File not found: ${key}`,
			});
		}

		const editing = data.body.shareId;
		const shareId = editing ?? crypto.randomUUID().replaceAll("-", "");
		const prior = editing
			? await bucket.get(`.r2-explorer/sharable-links/${shareId}.json`)
			: null;
		const previous = await prior?.json<ShareMetadata>();
		if (editing && previous?.key !== key) return c.notFound();
		// Hash password if provided
		let passwordHash =
			data.body.password === undefined ? previous?.passwordHash : undefined;
		if (data.body.password) {
			const encoder = new TextEncoder();
			const passwordData = encoder.encode(data.body.password);
			const hashBuffer = await crypto.subtle.digest("SHA-256", passwordData);
			passwordHash = Array.from(new Uint8Array(hashBuffer))
				.map((b) => b.toString(16).padStart(2, "0"))
				.join("");
		}

		// Calculate expiration timestamp
		const expiresAt =
			editing && data.body.expiresIn === undefined
				? previous?.expiresAt
				: data.body.expiresIn
					? Date.now() + data.body.expiresIn * 1000
					: undefined;

		// Create share metadata
		const shareMetadata: ShareMetadata = {
			bucket: bucketName,
			key: key,
			expiresAt: expiresAt,
			passwordHash: passwordHash,
			maxDownloads: data.body.maxDownloads ?? previous?.maxDownloads,
			currentDownloads: previous?.currentDownloads ?? 0,
			createdBy:
				previous?.createdBy ??
				(c.get("authentication_username") || "anonymous"),
			createdAt: previous?.createdAt ?? Date.now(),
		};

		// Store share metadata in R2
		const saved = await bucket.put(
			`.r2-explorer/sharable-links/${shareId}.json`,
			JSON.stringify(shareMetadata),
			{
				onlyIf: prior
					? { etagMatches: prior.etag }
					: new Headers({ "If-None-Match": "*" }),
				httpMetadata: { contentType: "application/json" },
				customMetadata: {
					targetBucket: bucketName,
					targetKey: key,
				},
			},
		);

		if (!saved) return c.text("Share changed. Reload and retry.", 409);
		// Construct share URL
		const shareUrl = `${new URL(c.req.url).origin}/share/${shareId}`;

		return c.json({
			shareId,
			shareUrl,
			expiresAt,
		});
	}
}
