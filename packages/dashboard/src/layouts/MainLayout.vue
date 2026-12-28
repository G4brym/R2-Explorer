<script setup lang="ts">
import { Clock, Files, HardDrive, PanelLeft, Star } from "lucide-vue-next";
import { useMainStore } from "stores/main-store";
import { onMounted, onUnmounted, ref, watch } from "vue";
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
  <main class="content"><router-view/></main>
  <nav class="bottom-nav" aria-label="Mobile navigation">
    <button v-for="(icon,view) of {files:Files,favorites:Star,recent:Clock,storage:HardDrive}" :key="view" :class="{current:$route.name?.toString().startsWith('files-') && ($route.query.view||'files')===view}" @click="router.push({name:'files-home',params:{bucket:route.params.bucket},query:view==='files'?{}:{view}})"><component :is="icon"/>{{view}}</button>
    <button @click="toggleLeftDrawer"><PanelLeft/>Menu</button>
  </nav>
  <CommandPalette v-model="commands"/>
  <UploadPanel v-if="!main.apiReadonly"/>
</div>
</template>
