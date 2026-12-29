import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import type { AppContext } from "../../types";

/**
 * Requires the JSON content type: browsers ask for permission before sending it
 * from another website.
 */
export async function jsonBody<T extends z.ZodType>(
	c: AppContext,
	schema: T,
): Promise<z.infer<T>> {
	if (!/^application\/json\b/i.test(c.req.header("content-type") ?? ""))
		throw new HTTPException(415, {
			message: "Send the body as application/json",
		});
	const result = schema.safeParse(await c.req.json().catch(() => undefined));
	if (result.success) return result.data;
	const [issue] = result.error.issues;
	const path = issue.path.join(".");
	throw new HTTPException(400, {
		message: path ? `${path}: ${issue.message}` : issue.message,
	});
}
