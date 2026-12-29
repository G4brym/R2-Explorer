import { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireKey } from "../../foundation/permissions";
import type { AppContext } from "../../types";

/** Single ranges only, anything else is ignored as the HTTP spec allows. */
function parseRange(header: string, size: number) {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (!match[1] && !match[2])) return undefined;
	const [, first, last] = match;
	const start = first ? Number(first) : Math.max(0, size - Number(last));
	const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
	if (first && last && Number(last) < Number(first)) return undefined;
	if (start >= size || (!first && !Number(last))) return "invalid" as const;
	return { offset: start, length: end - start + 1 };
}

/** The second name is for current browsers, the first one for old tools. */
export function disposition(path: string) {
	const name = path.split("/").pop() || "download";
	const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Answers with the content, honoring `Range`, `If-None-Match` and `HEAD`. */
export async function serveObject(
	c: AppContext,
	bucketName: string,
	filePath: string,
) {
	const bucket = c.env[bucketName];
	requireKey(c, bucketName, filePath, false);
	const head = c.req.method === "HEAD";
	const requested = head ? undefined : c.req.header("range");
	let range: { offset: number; length: number } | undefined;
	if (requested) {
		const info = await bucket.head(filePath);
		const parsed = info && parseRange(requested, info.size);
		if (parsed === "invalid")
			return new Response(null, {
				status: 416,
				headers: { "Content-Range": `bytes */${info?.size}` },
			});
		// The file changed since the client got the first part, send it all
		const known = c.req.header("if-range");
		if (parsed && (!known || known === info?.httpEtag)) range = parsed;
	}
	const known = requested ? undefined : c.req.header("if-none-match");
	let object: R2Object | R2ObjectBody | null = head
		? await bucket.head(filePath)
		: await bucket.get(filePath, {
				range,
				onlyIf: known ? new Headers({ "If-None-Match": known }) : undefined,
			});
	if (range && object && object.size < range.offset + range.length) {
		// Replaced by a smaller one in the meantime
		range = undefined;
		object = await bucket.get(filePath);
	}

	if (object === null) {
		return Response.json({ msg: "Object Not Found" }, { status: 404 });
	}

	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set("etag", object.httpEtag);
	headers.set("accept-ranges", "bytes");
	headers.set("content-length", String(range?.length ?? object.size));
	if (range)
		headers.set(
			"content-range",
			`bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`,
		);

	headers.set("Content-Disposition", disposition(filePath));

	if (head) return new Response(null, { headers });
	if (!("body" in object)) {
		headers.delete("content-length");
		return new Response(null, { status: 304, headers });
	}
	return new Response(object.body, {
		status: range ? 206 : 200,
		headers,
	});
}

export class GetObject extends OpenAPIRoute {
	schema = {
		operationId: "get-bucket-object",
		tags: ["Buckets"],
		summary: "Get Object",
		request: {
			params: z.object({
				bucket: z.string(),
				key: z.string().describe("base64 encoded file key"),
			}),
		},
		responses: {
			"200": {
				description: "File binary",
				schema: z.string().openapi({ format: "binary" }),
			},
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

		let filePath;
		try {
			filePath = decodeURIComponent(escape(atob(data.params.key)));
		} catch {
			try {
				filePath = decodeURIComponent(
					escape(atob(decodeURIComponent(data.params.key))),
				);
			} catch {
				throw new HTTPException(400, { message: "Invalid file key" });
			}
		}

		return serveObject(c, bucketName, filePath);
	}
}
