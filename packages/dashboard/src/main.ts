import "@fontsource-variable/inter/index.css";
import "./css/app.css";
import mitt from "mitt";
import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import Action from "./components/ui/Action.vue";
import Field from "./components/ui/Field.vue";
import Icon from "./components/ui/Icon.vue";
import Modal from "./components/ui/Modal.vue";
import { feedback } from "./lib/feedback";
import routes from "./router/routes";
import { useAuthStore } from "./stores/auth-store";
import { useMainStore } from "./stores/main-store";
const app = createApp(App);
const router = createRouter({ history: createWebHistory(), routes });
app.use(createPinia());
app.use(router);
app.config.globalProperties.$bus = mitt();
app.provide("bus", app.config.globalProperties.$bus);
app
	.component("UiAction", Action)
	.component("UiField", Field)
	.component("UiIcon", Icon)
	.component("UiModal", Modal);
app.config.errorHandler = (error) => {
	feedback.notify({
		message: error instanceof Error ? error.message : "Operation failed",
		type: "negative",
	});
	console.error(error instanceof Error ? error.message : "Operation failed");
};
async function start() {
	await router.isReady();
	if (!(await useAuthStore().CheckLoginInStorage(router, feedback)))
		await useMainStore().loadServerConfigs(router, feedback, true);
	app.mount("#app");
}
start();
