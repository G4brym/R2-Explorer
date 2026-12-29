<template><form class="card auth-panel space-y-5" @submit.prevent="onSubmit"><div class="brand"><span><Box/></span>R2-Explorer</div><h1>Sign in</h1><div v-if="showError" role="alert">{{showError}}</div><UiField label="Username" v-model="form.username" autocomplete="username" required/><UiField label="Password" type="password" v-model="form.password" autocomplete="current-password" required/><label class="flex gap-2 items-center"><input type="checkbox" v-model="form.remind"/> Remember me</label><UiAction class="w-full" :loading="loading" label="Sign in" type="submit"/></form></template>
<script lang="ts">
import { Box } from "lucide-vue-next";
import { messageOf } from "src/appUtils";
import { useAuthStore } from "stores/auth-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "login-page",
	components: { Box },
	data() {
		return {
			loading: false,
			showError: "",
			form: {
				username: "",
				password: "",
				remind: false,
			},
		};
	},
	methods: {
		async onSubmit() {
			this.loading = true;
			try {
				await useAuthStore().LogIn(this.$router, this.form);
				this.showError = "";
			} catch (error) {
				this.showError = messageOf(error);
			} finally {
				this.loading = false;
			}
		},
	},
});
</script>
