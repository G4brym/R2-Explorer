<template>
  <p v-if="damaged" class="empty">This file is damaged, or it isn't compressed.</p>
  <template v-else-if="data">
    <pre v-for="(item, index) in data" :key="index" v-text="item"/>
  </template>
</template>

<script lang="ts">
import * as fflate from "fflate";
import { type PropType, defineComponent } from "vue";

export default defineComponent({
	props: {
		filedata: { type: Object as PropType<ArrayBuffer>, required: true },
	},
	data: () => ({
		damaged: false,
		data: null as string[] | null,
	}),
	mounted() {
		const parsedData = new Uint8Array(this.filedata);
		let origText = "";
		try {
			origText = fflate.strFromU8(fflate.decompressSync(parsedData));
		} catch {
			this.damaged = true;
			return;
		}

		this.data = origText.split("\n").map((val) => {
			try {
				return JSON.stringify(JSON.parse(val), null, 2);
			} catch (e) {
				return val;
			}
		});
	},
});
</script>
