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
function assertAvailable(share: ShareMetadata) {
	if (share.expiresAt && Date.now() > share.expiresAt) {
		throw new HTTPException(410, {
			message: "Share link expired",
		});
	}
	if (share.maxDownloads && share.currentDownloads >= share.maxDownloads) {
		throw new HTTPException(403, {
			message: "Download limit reached",
		});
	}
}

/**
 * Conditional writes keep the counter exact when downloads overlap. R2 also
 * rate limits writes to a single key, so both cases are retried.
 * Returns a response when the download can't continue.
 */
async function countDownload(
	c: AppContext,
	bucket: R2Bucket,
	shareId: string,
	verified: ShareMetadata,
	version: string,
): Promise<Response | null> {
	const metadataKey = `.r2-explorer/sharable-links/${shareId}.json`;
	let share = verified;
	let etag = version;
	// Without a limit the counter is informative, don't delay the download
	const attempts = verified.maxDownloads ? 10 : 3;
	for (let attempt = 1; ; attempt++) {
		const saved = await bucket
			.put(
				metadataKey,
				JSON.stringify({
					...share,
					currentDownloads: (share.currentDownloads || 0) + 1,
				}),
				{
					onlyIf: { etagMatches: etag },
					httpMetadata: { contentType: "application/json" },
					customMetadata: {
						targetBucket: share.bucket,
						targetKey: share.key,
					},
				},
			)
			.catch(() => null);
		if (saved) return null;

		if (attempt < attempts)
			await new Promise((resolve) =>
				setTimeout(resolve, Math.random() * Math.min(100 * attempt, 1000)),
			);
		const current = await bucket.get(metadataKey);
		if (!current) {
			throw new HTTPException(404, {
				message: "Share link not found",
			});
		}
		share = await current.json<ShareMetadata>();
		etag = current.etag;
		assertAvailable(share);
		if (
			share.passwordHash !== verified.passwordHash ||
			share.key !== verified.key
		)
			return c.text("Share changed; retry", 409);
		if (attempt >= attempts) {
			if (!share.maxDownloads) return null;
			c.header("Retry-After", "2");
			return c.text("Too many simultaneous downloads; retry", 503);
		}
	}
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

	assertAvailable(shareMetadata);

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
	// Only count downloads of files that exist
	const info = await bucket.head(target);
	if (!info) {
		throw new HTTPException(404, {
			message: "Shared file not found",
		});
	}
	const isHead = c.req.method === "HEAD"; // Link previews, not a download
	const rejected = isHead
		? null
		: await countDownload(c, bucket, shareId, shareMetadata, version);
	if (rejected) return rejected;

	const file = isHead ? info : await bucket.get(target);
	if (!file) {
		throw new HTTPException(404, {
			message: "Shared file not found",
		});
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

	return new Response("body" in file ? (file as R2ObjectBody).body : null, {
		headers,
	});
}
