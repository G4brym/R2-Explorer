<script setup lang="ts">
import { ArrowDown, ArrowUp, Ellipsis, Star } from "lucide-vue-next";
import { computed, onUnmounted, ref } from "vue";
import { readPreference, savePreference } from "../../lib/utils";
import FileIcon from "./FileIcon.vue";
import MediaTile from "./MediaTile.vue";
export type FileRow = {
	key: string;
	name: string;
	type: "folder" | "file";
	size: string;
	sizeRaw: number;
	lastModified: string;
	timestamp: number;
};
const props = defineProps<{
	rows: FileRow[];
	bucket: string;
	selection: FileRow[];
	favorites: string[];
	grid: boolean;
	modified: boolean;
	size: boolean;
	loading: boolean;
	recent?: boolean;
}>();
const emit = defineEmits([
	"select",
	"choose",
	"open",
	"star",
	"menu",
	"tileKey",
	"move",
	"all",
]);
const order = ref<"name" | "lastModified" | "size" | null>(
	props.recent ? null : "name",
);
const reverse = ref(false);
function sort(column: "name" | "lastModified" | "size") {
	reverse.value = column === order.value ? !reverse.value : false;
	order.value = column;
}
const sorted = computed(() =>
	!order.value
		? props.rows
		: [...props.rows].sort((a, b) => {
				if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
				const diff =
					order.value === "name"
						? a.name.localeCompare(b.name, undefined, { numeric: true })
						: order.value === "size"
							? a.sizeRaw - b.sizeRaw
							: a.timestamp - b.timestamp;
				return reverse.value ? -diff : diff;
			}),
);
defineExpose({ sorted });
const selected = computed(() => new Set(props.selection.map((r) => r.key)));
const columns = computed(
	() =>
		[
			{ id: "name", label: "Name", visible: true },
			{ id: "lastModified", label: "Last Modified", visible: props.modified },
			{ id: "size", label: "Size", visible: props.size },
		] as const,
);
const widths = ref(readPreference("widths", { lastModified: 180, size: 108 }));
let stop = () => {};
function resize(e: PointerEvent, id: "lastModified" | "size") {
	const x = e.clientX;
	const w = widths.value[id];
	const move = (evt: PointerEvent) => {
		widths.value[id] = Math.min(290, Math.max(92, w + x - evt.clientX));
	};
	stop = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", stop);
		savePreference("widths", widths.value);
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", stop);
}
onUnmounted(() => stop());
const dragging = ref<FileRow>();
const over = ref("");
function start(e: DragEvent, row: FileRow) {
	if (!e.dataTransfer) return;
	dragging.value = row;
	e.dataTransfer.setData("application/x-explorer", row.key);
	e.dataTransfer.effectAllowed = "move";
}
function drop(e: DragEvent, target: FileRow) {
	if (!dragging.value) return;
	e.preventDefault();
	e.stopPropagation();
	if (target.type === "folder") emit("move", dragging.value, target);
	dragging.value = undefined;
	over.value = "";
}
function hover(e: DragEvent, row: FileRow) {
	if (dragging.value && row.type === "folder") {
		e.preventDefault();
		over.value = row.key;
	}
}
function modifiedLabel(row: FileRow) {
	if (!row.timestamp) return "—";
	const age = Date.now() - row.timestamp;
	if (age < 60000) return "Just now";
	return age < 86400000 ? `${row.lastModified} ago` : row.lastModified;
}
function click(e: MouseEvent, row: FileRow) {
	if (
		window.matchMedia?.("(pointer:coarse)").matches &&
		!e.ctrlKey &&
		!e.shiftKey &&
		!e.metaKey
	)
		emit("open", row);
	else emit("choose", e, row);
}
</script>
<template>
<div class="rows-shell" :class="{gallery:grid}">
  <div v-if="loading" aria-busy="true" class="p-3"><div v-for="n in 6" :key="n" class="skeleton"/></div>
  <component v-else :is="grid?'div':'table'" :class="grid?'tile-grid':'file-table'">
    <colgroup v-if="!grid"><col style="width:44px"><col><col v-if="modified" class="optional" :style="{width:widths.lastModified+'px'}"><col v-if="size" class="optional" :style="{width:widths.size+'px'}"><col style="width:78px"></colgroup>
    <thead v-if="!grid"><tr><th><input type="checkbox" aria-label="Select all" :disabled="!rows.length" :checked="!!rows.length&&selection.length===rows.length" :indeterminate="selection.length>0&&selection.length<rows.length" @change="emit('all')"/></th>
      <template v-for="col in columns" :key="col.id"><th v-if="col.visible" :class="{optional:col.id!=='name'}" :aria-sort="order===col.id?(reverse?'descending':'ascending'):'none'">
        <span v-if="col.id!=='name'" class="resizer" :title="`Resize ${col.label}`" @pointerdown.prevent="resize($event,col.id)"/>
        <button @click="sort(col.id)">{{col.label}}<component v-if="order===col.id" :is="reverse?ArrowDown:ArrowUp"/></button></th></template><th/></tr></thead>
    <component :is="grid?'div':'tbody'" :class="{'contents':grid}">
      <component :is="grid?'article':'tr'" v-for="row in sorted" :key="row.key" :class="{'file-tile':grid,selected:selected.has(row.key),target:over===row.key}" tabindex="0" draggable="true"
        @dragstart="start($event,row)" @dragover="hover($event,row)" @dragleave="over=''" @dragend="dragging=undefined;over=''" @drop="drop($event,row)"
        @click="click($event,row)" @dblclick="emit('open',row)" @contextmenu.prevent="emit('menu',$event,row)" @keydown.self="emit('tileKey',$event,row)">
        <MediaTile v-if="grid" :key="bucket+row.key+row.timestamp" :bucket="bucket" :row="row"/>
        <component :is="grid?'div':'td'" class="check-cell" @click.stop @dblclick.stop><input type="checkbox" :aria-label="'Select '+row.name" :checked="selected.has(row.key)" @click="emit('select',$event,row)"/></component>
        <component :is="grid?'div':'td'" class="name-cell"><div class="flex items-center gap-3"><FileIcon v-if="!grid" :name="row.name" :folder="row.type==='folder'"/><span class="truncate" :title="row.name">{{row.name}}</span></div></component>
        <td v-if="!grid&&modified" class="optional">{{modifiedLabel(row)}}</td><td v-if="!grid&&size" class="optional">{{row.type==='folder'?'—':row.size}}</td>
        <component :is="grid?'div':'td'" class="file-actions" @click.stop @dblclick.stop><button class="icon-btn favorite" :aria-pressed="favorites.includes(row.key)" :aria-label="'Favorite '+row.name" @click="emit('star',row)"><Star/></button><button class="icon-btn" :aria-label="'Actions for '+row.name" @click="emit('menu',$event,row)"><Ellipsis/></button></component>
      </component>
    </component>
  </component>
  <slot v-if="!loading&&!rows.length"/>
</div>
</template>
