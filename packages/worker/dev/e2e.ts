import { R2Explorer } from "../src";

export default {
	async fetch(request, env, context) {
		return R2Explorer({
			readonly: false,
			buckets: { MY_BUCKET: { publicUrl: "cdn.example.com/assets/" } },
			recycleBin: request.headers.get("x-test-bin") === "on",
			cors: true,
			showHiddenFiles: true,
		}).fetch(request, env, context);
	},
};
