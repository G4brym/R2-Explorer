<template>
  <div ref="tile" class="media-tile flex flex-center">
    <img v-if="url && !video" :src="url" alt="" @error="release" />
    <video v-else-if="url" muted playsinline preload="metadata" :src="url+'#t=0.1'" @error="release" />
    <FileIcon v-else :name="row.name" :folder="row.type==='folder'"/>
  </div>
</template>
<script setup lang="ts">
import { api } from "boot/axios";
import type { Row } from "src/types";
import { onBeforeUnmount, onMounted, ref } from "vue";
import FileIcon from "./FileIcon.vue";
const props = defineProps<{ bucket: string; row: Row }>();
const tile = ref<HTMLElement>();
const url = ref("");
const video = /\.(mp4|webm|mov)$/i.test(props.row.key);
let observer: IntersectionObserver | undefined;
let controller: AbortController | undefined;
function release() {
	controller?.abort();
	if (url.value) URL.revokeObjectURL(url.value);
	url.value = "";
}
onMounted(() => {
	if (
		props.row.sizeRaw > 32 * 1024 * 1024 ||
		!(video || /\.(avif|gif|jpe?g|png|webp)$/i.test(props.row.key))
	)
		return;
	observer = new IntersectionObserver(
		async ([entry]) => {
			release();
			if (!entry.isIntersecting) return;
			controller = new AbortController();
			const { signal } = controller;
			try {
				const { data } = await api.get(
					`/buckets/${props.bucket}/${encodeURIComponent(props.row.hash)}`,
					{ responseType: "blob", signal },
				);
				if (!signal.aborted) url.value = URL.createObjectURL(data);
			} catch {
				/* The icon remains available for unreadable media. */
			}
		},
		{ rootMargin: "120px" },
	);
	if (tile.value) observer.observe(tile.value);
});
onBeforeUnmount(() => {
	observer?.disconnect();
	release();
});
</script>
<style scoped>
.media-tile { height: 142px; background: rgba(100,130,140,.08); }
.media-tile img,.media-tile video {width:100%;height:100%;object-fit:contain;max-height:142px;}
</style>
