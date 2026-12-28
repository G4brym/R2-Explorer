import { R2Explorer } from "../src";

export default {
	async fetch(request, env, context) {
		return R2Explorer({
			readonly: false,
			...(request.headers.get("x-test-login") === "on"
				? { basicAuth: { username: "member", password: "test-only" } }
				: {}),
			...(request.headers.get("x-test-roles") === "on"
				? {
						basicAuth: { username: "writer", password: "test-only" },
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
