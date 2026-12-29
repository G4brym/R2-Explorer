import type { AxiosError } from "axios";
import type { feedback } from "src/lib/feedback";
import type { Router } from "vue-router";
type Bucket = {
	name: string;
	publicUrl?: string;
	admin?: boolean;
	writePrefixes?: string[];
};
type Settings = {
	readonly?: boolean;
	public?: boolean;
	recycleBin?: boolean;
	recycleBinDays?: number;
	apps?: { notes?: false | { folder: string }; photos?: boolean };
	showHiddenFiles?: boolean;
};
type Identity = { username?: string; type?: string };
type ConfigResponse = {
	buckets: Bucket[];
	version: string;
	canSignIn?: boolean;
	config: Settings;
	auth?: Identity;
};
import { api } from "boot/axios";
import { setUploadUser } from "components/utils/uploadManager";
import { defineStore } from "pinia";

export const useMainStore = defineStore("main", {
	state: () => ({
		// Config
		apiReadonly: true,
		canSignIn: false,
		auth: {} as Identity | undefined,
		config: {} as Settings,
		version: "",
		setupProblem: "",
		showHiddenFiles: false,

		// Frontend data
		buckets: [] as Bucket[],
	}),
	getters: {
		isAdmin: (state) => (bucket: string) =>
			state.buckets.find((b) => b.name === bucket)?.admin !== false,
		canWrite:
			(state) =>
			(bucket: string, key = "") => {
				if (state.apiReadonly) return false;
				const rules = state.buckets.find((b) => b.name === bucket);
				if (!rules?.writePrefixes) return true;
				if (!rules.admin && key.startsWith(".r2-explorer/")) return false;
				return rules.writePrefixes.some((prefix) => key.startsWith(prefix));
			},
		serverUrl() {
			if (import.meta.env.DEV) {
				return import.meta.env.VUE_APP_SERVER_URL || "http://localhost:8787";
			}
			return window.location.origin;
		},
	},
	actions: {
		async loadServerConfigs(
			router: Router,
			q: typeof feedback,
			handleError = false,
		) {
			// This is the initial requests to server, that also checks if user needs auth

			try {
				const response = await api.get<ConfigResponse>("/server/config", {
					validateStatus: (status) => status >= 200 && status < 300,
				});

				this.apiReadonly = response.data.config.readonly !== false;
				this.canSignIn = response.data.canSignIn === true;
				this.config = response.data.config;
				this.auth = response.data.auth;
				setUploadUser(this.auth?.username);
				this.version = response.data.version;
				this.showHiddenFiles = !!response.data.config.showHiddenFiles;
				this.buckets = response.data.buckets;

				const url = new URL(window.location.href);
				const next = url.searchParams.get("next");
				if (
					next &&
					/^\/(?![\\/])/.test(next) &&
					next !== "/" &&
					!next.startsWith("/auth/")
				) {
					await router.replace(next);
				} else if (
					this.buckets.length &&
					(url.pathname === "/" || url.pathname === "/auth/login")
				) {
					await router.push({
						name: "files-home",
						params: { bucket: this.buckets[0].name },
					});
				}

				return true;
			} catch (cause) {
				const error = cause as AxiosError<string>;
				const setup = error.response?.data as unknown as
					| { code?: string; message?: string }
					| undefined;
				if (setup?.code === "setup_required") {
					this.setupProblem = setup.message ?? "Unknown problem";
					return false;
				}
				if (error.response?.status === 302) {
					// Handle cloudflare access login page
					const nextUrl = error.response.headers.Location;
					if (nextUrl) {
						window.location.replace(nextUrl);
					}
				}

				if (handleError) {
					const respText = error.response?.data ?? "Server unavailable";
					// A saved user that no longer has access can sign in as someone else
					const denied =
						error.response?.status === 403 &&
						!!api.defaults.headers.common.Authorization;
					if (denied) q.notify({ type: "negative", message: respText });
					if (
						denied ||
						respText === "Authentication error: Basic Auth required"
					) {
						// The router doesn't know the page yet when the app is starting
						const { pathname = "/", search = "", hash = "" } = window.location;
						await router.push({
							name: "login",
							query: { next: pathname + search + hash },
						});
						return;
					}

					q.notify({
						type: "negative",
						message: respText,
						timeout: 10000, // we will timeout it in 10s
					});
				} else {
					throw error;
				}
			}

			return false;
		},
	},
});
