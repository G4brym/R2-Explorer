import { R2Explorer } from "../src";

export default R2Explorer((env) => ({
	readonly: false,
	cors: true,
	showHiddenFiles: true,
	auth: {
		users: { username: env.BASIC_USERNAME, password: env.BASIC_PASSWORD },
	},
}));
