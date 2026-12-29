import type { R2ExplorerConfig } from "../types";

const docs = "https://r2explorer.com/guides/migrating-to-2.0";

const renamed: Record<string, string> = {
	basicAuth:
		"`basicAuth` was replaced by `auth: { users: [{ username, password }] }`.",
	cfAccessTeamName:
		"`cfAccessTeamName` was replaced by `auth: { access: { team, audience } }`.",
	cfAccessAudience:
		"`cfAccessAudience` was replaced by `auth: { access: { team, audience } }`.",
};

/** What must change before this instance can run, or null when it's ready. */
export function configProblem(
	config: R2ExplorerConfig,
	env: { DB?: unknown },
): string | null {
	for (const [name, message] of Object.entries(renamed))
		if (name in config) return `${message} See ${docs}`;

	const { auth } = config;
	if (!auth && config.public !== true)
		return `Access is blocked because no authentication is configured. Set \`auth\`, or \`public: true\` to let anyone with the URL in. See ${docs}`;
	if (auth && config.public)
		return "Use either `auth` or `public: true`. To let visitors see some files, add a `permissions` entry with `public: true`.";
	if (auth) {
		if (auth.users && auth.access)
			return "Use either `auth.users` or `auth.access`, not both.";
		if (auth.access) {
			if (!auth.access.team || !auth.access.audience)
				return "`auth.access` needs both `team` and `audience` (the AUD tag of the Access application).";
		} else {
			const users = [auth.users ?? []].flat();
			if (!users.length) return "`auth.users` needs at least one user.";
			// Usually a missing secret
			if (
				users.some(
					(u) =>
						!u ||
						typeof u.username !== "string" ||
						typeof u.password !== "string" ||
						!u.username ||
						!u.password,
				)
			)
				return "Every entry in `auth.users` needs a username and a password. Check that the secrets exist.";
		}
	}
	const { recycleBin } = config;
	if (typeof recycleBin === "object" && !(recycleBin.retentionDays >= 1))
		return "`recycleBin.retentionDays` must be 1 or more.";
	const db = env.DB as D1Database | undefined;
	if (typeof db?.prepare !== "function")
		return `A D1 database bound as \`DB\` is required. See ${docs}`;
	return null;
}

export function retentionDays(config: R2ExplorerConfig) {
	const { recycleBin } = config;
	return typeof recycleBin === "object" ? recycleBin.retentionDays : 30;
}
