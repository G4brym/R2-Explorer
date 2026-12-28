import type { CloudflareAccessVariables } from "@hono/cloudflare-access";
import type { Context } from "hono";

export type User = {
	username: string;
	password: string;
};

export type BucketConfig = {
	publicUrl?: string;
};

export type Grant = {
	bucket: string;
	prefix?: string;
	role: "reader" | "editor" | "admin";
	user?: string;
	public?: boolean;
};

/** What an access token can do, an empty bucket means all of them. */
export type TokenScope = {
	role: Grant["role"];
	bucket: string;
	prefix: string;
};

export type AuthConfig =
	| { users: User | User[]; access?: undefined }
	| { access: { team: string; audience: string }; users?: undefined };

export type R2ExplorerConfig = {
	/** Who can sign in. Required unless `public` is true. */
	auth?: AuthConfig;
	/** Let anyone with the URL use this instance, without signing in. */
	public?: boolean;
	permissions?: Grant[];
	/** Default: true */
	readonly?: boolean;
	/** Default: true, deleted files are kept for 30 days */
	recycleBin?: boolean | { retentionDays: number };
	searchIndex?: boolean;
	cors?: boolean;
	showHiddenFiles?: boolean;
	buckets?: Record<string, BucketConfig>;
	apps?: {
		notes?: false | { folder?: string };
		photos?: false | { folders?: string[] };
	};
};

/** A function receives the Worker bindings, to read secrets from them. */
export type ConfigInput = R2ExplorerConfig | ((env: any) => R2ExplorerConfig);

export type AppEnv = {
	ASSETS: Fetcher;
	DB: D1Database;
	[key: string]: R2Bucket;
};
export type AppVariables = {
	config: R2ExplorerConfig;
	authentication_type?: string;
	authentication_username?: string;
	token?: TokenScope;
} & CloudflareAccessVariables;
export type AppContext = Context<{ Bindings: AppEnv; Variables: AppVariables }>;
