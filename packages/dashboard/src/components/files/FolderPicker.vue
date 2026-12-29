<script setup lang="ts">
import { ChevronRight, Folder, FolderPlus } from "lucide-vue-next";
import { apiHandler, messageOf } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { computed, nextTick, ref } from "vue";
import Modal from "../ui/Modal.vue";
import { Button } from "../ui/button";

type Question = {
	bucket: string;
	start: string;
	title: string;
	action: string;
	/** Folders that are being moved, they can't be inside themselves. */
	blocked?: string[];
};
const main = useMainStore();
const open = ref(false);
const question = ref<Question>();
const path = ref("");
const folders = ref<string[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const failed = ref("");
const creating = ref(false);
const name = ref("");
let answer: (folder: string | null) => void = () => {};
let request = 0;

const crumbs = computed(() => {
	const parts = path.value.split("/").slice(0, -1);
	return [
		{ name: question.value?.bucket ?? "", path: "" },
		...parts.map((part, i) => ({
			name: part || "/",
			path: `${parts.slice(0, i + 1).join("/")}/`,
		})),
	];
});
const isBlocked = (folder: string) =>
	!!question.value?.blocked?.some((key) => folder.startsWith(key));
const allowed = computed(
	() =>
		!!question.value &&
		!isBlocked(path.value) &&
		main.canWrite(question.value.bucket, path.value),
);

async function load(more = false) {
	const { bucket } = question.value as Question;
	const current = ++request;
	loading.value = true;
	failed.value = "";
	if (!more) folders.value = [];
	try {
		// Folders can be after many files
		let next = more ? cursor.value : null;
		for (let i = 0; i < 5; i++) {
			const page = await apiHandler.fetchFilePage(
				bucket,
				path.value,
				"/",
				next,
				path.value,
			);
			if (current !== request) return;
			folders.value.push(
				...page.files
					.filter((row) => row.type === "folder" && row.key !== ".r2-explorer/")
					.map((row) => row.key),
			);
			next = page.truncated ? (page.cursor ?? null) : null;
			if (!next || folders.value.length >= 20) break;
		}
		cursor.value = next;
	} catch (error) {
		if (current === request) failed.value = messageOf(error);
	} finally {
		if (current === request) loading.value = false;
	}
}
const list = ref<HTMLElement>();
async function go(folder: string) {
	path.value = folder;
	creating.value = false;
	name.value = "";
	await load();
	await nextTick();
	// The folder that had it is gone
	if (path.value === folder && !list.value?.contains(document.activeElement))
		list.value?.focus();
}
async function create() {
	const clean = name.value.replace(/^\/+|\/+$/g, "").trim();
	if (!clean) return;
	const folder = `${path.value}${clean}/`;
	try {
		await apiHandler.createFolder(folder, question.value?.bucket ?? "");
		go(folder);
	} catch (error) {
		feedback.notify({
			type: "negative",
			message: `Could not create the folder: ${messageOf(error)}`,
		});
	}
}
function finish(folder: string | null) {
	open.value = false;
	answer(folder);
	answer = () => {};
}
/** Returns the key of a folder ("" for the root), or null when cancelled. */
function choose(options: Question) {
	finish(null);
	question.value = options;
	open.value = true;
	go(options.start);
	return new Promise<string | null>((resolve) => {
		answer = resolve;
	});
}
defineExpose({ choose });
</script>
<template>
  <Modal v-model="open" :title="question?.title" @hide="finish(null)"><article v-if="question" class="card folder-picker">
    <section class="section"><h2>{{question.title}}</h2>
      <nav class="breadcrumbs" aria-label="Destination"><template v-for="(crumb,i) in crumbs" :key="crumb.path"><ChevronRight v-if="i"/><button type="button" @click="go(crumb.path)">{{crumb.name}}</button></template></nav></section>
    <div ref="list" class="folder-list" tabindex="-1" role="group" aria-label="Folders" :aria-busy="loading">
      <button v-for="folder in folders" :key="folder" type="button" class="list-item" :disabled="isBlocked(folder)" @click="go(folder)"><Folder class="file-icon folder"/><span class="truncate">{{folder.slice(path.length,-1)||'/'}}</span><ChevronRight/></button>
      <div v-if="loading" class="skeleton"/>
      <p v-else-if="failed" class="muted p-4" role="alert">{{failed}}</p>
      <p v-else-if="!folders.length" class="muted p-4">No folders here</p>
      <Button v-if="cursor&&!loading" variant="ghost" @click="load(true)">Load more</Button>
    </div>
    <form v-if="creating" class="section flex gap-2" @submit.prevent="create"><input v-model="name" autofocus required aria-label="Folder name" placeholder="Folder name"/><Button type="submit">Create</Button></form>
    <footer class="actions"><Button v-if="allowed&&!creating" type="button" variant="ghost" class="mr-auto" @click="creating=true"><FolderPlus/>New folder</Button><Button variant="outline" @click="finish(null)">Cancel</Button><Button :disabled="!allowed" @click="finish(path)">{{question.action}}</Button></footer>
  </article></Modal>
</template>
<style scoped>
.folder-picker { width: 480px; }
.folder-picker .breadcrumbs { margin: 10px 0 0; font-size: 13px; }
.folder-list { height: 270px; overflow: auto; padding: 4px 12px; border-block: 1px solid var(--border); }
.folder-list .list-item { width: 100%; padding: 9px 10px; border-radius: 9px; text-align: left; }
.folder-list .list-item span { flex: 1; }
.folder-list .list-item:hover:enabled { background: var(--muted); }
</style>
