import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { migrate } from "../../foundation/database";
import { admin, grants } from "../../foundation/permissions";
import type { AppContext, AppEnv, AppVariables, TokenScope } from "../../types";
import { isBucket } from "../shares";
import { jsonBody } from "./body";

type Token = TokenScope & {
	id: string;
	name: string;
	user: string;
	created_at: number;
	expires_at: number | null;
	used_at: number | null;
};

const hour = 60 * 60 * 1000;
const day = 24 * hour;

/** Always a folder: "team" would also match "team-secret/". */
const folder = (path: string) => {
	const clean = path.trim().replace(/^\/+|\/+$/g, "");
	return clean && `${clean}/`;
};

/** The token is 256 random bits, so a plain hash is enough to store it. */
async function hash(token: string) {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return toHex(new Uint8Array(digest));
}
const toHex = (data: Uint8Array) =>
	Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");

/** Signs in with `Authorization: Bearer r2e_…`. */
export const tokenAuth: MiddlewareHandler<{
	Bindings: AppEnv;
	Variables: AppVariables;
}> = async (c, next) => {
	const { auth } = c.get("config");
	const sent = /^Bearer\s+(\S+)$/i.exec(
		c.req.header("Authorization") ?? "",
	)?.[1];
	if (!auth || !sent) return next();
	const invalid = () =>
		new HTTPException(401, { message: "Invalid or expired access token" });
	if (!/^r2e_[a-f0-9]{64}$/.test(sent)) throw invalid();
	const db = c.env.DB;
	await migrate(db);
	const now = Date.now();
	const token = await db
		.prepare(
			"SELECT * FROM tokens WHERE hash=? AND (expires_at IS NULL OR expires_at>?)",
		)
		.bind(await hash(sent), now)
		.first<Token>();
	if (!token) throw invalid();
	// Removing a user from the configuration also stops their tokens
	if (
		auth.users &&
		![auth.users].flat().some((user) => user.username === token.user)
	)
		throw invalid();
	c.set("authentication_type", "token");
	c.set("authentication_username", token.user);
	c.set("token", {
		role: token.role,
		bucket: token.bucket,
		prefix: token.prefix,
	});
	if (now - (token.used_at ?? 0) > hour)
		c.executionCtx.waitUntil(
			db
				.prepare("UPDATE tokens SET used_at=? WHERE id=?")
				.bind(now, token.id)
				.run()
				.catch(() => {}),
		);
	await next();
};

const input = z.object({
	name: z.string().trim().min(1).max(100),
	role: z.enum(["reader", "editor", "admin"]).default("reader"),
	bucket: z.string().default(""),
	prefix: z.string().max(1024).default(""),
	expiresIn: z.number().int().positive().max(3650).optional(),
});

function owner(c: AppContext) {
	const user = c.get("authentication_username");
	if (!c.get("config").auth || !user)
		throw new HTTPException(403, {
			message: "Sign in to manage access tokens",
		});
	if (c.get("token"))
		throw new HTTPException(403, {
			message: "An access token can't manage other tokens",
		});
	return user;
}

/** Administrators of every bucket also see the tokens of other people. */
const manager = (c: AppContext) =>
	Object.entries(c.env).every(
		([name, value]) => !isBucket(value) || admin(c, name),
	);

const describe = (token: Token) => ({
	id: token.id,
	name: token.name,
	user: token.user,
	role: token.role,
	bucket: token.bucket || null,
	prefix: token.prefix,
	createdAt: new Date(token.created_at).toISOString(),
	expiresAt: token.expires_at && new Date(token.expires_at).toISOString(),
	lastUsedAt: token.used_at && new Date(token.used_at).toISOString(),
});

export async function listTokens(c: AppContext) {
	const user = owner(c);
	const { results } = await c.env.DB.prepare(
		"SELECT * FROM tokens WHERE user=? OR ? ORDER BY created_at DESC LIMIT 500",
	)
		.bind(user, manager(c) ? 1 : 0)
		.all<Token>();
	return c.json({ tokens: results.map(describe) });
}

export async function createToken(c: AppContext) {
	const user = owner(c);
	const data = await jsonBody(c, input);
	const possible = Object.entries(c.env).some(
		([name, value]) =>
			isBucket(value) &&
			(!data.bucket || data.bucket === name) &&
			grants(c, name).length,
	);
	if (!possible)
		throw new HTTPException(403, {
			message: "You don't have access to this bucket",
		});
	const secret = `r2e_${toHex(crypto.getRandomValues(new Uint8Array(32)))}`;
	const now = Date.now();
	const token: Token = {
		id: crypto.randomUUID(),
		name: data.name,
		user,
		role: data.role,
		bucket: data.bucket,
		prefix: folder(data.prefix),
		created_at: now,
		expires_at: data.expiresIn ? now + data.expiresIn * day : null,
		used_at: null,
	};
	await c.env.DB.prepare(
		"INSERT INTO tokens(id,hash,name,user,role,bucket,prefix,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)",
	)
		.bind(
			token.id,
			await hash(secret),
			token.name,
			token.user,
			token.role,
			token.bucket,
			token.prefix,
			token.created_at,
			token.expires_at,
		)
		.run();
	// The only time it's shown
	return c.json({ ...describe(token), token: secret }, 201);
}

export async function deleteToken(c: AppContext) {
	const user = owner(c);
	const { meta } = await c.env.DB.prepare(
		"DELETE FROM tokens WHERE id=? AND (user=? OR ?)",
	)
		.bind(c.req.param("id") ?? "", user, manager(c) ? 1 : 0)
		.run();
	if (!meta.changes)
		throw new HTTPException(404, { message: "Access token not found" });
	return c.body(null, 204);
}
