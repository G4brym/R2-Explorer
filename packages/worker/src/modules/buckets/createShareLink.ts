import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { hashPassword } from "../../foundation/passwords";
import { requireAdmin } from "../../foundation/permissions";
import type { AppContext } from "../../types";
import { insertShare, openShare } from "../shares";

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

		const db = c.env.DB;
		const editing = data.body.shareId;
		const shareId = editing ?? crypto.randomUUID().replaceAll("-", "");
		const previous = editing ? await openShare(c, shareId) : null;
		if (editing && (previous?.key !== key || previous.bucket !== bucketName))
			return c.notFound();
		// An empty password removes it
		const passwordHash = data.body.password
			? await hashPassword(data.body.password)
			: data.body.password === undefined
				? (previous?.password_hash ?? null)
				: null;
		const expiresAt =
			editing && data.body.expiresIn === undefined
				? previous?.expires_at
				: data.body.expiresIn
					? Date.now() + data.body.expiresIn * 1000
					: null;
		const maxDownloads = data.body.maxDownloads ?? previous?.max_downloads ?? 0;

		if (previous) {
			const { meta } = await db
				.prepare(
					"UPDATE shares SET expires_at=?,password_hash=?,max_downloads=? WHERE id=?",
				)
				.bind(expiresAt, passwordHash, maxDownloads, shareId)
				.run();
			if (!meta.changes) return c.notFound();
		} else
			await insertShare(db, {
				id: shareId,
				bucket: bucketName,
				key,
				expires_at: expiresAt,
				password_hash: passwordHash,
				max_downloads: maxDownloads,
				downloads: 0,
				created_by: c.get("authentication_username") || "anonymous",
				created_at: Date.now(),
			}).run();

		// Construct share URL
		const shareUrl = `${new URL(c.req.url).origin}/share/${shareId}`;

		return c.json({
			shareId,
			shareUrl,
			expiresAt: expiresAt ?? undefined,
		});
	}
}
