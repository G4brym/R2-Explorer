<template>
  <q-btn flat round icon="restore_from_trash" aria-label="Recycle bin" @click="load()" />
  <q-dialog v-model="open"><q-card style="width:600px;max-width:95vw">
    <q-card-section class="text-h6">Recycle bin</q-card-section>
    <q-list separator>
      <q-item v-for="item in items" :key="item.id"><q-item-section style="overflow-wrap:anywhere">{{item.id.slice(37)}}<q-item-label caption>{{new Date(item.deleted).toLocaleString()}}</q-item-label></q-item-section>
        <q-item-section side><q-btn flat color="primary" label="Restore" :disable="busy" @click="restore(item)" /></q-item-section></q-item>
    </q-list>
    <q-card-actions><q-btn v-if="cursor" flat label="More" @click="load(cursor)" :disable="busy"/><q-space/><q-btn flat label="Close" v-close-popup/></q-card-actions>
  </q-card></q-dialog>
</template>
<script setup>
import { api } from "boot/axios";
import { useQuasar } from "quasar";
import { ref } from "vue";
const props = defineProps({ bucket: String });
const emit = defineEmits(["restored"]);
const q = useQuasar();
const open = ref(false);
const items = ref([]);
const cursor = ref(null);
const busy = ref(false);
const url = `/buckets/${props.bucket}/trash`;
async function load(next) {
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
async function restore({ id }) {
	busy.value = true;
	try {
		await api.post(url, { id });
		items.value = items.value.filter((i) => i.id !== id);
		emit("restored");
	} catch (e) {
		q.notify({
			type: "negative",
			message:
				e.response?.status === 409
					? "Name conflict: restore skipped"
					: "Restore failed",
		});
	} finally {
		busy.value = false;
	}
}
</script>
