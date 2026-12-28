<script setup lang="ts">
import { Check, Heart, ImageOff, Play } from "lucide-vue-next";
import {
	type Photo,
	addThumbnail,
	loadThumbnail,
	photoName,
} from "src/lib/photos";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
const props = defineProps<{
	bucket: string;
	photo: Photo;
	writable?: boolean;
	selected?: boolean;
	selecting?: boolean;
	/** Only the picture, for album covers */
	plain?: boolean;
}>();
const emit = defineEmits<{ open: []; select: [MouseEvent] }>();
const tile = ref<HTMLElement>();
const url = ref("");
const failed = ref(false);
// Embedded previews aren't rotated like the photo they belong to
const rotated = ref(false);
let controller: AbortController | null = null;
let observer: IntersectionObserver | undefined;

function show(blob: Blob, rotate: boolean) {
	if (url.value) URL.revokeObjectURL(url.value);
	url.value = URL.createObjectURL(blob);
	rotated.value = rotate;
}
async function load() {
	if (controller) return;
	controller = new AbortController();
	const { signal } = controller;
	const { bucket, photo } = props;
	try {
		if (photo.thumb === 1 || photo.thumb === 2) {
			const preview = photo.thumb === 1;
			const blob = await loadThumbnail(bucket, photo, signal).catch(() => null);
			if (signal.aborted) return;
			if (blob) show(blob, preview);
			if (blob && !preview) return;
		}
		if (photo.thumb !== 3) {
			const blob = await addThumbnail(bucket, photo, !!props.writable, signal);
			if (!signal.aborted && blob) show(blob, false);
		}
	} catch {
		// Try again when it's visible the next time
		if (!signal.aborted) controller = null;
	}
	if (!signal.aborted) failed.value = !url.value;
}
function stop() {
	controller?.abort();
	controller = null;
}
onMounted(() => {
	observer = new IntersectionObserver(
		([entry]) => {
			if (entry.isIntersecting) load();
			// Don't download originals that were only scrolled by
			else if (!url.value || rotated.value) stop();
		},
		// The margin only applies to the element that scrolls
		{ root: tile.value?.closest(".browser"), rootMargin: "250px" },
	);
	if (tile.value) observer.observe(tile.value);
});
watch(
	() => `${props.photo.id}:${props.photo.etag}`,
	() => {
		stop();
		if (url.value) URL.revokeObjectURL(url.value);
		url.value = "";
		load();
	},
);
onBeforeUnmount(() => {
	observer?.disconnect();
	stop();
	if (url.value) URL.revokeObjectURL(url.value);
});
</script>
<template>
  <div ref="tile" class="photo-tile" :class="{selected}">
    <img v-if="url" :src="url" alt="" draggable="false" :class="rotated&&`turn-${photo.orientation}`"/>
    <span v-else class="photo-missing" :class="{loading:!failed}"><template v-if="failed"><ImageOff/><small class="truncate">{{photoName(photo)}}</small></template></span>
    <template v-if="!plain">
      <button class="photo-open" :aria-label="`Open ${photoName(photo)}`" @click="selecting?emit('select',$event):emit('open')"/>
      <span v-if="photo.video" class="photo-badge"><Play/></span>
      <span v-if="photo.favorite" class="photo-heart"><Heart/></span>
      <button class="photo-check" role="checkbox" :aria-checked="!!selected" :aria-label="`Select ${photoName(photo)}`" @click="emit('select',$event)"><Check/></button>
    </template>
  </div>
</template>
<style scoped>
.photo-tile { position: relative; aspect-ratio: 1; overflow: hidden; background: var(--muted); border-radius: 6px; container-type: size; }
.photo-tile img { width: 100%; height: 100%; object-fit: cover; }
.photo-open { position: absolute; inset: 0; }
.photo-open:focus-visible { outline-offset: -3px; }
.photo-missing { display: grid; place-content: center; justify-items: center; gap: 6px; height: 100%; padding: 10px; color: var(--sub); }
.photo-missing small { max-width: 90cqw; }
.photo-missing.loading { background: linear-gradient(95deg, var(--surface) 30%, var(--muted), var(--surface) 70%); background-size: 230% 100%; animation: shimmer 1.5s linear infinite; }
.photo-badge, .photo-heart { position: absolute; color: white; pointer-events: none; filter: drop-shadow(0 1px 2px #000a); }
.photo-badge { right: 8px; top: 8px; }
.photo-badge svg, .photo-heart svg { fill: currentColor; }
.photo-heart { left: 8px; bottom: 6px; }
.photo-check { position: absolute; left: 8px; top: 8px; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; border: 2px solid white; background: #0004; color: transparent; opacity: 0; box-shadow: 0 1px 4px #0005; }
.photo-check svg { width: 14px; stroke-width: 3; }
.photo-tile:hover .photo-check, .photo-check:focus-visible, .selecting .photo-check { opacity: 1; }
.selected { box-shadow: 0 0 0 3px var(--accent); }
.selected .photo-check { background: var(--primary); color: var(--primary-fg); opacity: 1; }
@media (hover: none) { .photo-check { opacity: 1; } }
.turn-2 { transform: scaleX(-1); }
.turn-3 { transform: rotate(180deg); }
.turn-4 { transform: scaleY(-1); }
.turn-5 { transform: rotate(90deg) scaleY(-1); }
.turn-6 { transform: rotate(90deg); }
.turn-7 { transform: rotate(-90deg) scaleY(-1); }
.turn-8 { transform: rotate(-90deg); }
</style>
