import { OpenAPIRoute } from "chanfana";
import { retentionDays } from "../../foundation/config";
import { admin, grants } from "../../foundation/permissions";
import { settings } from "../../foundation/settings";
import type { AppContext } from "../../types";
import { notesFolder } from "../notes/index";
import { isBucket } from "../shares";

export class GetInfo extends OpenAPIRoute {
	schema = {
		operationId: "get-server-info",
		tags: ["Server"],
		summary: "Get server info",
	};

	async handle(c: AppContext) {
		const config = c.get("config");
		const { permissions } = config;
		const buckets = [];

		for (const [key, value] of Object.entries(c.env)) {
			if (!isBucket(value)) continue;
			const rules = grants(c, key);
			if (!rules.length) continue;
			buckets.push({
				...(permissions
					? {
							admin: admin(c, key),
							writePrefixes: rules
								.filter((g) => g.role === "admin" || g.role === "editor")
								.map((g) => g.prefix ?? ""),
						}
					: {}),
				name: key,
				publicUrl: admin(c, key)
					? config.buckets?.[key]?.publicUrl || null
					: null,
			});
		}

		if (permissions && !buckets.length)
			return c.text("No accessible buckets", 403);
		return {
			...(permissions && config.auth?.users && !c.get("authentication_username")
				? { canSignIn: true }
				: {}),
			version: settings.version,
			// Only what the dashboard needs, never the credentials
			config: {
				readonly:
					config.readonly ||
					(!!permissions && !buckets.some((b) => b.writePrefixes?.length)),
				public: config.public === true,
				recycleBin: !!config.recycleBin,
				recycleBinDays: retentionDays(config),
				showHiddenFiles: !!config.showHiddenFiles,
				searchIndex: !!config.searchIndex,
				apps: {
					notes:
						config.apps?.notes === false
							? false
							: { folder: notesFolder(config) },
					photos: config.apps?.photos !== false,
				},
			},
			auth: c.get("authentication_type")
				? {
						type: c.get("authentication_type"),
						username: c.get("authentication_username"),
					}
				: undefined,
			buckets,
		};
	}
}
