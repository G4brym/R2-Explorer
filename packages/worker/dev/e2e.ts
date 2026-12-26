import { R2Explorer } from "../src";

export default {
	async fetch(request, env, context) {
		return R2Explorer({
			readonly: false,
			recycleBin: request.headers.get("x-test-bin") === "on",
			cors: true,
			showHiddenFiles: true,
		}).fetch(request, env, context);
	},
};
