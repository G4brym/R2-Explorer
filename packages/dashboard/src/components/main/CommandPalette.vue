<script setup lang="ts">
import { CornerDownLeft, Search } from "lucide-vue-next";
import {
	ListboxContent,
	ListboxFilter,
	ListboxItem,
	ListboxRoot,
} from "reka-ui";
import { ROOT_FOLDER, decode } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import { computed, inject, ref, watch } from "vue";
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
<template><Modal v-model="open" title="Commands"><ListboxRoot class="card palette" @update:model-value="v=>execute(String(v))"><div class="flex items-center gap-2 p-3"><Search/><ListboxFilter v-model="filter" auto-focus placeholder="Find a command…" aria-label="Find a command"/></div><ListboxContent><ListboxItem v-for="label in choices" :key="label" :value="label">{{label}}<CornerDownLeft/></ListboxItem><p v-if="!choices.length" class="p-4">No matching commands</p></ListboxContent></ListboxRoot></Modal></template>
