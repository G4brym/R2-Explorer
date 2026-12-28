<script setup lang="ts">
import {
	File,
	FileArchive,
	FileAudio,
	FileCode2,
	FileImage,
	FileSpreadsheet,
	FileText,
	FileVideo,
	Folder,
} from "lucide-vue-next";
import { computed } from "vue";
const props = defineProps<{ name: string; folder?: boolean }>();
const kind = computed(() => {
	if (props.folder) return [Folder, "folder"];
	const suffix = props.name.split(".").pop()?.toLowerCase();
	for (const [types, icon, color] of groups)
		if (types.includes(suffix || "")) return [icon, color];
	return [File, "other"];
});
const groups = [
	["csv xls xlsx", FileSpreadsheet, "green"],
	["png jpg jpeg gif webp avif svg", FileImage, "purple"],
	["pdf", FileText, "red"],
	["txt md doc docx", FileText, "blue"],
	["json ts js html xml", FileCode2, "purple"],
	["mp4 webm mov", FileVideo, "red"],
	["zip gz tar", FileArchive, "orange"],
	["mp3 flac", FileAudio, "blue"],
] as const;
</script>
<template><component :is="kind[0]" class="file-icon" :class="kind[1]"/></template>
