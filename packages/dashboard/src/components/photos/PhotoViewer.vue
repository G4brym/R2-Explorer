<script setup lang="ts">
import {
	ChevronLeft,
	ChevronRight,
	Download,
	Heart,
	ImageOff,
	Info,
	Trash2,
	X,
} from "lucide-vue-next";
import {
	DialogContent,
	DialogOverlay,
	DialogPortal,
	DialogRoot,
	DialogTitle,
} from "reka-ui";
import { bytesToSize } from "src/appUtils";
import {
	type Photo,
	loadOriginal,
	loadThumbnail,
	photoName,
} from "src/lib/photos";
import { computed, onBeforeUnmount, ref, watch } from "vue";
const props = defineProps<{
	bucket: string;
	photos: Photo[];
	writable: boolean;
	canFavorite: boolean;
}>();
const emit = defineEmits<{ favorite: [Photo]; delete: [Photo]; more: [] }>();
const id = defineModel<string>({ required: true });
const index = computed(() => props.photos.findIndex((p) => p.id === id.value));
const photo = computed(() => props.photos[index.value]);
const url = ref("");
const full = ref(false);
const failed = ref<"" | "format" | "network">("");
// The whole file is kept in memory, ask before opening a very large one
const LARGE = 200 * 1024 ** 2;
const waiting = ref(false);
const details = ref(false);
let original: Blob | null = null;
let controller: AbortController | undefined;

function show(blob: Blob) {
	if (url.value) URL.revokeObjectURL(url.value);
	url.value = URL.createObjectURL(blob);
}
function clear() {
	controller?.abort();
	if (url.value) URL.revokeObjectURL(url.value);
	url.value = "";
	original = null;
	full.value = false;
	failed.value = "";
	waiting.value = false;
}
async function load() {
	const signal = controller?.signal;
	if (!signal) return;
	waiting.value = false;
	failed.value = "";
	try {
		const blob = await loadOriginal(props.bucket, photo.value, signal);
		if (signal.aborted) return;
		original = blob;
		full.value = true;
		show(blob);
	} catch {
		if (!signal.aborted) failed.value = "network";
	}
}
watch(
	() => photo.value?.id,
	async () => {
		clear();
		const current = photo.value;
		if (!current) return;
		if (index.value > props.photos.length - 5) emit("more");
		controller = new AbortController();
		const { signal } = controller;
		if (current.thumb === 2)
			loadThumbnail(props.bucket, current, signal)
				.then((blob) => {
					if (!signal.aborted && !full.value && !current.video) show(blob);
				})
				.catch(() => {});
		if (current.size > LARGE) waiting.value = true;
		else load();
	},
	{ immediate: true },
);
onBeforeUnmount(clear);

function move(step: number) {
	const next = props.photos[index.value + step];
	if (next) id.value = next.id;
}
function onKey(event: KeyboardEvent) {
	if ((event.target as HTMLElement).tagName === "VIDEO") return;
	if (event.key === "ArrowLeft") move(-1);
	if (event.key === "ArrowRight") move(1);
}
const start = ref(0);
function touchEnd(event: TouchEvent) {
	const distance = event.changedTouches[0].clientX - start.value;
	if (Math.abs(distance) > 60) move(distance > 0 ? -1 : 1);
}
function download() {
	if (!original) return;
	const link = document.createElement("a");
	const target = URL.createObjectURL(original);
	link.href = target;
	link.download = photoName(photo.value);
	link.click();
	setTimeout(() => URL.revokeObjectURL(target), 1000);
}
// Cameras store the local time, without a time zone it's kept as UTC
const taken = computed(() =>
	new Date(photo.value.taken).toLocaleString(undefined, {
		dateStyle: "long",
		timeStyle: "short",
		timeZone: "UTC",
	}),
);
</script>
<template>
  <DialogRoot :open="!!photo" @update:open="id=''"><DialogPortal><DialogOverlay class="viewer-shade"/>
    <DialogContent v-if="photo" class="viewer" :aria-describedby="undefined" @keydown="onKey" @open-auto-focus.prevent="($event.target as HTMLElement).focus()">
      <header>
        <button aria-label="Close" @click="id=''"><X/></button>
        <DialogTitle class="truncate">{{photoName(photo)}}</DialogTitle>
        <span class="grow"/>
        <button v-if="canFavorite" :aria-label="photo.favorite?'Remove from favorites':'Add to favorites'" :aria-pressed="!!photo.favorite" @click="emit('favorite',photo)"><Heart :fill="photo.favorite?'currentColor':'none'"/></button>
        <button aria-label="Download" :disabled="!full" @click="download"><Download/></button>
        <button aria-label="Details" :aria-pressed="details" @click="details=!details"><Info/></button>
        <button v-if="writable" aria-label="Delete" @click="emit('delete',photo)"><Trash2/></button>
      </header>
      <div class="stage" @touchstart.passive="start=$event.touches[0].clientX" @touchend.passive="touchEnd">
        <video v-if="url && photo.video && !failed" :key="url" :src="url" controls autoplay playsinline @error="failed='format'"/>
        <img v-else-if="url && !failed" :src="url" :alt="photoName(photo)" :class="{preview:!full}" @error="full && (failed='format')"/>
        <div v-if="waiting" class="broken"><p>This file has {{bytesToSize(photo.size)}} and is downloaded before it opens.</p><button class="text" @click="load">Open</button></div>
        <div v-else-if="failed==='network'" class="broken"><ImageOff/><p>Unable to load this file.</p><button class="text" @click="load">Try again</button></div>
        <p v-else-if="failed" class="broken"><ImageOff/>This browser can't show this file. You can download it.</p>
        <span v-else-if="!full" class="spinner" role="status" aria-label="Loading"/>
        <button v-if="index>0" class="step previous" aria-label="Previous" @click="move(-1)"><ChevronLeft/></button>
        <button v-if="index<photos.length-1" class="step next" aria-label="Next" @click="move(1)"><ChevronRight/></button>
      </div>
      <footer v-if="details"><span>{{taken}}</span><span v-if="photo.width">{{photo.width}} × {{photo.height}}</span><span>{{bytesToSize(photo.size)}}</span><span class="path">{{photo.key}}</span></footer>
    </DialogContent>
  </DialogPortal></DialogRoot>
</template>
<style scoped>
.viewer-shade { position: fixed; inset: 0; background: #0c0d11; z-index: 80; }
.viewer { position: fixed; inset: 0; z-index: 81; display: flex; flex-direction: column; color: #f3f4f8; outline: none; }
header { display: flex; align-items: center; gap: 6px; padding: 10px 14px; }
header h2 { font-size: 15px; min-width: 0; margin-left: 6px; }
button { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; flex: none; }
button:hover, button[aria-pressed="true"] { background: #fff2; }
.stage { flex: 1; min-height: 0; position: relative; display: grid; place-items: center; }
.stage img, .stage video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.stage img.preview { filter: blur(3px); }
.spinner { z-index: 1; width: 30px; height: 30px; filter: drop-shadow(0 0 3px #000); }
.step { position: absolute; top: calc(50% - 24px); width: 48px; height: 48px; background: #0007; }
button.text { width: auto; padding: 0 20px; background: #fff2; }
.previous { left: 14px; }
.next { right: 14px; }
.broken { z-index: 1; display: grid; justify-items: center; gap: 12px; padding: 20px; text-align: center; }
footer { display: flex; flex-wrap: wrap; gap: 6px 22px; padding: 14px 20px; font-size: 13px; color: #c5c9d6; }
.path { overflow-wrap: anywhere; }
@media (hover: none) { .step { display: none; } }
</style>
