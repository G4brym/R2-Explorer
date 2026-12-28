import { HTTPException } from "hono/http-exception";
import type { AppContext, Grant, TokenScope } from "../types";

// Grants are additive. An absent policy preserves the existing authentication model.
export function grants(c: AppContext, bucket: string): Grant[] {
	const token = c.get("token");
	const own = userGrants(c, bucket);
	return token ? limit(own, bucket, token) : own;
}

const roles = ["reader", "editor", "admin"] as const;

/** A token never has more access than the person that created it has now. */
function limit(own: Grant[], bucket: string, token: TokenScope): Grant[] {
	if (token.bucket && token.bucket !== bucket) return [];
	return own.flatMap((grant) => {
		const mine = grant.prefix ?? "";
		const prefix = mine.startsWith(token.prefix)
			? mine
			: token.prefix.startsWith(mine)
				? token.prefix
				: null;
		if (prefix === null) return [];
		const role =
			roles[Math.min(roles.indexOf(grant.role), roles.indexOf(token.role))];
		return [{ ...grant, prefix, role }];
	});
}

function userGrants(c: AppContext, bucket: string): Grant[] {
	const { permissions } = c.get("config");
	if (!permissions) return [{ bucket, role: "admin" }];
	const user = c.get("authentication_username");
	return permissions.filter(
		(g) =>
			g.bucket === bucket &&
			(g.public === true ? g.role === "reader" : !!user && g.user === user),
	);
}
export function admin(c: AppContext, bucket: string) {
	return grants(c, bucket).some((g) => g.role === "admin" && !g.prefix);
}
export function allowed(
	c: AppContext,
	bucket: string,
	key: string,
	write = false,
) {
	if (key.startsWith(".r2-explorer/")) return admin(c, bucket);
	return grants(c, bucket).some(
		(g) =>
			key.startsWith(g.prefix ?? "") &&
			(g.role === "admin" ||
				g.role === "editor" ||
				(!write && g.role === "reader")),
	);
}
export function requireKey(
	c: AppContext,
	bucket: string,
	key: string,
	write = true,
) {
	if (!allowed(c, bucket, key, write))
		throw new HTTPException(403, { message: "Permission denied" });
}
export function requireAdmin(c: AppContext, bucket: string) {
	if (!admin(c, bucket))
		throw new HTTPException(403, { message: "Bucket administrator required" });
}
export function canBrowse(c: AppContext, bucket: string, prefix: string) {
	return (
		allowed(c, bucket, prefix) ||
		(!prefix.startsWith(".r2-explorer/") &&
			grants(c, bucket).some((g) => g.prefix?.startsWith(prefix)))
	);
}
