<template>
  <template v-if="data">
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
		data: null as string[] | null,
	}),
	mounted() {
		const parsedData = new Uint8Array(this.filedata);
		const decompressed = fflate.decompressSync(parsedData);

		const origText = fflate.strFromU8(decompressed);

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
