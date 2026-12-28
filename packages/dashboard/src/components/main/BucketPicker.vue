<template><select aria-label="Bucket" :value="selectedBucket" @change="changeBucket(($event.target as HTMLSelectElement).value)"><option v-for="bucket of mainStore.buckets" :key="bucket.name">{{bucket.name}}</option></select></template>
<script lang="ts">
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "BucketPicker",
	methods: {
		changeBucket: function (bucket: string) {
			this.$router.push({
				name: `${this.selectedApp}-home`,
				params: { bucket: bucket },
			});
		},
	},
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
		selectedApp: function () {
			return String(this.$route.name ?? "files").split("-")[0];
		},
	},
	setup() {
		const mainStore = useMainStore();

		return {
			mainStore,
		};
	},
});
</script>
