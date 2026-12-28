<script setup lang="ts">
import {
	Clock,
	Files,
	HardDrive,
	Images,
	NotebookPen,
	PanelLeft,
	Star,
} from "lucide-vue-next";
import { decode } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import CommandPalette from "../components/main/CommandPalette.vue";
import LeftSidebar from "../components/main/LeftSidebar.vue";
import TopBar from "../components/main/Topbar.vue";
import UploadPanel from "../components/utils/UploadPanel.vue";
const route = useRoute();
const router = useRouter();
const main = useMainStore();
const leftDrawerOpen = ref(false);
const commands = ref(false);
const shortcuts = computed(() => {
	const { notes, photos } = main.config.apps ?? {};
	return [
		{ name: "files", icon: Files },
		photos && { name: "photos", icon: Images, app: "photos" },
		notes && { name: "notes", icon: NotebookPen, app: "notes" },
		{ name: "favorites", icon: Star },
		!(notes && photos) && { name: "recent", icon: Clock },
		!notes && !photos && { name: "storage", icon: HardDrive },
	].filter((item) => !!item);
});
/** Addresses that can't be opened, usually old or incomplete links. */
const problem = computed(() => {
	const { bucket, folder, file, note } = route.params;
	const app = route.name?.toString().split("-")[0];
	const { notes, photos } = main.config.apps ?? {};
	if (
		bucket &&
		main.buckets.length &&
		!main.buckets.some(({ name }) => name === bucket)
	)
		return `There is no bucket named "${bucket}", or you don't have access to it`;
	if (
		(app === "notes" && notes === false) ||
		(app === "photos" && photos === false)
	)
		return "This app is turned off";
	try {
		for (const part of [folder, file, note]) if (part) decode(String(part));
	} catch {
		return "This address is incomplete";
	}
	return "";
});
const current = computed(() => {
	const app = route.name?.toString().split("-")[0];
	return app === "files" ? route.query.view || "files" : app;
});
function openShortcut({ name, app }: { name: string; app?: string }) {
	router.push({
		name: `${app ?? "files"}-home`,
		params: { bucket: route.params.bucket },
		query: app || name === "files" ? {} : { view: name },
	});
}
function goHome() {
	const [first] = main.buckets;
	if (first)
		router.replace({ name: "files-home", params: { bucket: first.name } });
}
function windowWidth() {
	return window.innerWidth;
}
function toggleLeftDrawer() {
	leftDrawerOpen.value = !leftDrawerOpen.value;
}
function onKey(e: KeyboardEvent) {
	if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
		e.preventDefault();
		if (!document.querySelector("[role=dialog]")) commands.value = true;
	}
	if (e.key === "Escape" && window.innerWidth < 800)
		leftDrawerOpen.value = false;
}
watch(
	() => route.fullPath,
	() => {
		if (window.innerWidth < 800) leftDrawerOpen.value = false;
	},
);
onMounted(() => document.addEventListener("keydown", onKey));
onUnmounted(() => document.removeEventListener("keydown", onKey));
</script>
<template>
<div class="workspace" :class="{toggled:leftDrawerOpen}">
  <header class="topbar"><TopBar @toggle="toggleLeftDrawer" @commands="commands=true"/></header>
  <button v-if="leftDrawerOpen" aria-label="Close navigation" class="drawer-scrim" @click="toggleLeftDrawer"/>
  <aside class="sidebar"><LeftSidebar @navigate="leftDrawerOpen=windowWidth()>=800 && leftDrawerOpen"/></aside>
  <main class="content"><div v-if="problem" class="empty" role="alert"><h2>{{problem}}</h2><RouterLink to="/" @click="goHome">Go to the files</RouterLink></div><router-view v-else/></main>
  <nav class="bottom-nav" aria-label="Mobile navigation">
    <button v-for="item in shortcuts" :key="item.name" :class="{current:current===item.name}" @click="openShortcut(item)"><component :is="item.icon"/>{{item.name}}</button>
    <button @click="toggleLeftDrawer"><PanelLeft/>Menu</button>
  </nav>
  <CommandPalette v-model="commands"/>
  <UploadPanel v-if="!main.apiReadonly"/>
</div>
</template>
