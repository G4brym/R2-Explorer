<script setup lang="ts">
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import {
	GlobalWorkerOptions,
	type PDFDocumentProxy,
	type RenderTask,
	getDocument,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { onBeforeUnmount, onMounted, ref } from "vue";
GlobalWorkerOptions.workerSrc = worker;
const props = defineProps<{ pdfUrl: string }>();
const canvas = ref<HTMLCanvasElement>();
const page = ref(1);
const count = ref(0);
const error = ref("");
let pdf: PDFDocumentProxy | undefined;
let task: RenderTask | undefined;
let loading: ReturnType<typeof getDocument> | undefined;
let generation = 0;
async function render(number: number) {
	if (!pdf || !canvas.value) return;
	const version = ++generation;
	task?.cancel();
	page.value = number;
	try {
		const source = await pdf.getPage(number);
		if (version !== generation || !canvas.value) return;
		const raw = source.getViewport({ scale: 1 });
		const scale = Math.min(1600 / raw.width, 2200 / raw.height);
		const viewport = source.getViewport({ scale });
		canvas.value.width = viewport.width;
		canvas.value.height = viewport.height;
		task = source.render({ canvas: canvas.value, viewport });
		await task.promise;
	} catch {
		if (generation === version) error.value = "Unable to display this page.";
	}
}
onMounted(async () => {
	try {
		loading = getDocument({ url: props.pdfUrl });
		pdf = await loading.promise;
		count.value = pdf.numPages;
		await render(1);
	} catch {
		error.value =
			"Cannot preview this PDF. It may be damaged or password-protected.";
	}
});
onBeforeUnmount(() => {
	generation++;
	task?.cancel();
	loading?.destroy();
});
</script>
<template><p v-if="error" role="alert">{{error}}</p><div v-else><div class="flex items-center justify-center gap-3 mb-3" v-if="count>1"><button aria-label="Previous page" :disabled="page===1" @click="render(page-1)"><ChevronLeft/></button>{{page}} / {{count}}<button aria-label="Next page" :disabled="page===count" @click="render(page+1)"><ChevronRight/></button></div><canvas ref="canvas" class="w-full" aria-label="PDF preview"/></div></template>
