import { OpenAPIRoute } from "chanfana";
import { admin, grants } from "../../foundation/permissions";
import { settings } from "../../foundation/settings";
import type { AppContext } from "../../types";

export class GetInfo extends OpenAPIRoute {
	schema = {
		operationId: "get-server-info",
		tags: ["Server"],
		summary: "Get server info",
	};

	async handle(c: AppContext) {
		const {
			basicAuth,
			permissions,
			cfAccessAudience,
			buckets: bucketsConfig,
			...config
		} = c.get("config");

		const buckets = [];

		for (const [key, value] of Object.entries(c.env)) {
			if (value.constructor.name === "R2Bucket") {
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
					publicUrl: !admin(c, key)
						? null
						: bucketsConfig?.[key]?.publicUrl || null,
				});
			}
		}

		if (permissions) {
			if (!buckets.length) return c.text("No accessible buckets", 403);
			if (!buckets.some((b) => b.writePrefixes?.length)) config.readonly = true;
			if (!config.emailRouting || !admin(c, config.emailRouting.targetBucket))
				config.emailRouting = false;
		}
		return {
			...(permissions && basicAuth && !c.get("authentication_username")
				? { canSignIn: true }
				: {}),
			version: settings.version,
			config: config,
			auth: c.get("authentication_type")
				? {
						type: c.get("authentication_type"),
						username: c.get("authentication_username"),
					}
				: undefined,
			buckets: buckets,
		};
	}
}
