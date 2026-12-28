<script setup lang="ts">
import { api } from "boot/axios";
import Modal from "components/ui/Modal.vue";
import { Button } from "components/ui/button";
import { Copy, KeyRound } from "lucide-vue-next";
import { timeSince } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { reactive, ref, watch } from "vue";

type Token = {
	id: string;
	name: string;
	user: string;
	role: string;
	bucket: string | null;
	prefix: string;
	expiresAt: string | null;
	lastUsedAt: string | null;
};

const open = defineModel<boolean>();
const main = useMainStore();
const tokens = ref<Token[]>([]);
const loading = ref(true);
const failed = ref(false);
const busy = ref(false);
const created = ref("");
const empty = () => ({
	name: "",
	role: "reader",
	bucket: "",
	prefix: "",
	expiresIn: "90",
});
const form = reactive(empty());
const roles: Record<string, string> = {
	reader: "Read",
	editor: "Read and write",
	admin: "Full access",
};

function problem(error: unknown, message: string) {
	const detail = (
		error as { response?: { data?: { error?: { message?: string } } } }
	).response?.data?.error?.message;
	feedback.notify({ type: "negative", message: detail ?? message });
}
async function load() {
	try {
		const { data } = await api.get<{ tokens: Token[] }>("/v2/tokens");
		tokens.value = data.tokens;
		failed.value = false;
	} catch {
		failed.value = true;
	} finally {
		loading.value = false;
	}
}
watch(open, (value) => {
	created.value = "";
	Object.assign(form, empty());
	if (value) load();
});
async function create() {
	busy.value = true;
	try {
		const { data } = await api.post<{ token: string }>("/v2/tokens", {
			...form,
			expiresIn: Number(form.expiresIn) || undefined,
		});
		created.value = data.token;
		Object.assign(form, empty());
		await load();
	} catch (error) {
		problem(error, "Unable to create the token");
	} finally {
		busy.value = false;
	}
}
async function copy() {
	try {
		await navigator.clipboard.writeText(created.value);
		feedback.notify({ message: "Copied" });
	} catch {
		feedback.notify({ type: "negative", message: "Copy the token manually" });
	}
}
function revoke(token: Token) {
	feedback
		.dialog({
			title: "Revoke token",
			message: `Everything that uses "${token.name}" stops working.`,
		})
		.onOk(async () => {
			try {
				await api.delete(`/v2/tokens/${token.id}`);
				tokens.value = tokens.value.filter((t) => t.id !== token.id);
			} catch (error) {
				problem(error, "Unable to revoke the token");
			}
		});
}
const expired = ({ expiresAt }: Token) =>
	!!expiresAt && Date.parse(expiresAt) < Date.now();
function details(token: Token) {
	const place = `${token.bucket ?? "All buckets"}${token.prefix && ` / ${token.prefix}`}`;
	const until = !token.expiresAt
		? "never expires"
		: `${expired(token) ? "expired" : "expires"} ${new Date(token.expiresAt).toLocaleDateString()}`;
	const used = token.lastUsedAt
		? `used ${timeSince(new Date(token.lastUsedAt))} ago`
		: "never used";
	const owner = token.user === main.auth?.username ? [] : [token.user];
	return [...owner, roles[token.role], place, until, used].join(" · ");
}
</script>
<template>
  <Modal v-model="open" title="Access tokens"><article class="card tokens">
    <section class="section"><h2>Access tokens</h2><p class="muted">Let scripts and other apps use the API without your password. A token never has more access than you. <a href="https://r2explorer.com/guides/api" target="_blank" rel="noopener">Read the guide</a></p></section>
    <section v-if="created" class="section" role="status"><b>Copy the token now, it isn't shown again</b>
      <div class="flex gap-2 mt-2"><input :value="created" readonly aria-label="New token" @focus="($event.target as HTMLInputElement).select()"/><Button aria-label="Copy token" @click="copy"><Copy/>Copy</Button></div></section>
    <form v-else class="section token-form" @submit.prevent="create">
      <label class="wide">Name<input v-model="form.name" required maxlength="100" placeholder="Backup script"/></label>
      <label>Access<select v-model="form.role"><option v-for="(label,role) in roles" :key="role" :value="role">{{label}}</option></select></label>
      <label>Expires<select v-model="form.expiresIn"><option value="7">In 7 days</option><option value="90">In 90 days</option><option value="365">In 1 year</option><option value="0">Never</option></select></label>
      <label>Bucket<select v-model="form.bucket"><option value="">All buckets</option><option v-for="bucket in main.buckets" :key="bucket.name">{{bucket.name}}</option></select></label>
      <label>Folder (optional)<input v-model="form.prefix" maxlength="1024" placeholder="backups/"/></label>
      <div class="wide"><Button type="submit" :disabled="busy">Create token</Button></div>
    </form>
    <div v-if="loading" class="section"><div class="skeleton"/></div>
    <p v-else-if="failed" class="section muted">Unable to load the tokens.</p>
    <div v-else class="token-list"><div v-for="token in tokens" :key="token.id" class="list-item"><KeyRound/><span class="grow"><b>{{token.name}}</b><small :class="{expired:expired(token)}">{{details(token)}}</small></span><Button variant="ghost" :aria-label="`Revoke ${token.name}`" @click="revoke(token)">Revoke</Button></div></div>
    <footer class="actions"><Button v-if="created" variant="outline" class="mr-auto" @click="created=''">Create another</Button><Button variant="outline" data-dismiss>Close</Button></footer>
  </article></Modal>
</template>
<style>
.tokens { width: 540px; max-width: 95vw; }
.token-form { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
.token-form label { display: grid; gap: 5px; font-size: 13px; color: var(--sub); min-width: 0; }
.token-form input, .token-form select { width: 100%; }
.token-form .wide { grid-column: 1 / -1; }
.token-list { max-height: 34dvh; overflow: auto; }
.token-list .list-item { gap: 12px; padding: 10px 20px; border-radius: 0; }
.token-list .list-item > svg { flex: none; }
.token-list .list-item > span { display: grid; min-width: 0; overflow-wrap: anywhere; }
.token-list .expired { color: var(--destructive, #c33); }
</style>
