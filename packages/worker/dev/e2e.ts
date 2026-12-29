import { R2Explorer } from "../src";

export default {
	async fetch(request, env, context) {
		return R2Explorer({
			readonly: false,
			...(request.headers.get("x-test-login") === "on"
				? { auth: { users: { username: "member", password: "test-only" } } }
				: ["x-test-roles", "x-test-setup"].some((h) => request.headers.has(h))
					? {}
					: { public: true }),
			...(request.headers.get("x-test-roles") === "on"
				? {
						auth: { users: { username: "writer", password: "test-only" } },
						permissions: [
							{
								bucket: "MY_BUCKET",
								role: "reader" as const,
								public: true,
								prefix: "shared/",
							},
							{
								bucket: "MY_BUCKET",
								role: "editor" as const,
								user: "writer",
								prefix: "shared/",
							},
						],
					}
				: {}),
			buckets: { MY_BUCKET: { publicUrl: "cdn.example.com/assets/" } },
			recycleBin: request.headers.get("x-test-bin") === "on",
			cors: true,
			showHiddenFiles: true,
		}).fetch(request, env, context);
	},
};
