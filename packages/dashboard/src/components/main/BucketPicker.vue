<template><select aria-label="Bucket" :value="selectedBucket" @change="changeBucket($event.target.value)"><option v-for="bucket of mainStore.buckets" :key="bucket.name">{{bucket.name}}</option></select></template>
<script>
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "BucketPicker",
	methods: {
		changeBucket: function (bucket) {
			this.$router.push({
				name: `${this.selectedApp}-home`,
				params: { bucket: bucket },
			});
		},
	},
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
		selectedApp: function () {
			return this.$route.name?.split("-")[0] || "files";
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
