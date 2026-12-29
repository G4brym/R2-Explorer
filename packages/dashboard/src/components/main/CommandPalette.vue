<script setup lang="ts">
import { api } from "boot/axios";
import {
	CornerDownLeft,
	File,
	Folder,
	NotebookPen,
	Search,
} from "lucide-vue-next";
import {
	ListboxContent,
	ListboxFilter,
	ListboxItem,
	ListboxRoot,
} from "reka-ui";
import { ROOT_FOLDER, decode, encode } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import { computed, inject, nextTick, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import Modal from "../ui/Modal.vue";
const open = defineModel<boolean>();
const filter = ref("");
const route = useRoute();
const router = useRouter();
const store = useMainStore();
const bus = inject<{ emit: (e: string) => void }>("bus");
watch(open, () => {
	filter.value = "";
});
const choices = computed(() => {
	const bucket = String(route.params.bucket);
	const folder = String(route.params.folder || ROOT_FOLDER);
	const commands = ["Files", "Favorites", "Recent", "Storage", "Info"];
	if (store.config.apps?.photos) commands.push("Photos");
	if (store.config.apps?.notes) commands.push("Notes");
	if (store.auth?.username) commands.push("Access tokens");
	if (route.name?.toString().startsWith("files-")) {
		commands.push("Search files", "Toggle grid", "Manage columns");
		if (store.isAdmin(bucket)) commands.push("Manage shares");
		if (store.canWrite(bucket, folder === ROOT_FOLDER ? "" : decode(folder)))
			commands.push("New file", "New folder", "Upload files");
	}
	return commands.filter((label) =>
		label.toLowerCase().includes(filter.value.toLowerCase()),
	);
});

type Result = { kind: "folder" | "file" | "note"; key: string; name: string };
const icons = { folder: Folder, file: File, note: NotebookPen };
const results = ref<Result[]>([]);
const searching = ref(false);
const listbox = shallowRef<{ highlightFirstItem: () => void }>();
let timer: number;
let request = 0;
let moved = false;
/** Files, folders and notes of the bucket, by name. Notes also by content. */
async function search(term: string) {
	const current = ++request;
	const bucket = encodeURIComponent(String(route.params.bucket));
	const found = new Map<string, Result>();
	const show = () => {
		if (current !== request) return;
		const order = ["folder", "note", "file"];
		results.value = [...found.values()]
			.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
			.slice(0, 12);
	};
	const add = (kind: Result["kind"], key: string) => {
		const name = key.replace(/\/$/, "").split("/").pop() ?? key;
		// A note is also a file
		if (!found.has(key) || kind === "note") found.set(key, { kind, key, name });
	};
	const files = async () => {
		let cursor: string | undefined;
		for (let i = 0; i < 3 && current === request; i++) {
			const { data } = await api.get<{
				objects: { key: string }[];
				truncated: boolean;
				cursor?: string;
			}>(`/buckets/${bucket}/search/files`, {
				params: { q: term, recursive: true, cursor },
			});
			for (const { key } of data.objects) {
				if (!store.showHiddenFiles && /(^|\/)\./.test(key)) continue;
				const parts = key.split("/");
				parts.forEach((part, at) => {
					if (!part.toLowerCase().includes(term)) return;
					const last = at === parts.length - 1;
					const path = parts.slice(0, at + 1).join("/");
					if (!last) add("folder", `${path}/`);
					else if (!found.has(key)) add("file", key);
				});
			}
			show();
			if (!data.truncated || found.size >= 12) return;
			cursor = data.cursor;
		}
	};
	const notes = async () => {
		if (!store.config.apps?.notes) return;
		const { data } = await api.get<{ notes: { key: string }[] }>(
			`/buckets/${bucket}/notes`,
			{ params: { q: term } },
		);
		for (const { key } of data.notes.slice(0, 6)) add("note", key);
		show();
	};
	searching.value = true;
	// One can fail without the other, for example without access to the notes
	await Promise.allSettled([files(), notes()]);
	if (current !== request) return;
	searching.value = false;
	// Enter opens the best result
	await nextTick();
	if (!moved) listbox.value?.highlightFirstItem();
}
watch(filter, (value) => {
	window.clearTimeout(timer);
	request++;
	results.value = [];
	moved = false;
	const term = value.trim().toLowerCase();
	searching.value = term.length > 1;
	if (term.length > 1) timer = window.setTimeout(() => search(term), 250);
});
function go({ kind, key }: Result) {
	const { bucket } = route.params;
	const slash = key.lastIndexOf("/") + 1;
	router.push(
		kind === "note"
			? { name: "notes-file", params: { bucket, note: encode(key) } }
			: kind === "folder"
				? { name: "files-folder", params: { bucket, folder: encode(key) } }
				: {
						name: "files-file",
						params: {
							bucket,
							folder: slash ? encode(key.slice(0, slash)) : ROOT_FOLDER,
							file: encode(key.slice(slash)),
						},
					},
	);
}
function choose(value: string) {
	const result = results.value.find((r) => `/${r.key}` === value);
	if (value === "/") {
		open.value = false;
		router.push({
			name: "files-home",
			params: { bucket: route.params.bucket },
			query: { q: filter.value.trim() },
		});
	} else if (result) {
		open.value = false;
		go(result);
	} else execute(value);
}
function execute(label: string) {
	open.value = false;
	const actions: Record<string, string> = {
		"New file": "newFile",
		"New folder": "newFolder",
		"Upload files": "openFilesUploader",
		"Search files": "focusSearch",
		"Toggle grid": "toggleGrid",
		"Manage shares": "shares",
		"Manage columns": "columns",
		Info: "info",
		"Access tokens": "tokens",
	};
	if (actions[label]) {
		requestAnimationFrame(() => bus?.emit(actions[label]));
		return;
	}
	if (label === "Photos" || label === "Notes") {
		router.push({
			name: `${label.toLowerCase()}-home`,
			params: { bucket: route.params.bucket },
		});
		return;
	}
	router.push({
		name: "files-home",
		params: { bucket: route.params.bucket },
		query: label === "Files" ? {} : { view: label.toLowerCase() },
	});
}
</script>
<template><Modal v-model="open" title="Search"><ListboxRoot ref="listbox" @keydown.up="moved=true" @keydown.down="moved=true" class="card palette" @update:model-value="v=>choose(String(v))"><div class="flex items-center gap-2 p-3"><Search/><ListboxFilter v-model="filter" auto-focus placeholder="Search files and notes, or find a command…" aria-label="Find a command"/></div><ListboxContent class="palette-list"><ListboxItem v-for="r in results" :key="r.key" :value="`/${r.key}`"><component :is="icons[r.kind]"/><span class="grow truncate">{{r.name}}<small v-if="r.name!==r.key">{{r.key}}</small></span><CornerDownLeft/></ListboxItem><ListboxItem v-if="filter.trim().length>1" value="/"><Search/><span class="grow truncate">Search all files for “{{filter.trim()}}”</span><span v-if="searching" class="spinner"/></ListboxItem><ListboxItem v-for="label in choices" :key="label" :value="label">{{label}}<CornerDownLeft/></ListboxItem><p v-if="!choices.length&&filter.trim().length<2" class="p-4">No matching commands</p></ListboxContent></ListboxRoot></Modal></template>
<style>
.palette-list { max-height: 55dvh; overflow: auto; }
.palette-list small { display: block; overflow: hidden; text-overflow: ellipsis; }
</style>
