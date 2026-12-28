import { R2Explorer } from "r2-explorer";

// Read all available configurations here: https://r2explorer.com/getting-started/configuration/
export default R2Explorer((env) => ({
	readonly: true,
	// Create the password with: npx wrangler secret put PASSWORD
	auth: { users: { username: "admin", password: env.PASSWORD } },
}));
