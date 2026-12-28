import type { Next } from "hono";
import type { AppContext } from "../../types";

export async function readOnlyMiddleware(c: AppContext, next: Next) {
	const config = c.get("config");

	// These aren't files, and it must always be possible to revoke a token
	const personal = /^\/api\/(v2\/tokens(\/|$)|buckets\/[^/]+\/marks$)/.test(
		c.req.path,
	);
	if (
		config.readonly === true &&
		!personal &&
		!["GET", "HEAD"].includes(c.req.method)
	) {
		return Response.json(
			{
				success: false,
				errors: [
					{
						code: 10005,
						message:
							"This instance is in ReadOnly Mode, no changes are allowed!",
					},
				],
			},
			{ status: 401 },
		);
	}

	await next();
}
