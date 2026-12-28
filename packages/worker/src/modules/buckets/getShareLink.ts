import { OpenAPIRoute } from "chanfana";
import { html } from "hono/html";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
	checkPassword,
	hashPassword,
	isLegacyHash,
} from "../../foundation/passwords";
import type { AppContext } from "../../types";
import { type Share, isBucket, openShare } from "../shares";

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
function assertAvailable(share: Share) {
	if (share.expires_at && Date.now() > share.expires_at) {
		throw new HTTPException(410, {
			message: "Share link expired",
		});
	}
	if (share.max_downloads && share.downloads >= share.max_downloads) {
		throw new HTTPException(403, {
			message: "Download limit reached",
		});
	}
}

const attemptWindow = 15 * 60 * 1000;
const maxAttempts = 10;
// From everyone together, so many addresses don't help much
const maxTotalAttempts = 300;

/** An IPv6 connection has a whole /64 of addresses to choose from. */
export function visitor(ip: string) {
	if (!ip.includes(":")) return ip;
	const [start, end] = ip.split("::");
	const head = start ? start.split(":") : [];
	const tail = end ? end.split(":") : [];
	const zeros =
		end === undefined ? 0 : Math.max(0, 8 - head.length - tail.length);
	return [...head, ...Array(zeros).fill("0"), ...tail]
		.slice(0, 4)
		.map((part) => part.toLowerCase().replace(/^0+(?=.)/, ""))
		.join(":");
}

/** Counts the attempt before checking it, parallel guesses can't skip the limit. */
async function verifyPassword(c: AppContext, share: Share, password: string) {
	const db = c.env.DB;
	const ip = visitor(c.req.header("cf-connecting-ip") ?? "");
	const now = Date.now();
	const count = db.prepare(
		"INSERT INTO share_attempts VALUES(?1,?2,1,?3) ON CONFLICT(share,ip) DO UPDATE SET count=CASE WHEN reset_at<?4 THEN 1 ELSE count+1 END,reset_at=CASE WHEN reset_at<?4 THEN ?3 ELSE reset_at END RETURNING count,reset_at",
	);
	const attempt = (who: string) =>
		count
			.bind(share.id, who, now + attemptWindow, now)
			.first<{ count: number; reset_at: number }>();
	const mine = await attempt(ip);
	let blocked = mine && mine.count > maxAttempts ? mine : null;
	// One blocked visitor can't use the attempts of everyone else
	if (!blocked) {
		const total = await attempt("*");
		if (total && total.count > maxTotalAttempts) blocked = total;
	}
	if (blocked) {
		c.header("Retry-After", String(Math.ceil((blocked.reset_at - now) / 1000)));
		return c.text("Too many attempts, try again later", 429);
	}
	const stored = share.password_hash ?? "";
	if (!(await checkPassword(password, stored)))
		throw new HTTPException(401, { message: "Incorrect password" });
	const statements = [
		db
			.prepare("DELETE FROM share_attempts WHERE share=? AND ip=?")
			.bind(share.id, ip),
		db
			.prepare(
				"UPDATE share_attempts SET count=count-1 WHERE share=? AND ip='*'",
			)
			.bind(share.id),
	];
	if (isLegacyHash(stored)) {
		share.password_hash = await hashPassword(password);
		statements.push(
			db
				.prepare(
					"UPDATE shares SET password_hash=? WHERE id=? AND password_hash=?",
				)
				.bind(share.password_hash, share.id, stored),
		);
	}
	await db.batch(statements);
	return null;
}

async function serveShare(
	c: AppContext,
	shareId: string,
	query: { password?: string; file?: string; cursor?: string },
) {
	c.header("Cache-Control", "private, no-store");
	c.header("Referrer-Policy", "no-referrer");
	c.header(
		"Content-Security-Policy",
		"default-src 'none'; form-action 'self'; frame-ancestors 'none'",
	);
	const share = await openShare(c, shareId);
	const bucket = share && c.env[share.bucket];
	if (!share || !isBucket(bucket)) {
		throw new HTTPException(404, {
			message: "Share link not found",
		});
	}
	assertAvailable(share);

	if (share.password_hash) {
		if (!query.password) {
			return c.html(
				html`<!doctype html><meta charset="utf-8"><title>Protected share</title><form method="post"><label>Password <input type="password" name="password" required></label><button>Open</button></form>`,
				401,
			);
		}
		const rejected = await verifyPassword(c, share, query.password);
		if (rejected) return rejected;
	}

	// Get the actual file before incrementing counter
	const root = share.key;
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
	if (!isHead) {
		// One statement, so the limit is exact when downloads overlap
		const { meta } = await c.env.DB.prepare(
			"UPDATE shares SET downloads=downloads+1 WHERE id=? AND (max_downloads=0 OR downloads<max_downloads)",
		)
			.bind(shareId)
			.run();
		if (!meta.changes)
			throw new HTTPException(403, { message: "Download limit reached" });
	}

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
