import { api } from "boot/axios";
import { setUploadUser } from "components/utils/uploadManager";
import { defineStore } from "pinia";
import { encode, messageOf, statusOf } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import type { Router } from "vue-router";

const SESSION_KEY = "r2_explorer_session_token";
function clearSession() {
	delete api.defaults.headers.common.Authorization;
	sessionStorage.removeItem(SESSION_KEY);
	localStorage.removeItem(SESSION_KEY);
}
export const useAuthStore = defineStore("auth", {
	actions: {
		async LogIn(
			router: Router,
			form: { username: string; password: string; remind: boolean },
		) {
			const token = encode(`${form.username}:${form.password}`);
			clearSession();
			api.defaults.headers.common.Authorization = `Basic ${token}`;
			try {
				await useMainStore().loadServerConfigs(router, feedback);
			} catch (error) {
				clearSession();
				throw new Error(
					statusOf(error) === 401
						? "Invalid username or password"
						: `Unable to sign in: ${statusOf(error) ? messageOf(error) : "the server isn't available"}`,
				);
			}
			const target = form.remind ? localStorage : sessionStorage;
			target.setItem(SESSION_KEY, token);
		},
		async CheckLoginInStorage(router: Router, q: typeof feedback) {
			const token =
				sessionStorage.getItem(SESSION_KEY) ||
				localStorage.getItem(SESSION_KEY);
			if (!token) return false;
			api.defaults.headers.common.Authorization = `Basic ${token}`;
			const authed = await useMainStore().loadServerConfigs(router, q, true);
			// `undefined` means rejected credentials. Keep the session when the server
			// is just unavailable
			if (authed === undefined) clearSession();
			return !!authed;
		},
		async LogOut(router: Router) {
			setUploadUser(null);
			clearSession();
			useMainStore().$reset();
			await router.replace({ name: "login" });
		},
	},
});
