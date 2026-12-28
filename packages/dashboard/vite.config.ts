import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
export const alias = Object.fromEntries(
	["src", "boot", "components", "pages", "layouts", "stores", "@"].map(
		(key) => [
			key,
			fileURLToPath(
				new URL(
					`./src/${["src", "@"].includes(key) ? "" : key}`,
					import.meta.url,
				),
			),
		],
	),
);
export default defineConfig({
	plugins: [vue(), tailwindcss()],
	resolve: { alias },
	envPrefix: ["VITE_", "VUE_APP_"],
	build: { outDir: "dist/spa", target: "es2022" },
	server: { host: "127.0.0.1" },
});
