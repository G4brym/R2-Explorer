<template>
  <button @click="load()"><Trash2/>Recycle bin</button>
  <UiModal v-model="open"><article class="card" style="width:600px;max-width:95vw">
    <section class="section"><h2>Recycle bin</h2><p class="muted">Files are deleted forever after {{days}} days.</p></section>
    <p v-if="!items.length" class="section muted">The recycle bin is empty</p>
    <div class="items px-2" separator>
      <div class="list-item" v-for="item in items" :key="item.id"><span style="overflow-wrap:anywhere">{{item.key}}<span class="item-label">{{new Date(item.deleted).toLocaleString()}}</span></span>
        <span><UiAction flat color="primary" label="Restore" :disable="busy" @click="restore(item)" /><UiAction color="red" label="Delete forever" :disable="busy" @click="purge(item)" /></span></div>
    </div>
    <footer class="actions"><UiAction v-if="cursor" flat label="More" @click="load(cursor)" :disable="busy"/><span class="grow"/><UiAction flat label="Close" data-dismiss/></footer>
  </article></UiModal>
</template>
<script setup lang="ts">
import { api } from "boot/axios";
import { Trash2 } from "lucide-vue-next";
import { statusOf } from "src/appUtils";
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
const cursor = ref<string | null>(null);
const busy = ref(false);
const url = `/buckets/${props.bucket}/trash`;
async function load(next?: string) {
	busy.value = true;
	try {
		const { data } = await api.get(url, { params: { cursor: next } });
		items.value = next ? [...items.value, ...data.items] : data.items;
		cursor.value = data.cursor;
		open.value = true;
	} catch {
		q.notify({ type: "negative", message: "Unable to load recycle bin" });
	} finally {
		busy.value = false;
	}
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
		} catch {
			q.notify({ type: "negative", message: "Delete failed" });
		} finally {
			busy.value = false;
		}
	});
}
async function restore({ id }: Item) {
	busy.value = true;
	try {
		await api.post(url, { id });
		items.value = items.value.filter((i) => i.id !== id);
		emit("restored");
	} catch (e) {
		q.notify({
			type: "negative",
			message:
				statusOf(e) === 409
					? "Name conflict: restore skipped"
					: "Restore failed",
		});
	} finally {
		busy.value = false;
	}
}
</script>
