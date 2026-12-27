import { OpenAPIRoute } from "chanfana";
import { html } from "hono/html";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AppContext, ShareMetadata } from "../../types";

export class GetShareLink extends OpenAPIRoute {
	schema = {
		operationId: "get-share-link",
		tags: ["Sharing"],
		summary: "Access shared file",
		security: [], // Public endpoint - no auth required
		request: {
			params: z.object({
				shareId: z.string().describe("Share ID"),
			}),
			query: z.object({
				file: z.string().optional(),
				cursor: z.string().optional(),
				password: z
					.string()
					.optional()
					.describe("Password for protected shares"),
			}),
		},
		responses: {
			"200": {
				description: "File retrieved successfully",
			},
			"401": {
				description: "Password required or incorrect",
			},
			"404": {
				description: "Share link not found",
			},
			"410": {
				description: "Share link expired",
			},
			"403": {
				description: "Download limit reached",
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		return serveShare(c, data.params.shareId, data.query);
	}
}
export async function postShare(c: AppContext) {
	const form = await c.req.parseBody();
	return serveShare(c, c.req.param("shareId") ?? "", {
		password: String(form.password || ""),
		file: c.req.query("file"),
		cursor: c.req.query("cursor"),
	});
}
async function serveShare(
	c: AppContext,
	shareId: string,
	query: { password?: string; file?: string; cursor?: string },
) {
	if (!/^[a-f0-9]{10}$|^[a-f0-9]{32}$/.test(shareId)) return c.notFound();
	c.header("Cache-Control", "private, no-store");
	c.header("Referrer-Policy", "no-referrer");
	c.header(
		"Content-Security-Policy",
		"default-src 'none'; form-action 'self'; frame-ancestors 'none'",
	);
	let version = "";

	// Search all buckets for the share metadata
	let shareMetadata: ShareMetadata | null = null;
	let bucket: R2Bucket | null = null;

	for (const key in c.env) {
		if (key === "ASSETS") continue;

		const currentBucket = c.env[key] as R2Bucket;
		if (!currentBucket?.get || !currentBucket?.head || !currentBucket?.list) {
			continue;
		}

		const shareObject = await currentBucket.get(
			`.r2-explorer/sharable-links/${shareId}.json`,
		);

		if (shareObject) {
			shareMetadata = JSON.parse(await shareObject.text()) as ShareMetadata;
			bucket = currentBucket;
			version = shareObject.etag;
			break;
		}
	}

	if (!shareMetadata || !bucket) {
		throw new HTTPException(404, {
			message: "Share link not found",
		});
	}

	// Check expiration
	if (shareMetadata.expiresAt && Date.now() > shareMetadata.expiresAt) {
		throw new HTTPException(410, {
			message: "Share link expired",
		});
	}

	// Check download limit
	if (
		shareMetadata.maxDownloads &&
		shareMetadata.currentDownloads >= shareMetadata.maxDownloads
	) {
		throw new HTTPException(403, {
			message: "Download limit reached",
		});
	}

	// Validate password if required
	if (shareMetadata.passwordHash) {
		if (!query.password) {
			return c.html(
				html`<!doctype html><meta charset="utf-8"><title>Protected share</title><form method="post"><label>Password <input type="password" name="password" required></label><button>Open</button></form>`,
				401,
			);
		}

		const encoder = new TextEncoder();
		const passwordData = encoder.encode(query.password);
		const hashBuffer = await crypto.subtle.digest("SHA-256", passwordData);
		const providedHash = Array.from(new Uint8Array(hashBuffer))
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("");

		if (providedHash !== shareMetadata.passwordHash) {
			throw new HTTPException(401, {
				message: "Incorrect password",
			});
		}
	}

	// Get the actual file before incrementing counter
	const root = shareMetadata.key;
	if (!root || root.startsWith(".r2-explorer/")) return c.notFound();
	let target = root;
	if (root.endsWith("/")) {
		if (!query.file) {
			const page = await bucket.list({
				prefix: root,
				limit: 100,
				cursor: query.cursor,
			});
			const link = (href: string, label: string) =>
				html`<li><a href="${href}">${label}</a></li>`;
			return c.html(
				html`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shared folder</title><h1>${root}</h1><ul>${page.objects.filter((o) => !o.key.endsWith("/")).map((o) => link(`?file=${encodeURIComponent(o.key.slice(root.length))}`, o.key.slice(root.length)))}${page.truncated ? link(`?cursor=${encodeURIComponent(page.cursor)}`, "Next page") : ""}</ul>`,
			);
		}
		target = root + query.file;
		if (
			target.endsWith("/") ||
			query.file.split("/").some((part) => part === ".." || part === ".")
		)
			return c.notFound();
	}
	const file = await bucket.get(target);

	if (!file) {
		throw new HTTPException(404, {
			message: "Shared file not found",
		});
	}

	// Increment download counter only after confirming file exists
	shareMetadata.currentDownloads++;
	const saved = await bucket.put(
		`.r2-explorer/sharable-links/${shareId}.json`,
		JSON.stringify(shareMetadata),
		{
			onlyIf: { etagMatches: version },
			httpMetadata: { contentType: "application/json" },
			customMetadata: {
				targetBucket: shareMetadata.bucket,
				targetKey: shareMetadata.key,
			},
		},
	);

	if (!saved) {
		await file.body.cancel();
		return c.text("Share changed; retry", 409);
	}
	// Return the file with proper headers
	const headers = new Headers();
	file.writeHttpMetadata(headers);
	headers.set("etag", file.httpEtag);
	headers.set("Cache-Control", "private, no-store");
	headers.set("X-Content-Type-Options", "nosniff");

	// Add content disposition for download
	const fileName = target.split("/").pop() || "download";
	headers.set(
		"Content-Disposition",
		`attachment; filename="${encodeURIComponent(fileName)}"`,
	);

	return new Response(file.body, {
		headers,
	});
}
