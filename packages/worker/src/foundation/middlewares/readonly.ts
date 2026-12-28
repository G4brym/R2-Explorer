import type { Next } from "hono";
import type { AppContext } from "../../types";

export async function readOnlyMiddleware(c: AppContext, next: Next) {
	const config = c.get("config");

	// Tokens aren't files, and it must always be possible to revoke one
	const tokens = /^\/api\/v2\/tokens(\/|$)/.test(c.req.path);
	if (
		config.readonly === true &&
		!tokens &&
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
