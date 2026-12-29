<template>
  <button @click="show"><Trash2/>Recycle bin</button>
  <UiModal v-model="open" title="Recycle bin"><article class="card" style="width:640px;max-width:95vw">
    <section class="section"><h2>Recycle bin</h2><p class="muted">Files are deleted forever after {{days}} days.</p></section>
    <p v-if="!items.length" class="section muted">The recycle bin is empty</p>
    <template v-else>
      <div class="trash-tools"><label><input type="checkbox" aria-label="Select all deleted files" :checked="selected.length===items.length" :indeterminate="!!selected.length&&selected.length<items.length" @change="selected=selected.length===items.length?[]:items.map(i=>i.id)"/>{{selected.length?`${selected.length} selected`:'Select all'}}</label>
        <Button v-if="selected.length" variant="outline" :disabled="busy" @click="restore(selected)">Restore selected</Button>
        <Button v-else variant="ghost" :disabled="busy" @click="empty">Empty recycle bin</Button></div>
      <div class="items px-2 trash-list">
        <div class="list-item" v-for="item in items" :key="item.id"><input type="checkbox" v-model="selected" :value="item.id" :aria-label="`Select ${item.key}`"/><span class="grow" style="overflow-wrap:anywhere">{{item.key}}<span class="item-label">{{new Date(item.deleted).toLocaleString()}}</span></span>
          <span class="flex"><UiAction flat color="primary" label="Restore" :disable="busy" @click="restore([item.id])" /><UiAction color="red" label="Delete forever" :disable="busy" @click="purge(item)" /></span></div>
      </div>
    </template>
    <footer class="actions"><UiAction v-if="cursor" flat label="More" @click="load(cursor)" :disable="busy"/><span class="grow"/><UiAction flat label="Close" data-dismiss/></footer>
  </article></UiModal>
</template>
<script setup lang="ts">
import { api } from "boot/axios";
import { Button } from "components/ui/button";
import { Trash2 } from "lucide-vue-next";
import { messageOf } from "src/appUtils";
import { restoreFiles } from "src/lib/bulk";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { computed, ref } from "vue";
type Item = { id: string; key: string; deleted: string };
const props = defineProps<{ bucket: string }>();
const emit = defineEmits<{ restored: [] }>();
const q = feedback;
const days = computed(() => useMainStore().config.recycleBinDays ?? 30);
const open = ref(false);
const items = ref<Item[]>([]);
const selected = ref<string[]>([]);
const cursor = ref<string | null>(null);
const busy = ref(false);
const url = `/buckets/${props.bucket}/trash`;
async function load(next?: string) {
	busy.value = true;
	try {
		const { data } = await api.get(url, { params: { cursor: next } });
		items.value = next ? [...items.value, ...data.items] : data.items;
		if (!next) selected.value = [];
		cursor.value = data.cursor;
		return true;
	} catch (error) {
		q.notify({
			type: "negative",
			message: `Unable to load the recycle bin: ${messageOf(error)}`,
		});
	} finally {
		busy.value = false;
	}
}
async function show() {
	open.value = !!(await load());
}
function empty() {
	q.dialog({
		title: "Empty the recycle bin",
		message: "All its files are deleted forever.",
	}).onOk(async () => {
		busy.value = true;
		try {
			let more = true;
			while (more) more = (await api.post(url, { empty: true })).data.more;
		} catch (error) {
			q.notify({
				type: "negative",
				message: `Unable to empty it: ${messageOf(error)}`,
			});
		}
		await load();
	});
}
function purge({ id, key }: Item) {
	q.dialog({
		title: "Delete forever",
		message: `"${key}" can't be recovered after this.`,
	}).onOk(async () => {
		busy.value = true;
		try {
			await api.post(url, { id, purge: true });
			items.value = items.value.filter((i) => i.id !== id);
			selected.value = selected.value.filter((i) => i !== id);
		} catch (error) {
			q.notify({
				type: "negative",
				message: `Delete failed: ${messageOf(error)}`,
			});
		} finally {
			busy.value = false;
		}
	});
}
async function restore(ids: string[]) {
	busy.value = true;
	await restoreFiles(props.bucket, [...ids]);
	emit("restored");
	await load();
}
</script>
<style scoped>
.trash-tools { display: flex; justify-content: space-between; align-items: center; min-height: 44px; padding: 0 20px 6px; }
.trash-tools label { display: flex; align-items: center; gap: 12px; color: var(--sub); }
.trash-list { max-height: 55dvh; overflow: auto; }
</style>
