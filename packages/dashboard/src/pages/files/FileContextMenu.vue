<template>
  <div class="items" style="min-width: 100px">
    <button class="list-item" data-dismiss @click="openObject">
      <span>Open</span>
    </button>
    <DownloadZip v-if="prop.row.type === 'folder'" menu :rows="[prop.row]" :bucket="selectedBucket" />
    <button class="list-item" data-dismiss @click="downloadObject" v-if="prop.row.type === 'file'">
      <span>Download</span>
    </button>
    <button class="list-item" data-dismiss @click="renameObject" v-if="writable && prop.row.type === 'file'">
      <span>Rename</span>
    </button>
    <button class="list-item" data-dismiss v-if="writable" @click="duplicateObject">
      <span>Duplicate</span>
    </button>
    <button class="list-item" data-dismiss @click="updateMetadataObject" v-if="writable && prop.row.type === 'file'">
      <span>Update Metadata</span>
    </button>
    <hr />
    <button class="list-item" data-dismiss @click="createShareLink" v-if="writable && mainStore.isAdmin(selectedBucket) && !prop.row.key.startsWith('.r2-explorer/')">
      <span>
        <span class="item-label">Create Share Link</span>

      </span>
    </button>
    <button class="list-item" data-dismiss @click="copyInternalLink">
      <span>
        <span class="item-label">Copy Internal Link</span>

      </span>
    </button>
    <button class="list-item" data-dismiss @click="copyPublicUrl()" v-if="prop.row.type === 'file' && bucketPublicUrl">
      <span>
        <span class="item-label">Copy Public URL</span>

      </span>
    </button>
    <template v-if="prop.row.type === 'file' && bucketPublicUrl">
      <button class="list-item" v-for="format in ['Markdown','HTML']" :key="format" data-dismiss @click="copyPublicUrl(format)"><span>Copy as {{format}}</span></button>
    </template>
    <hr />
    <button class="list-item" data-dismiss v-if="writable" @click="deleteObject">
      <span>Delete</span>
    </button>
  </div>
</template>
<script lang="ts">
import DownloadZip from "components/files/DownloadZip.vue";
import {
	ROOT_FOLDER,
	apiHandler,
	decode,
	encode,
	messageOf,
} from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { publicLink } from "src/publicLink";
import type { Row } from "src/types";
import { useMainStore } from "stores/main-store";
import { type PropType, defineComponent } from "vue";

export default defineComponent({
	name: "FileContextMenu",
	components: { DownloadZip },
	props: {
		prop: { type: Object as PropType<{ row: Row }>, required: true },
	},
	emits: [
		"renameObject",
		"duplicateObject",
		"updateMetadataObject",
		"openObject",
		"deleteObject",
		"createShareLink",
	],
	computed: {
		writable() {
			return this.mainStore.canWrite(this.selectedBucket, this.prop.row.key);
		},
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
		selectedFolder: function () {
			if (
				this.$route.params.folder &&
				this.$route.params.folder !== ROOT_FOLDER
			) {
				return decode(this.$route.params.folder as string);
			}
			return "";
		},
		bucketPublicUrl: function () {
			const bucket = this.mainStore.buckets.find(
				(b) => b.name === this.selectedBucket,
			);
			return bucket?.publicUrl || null;
		},
	},
	methods: {
		renameObject: function () {
			this.$emit("renameObject", this.prop.row);
		},
		duplicateObject: function () {
			this.$emit("duplicateObject", this.prop.row);
		},
		updateMetadataObject: function () {
			this.$emit("updateMetadataObject", this.prop.row);
		},
		openObject: function () {
			this.$emit("openObject", this.prop.row);
		},
		deleteObject: function () {
			this.$emit("deleteObject", this.prop.row);
		},
		createShareLink: function () {
			this.$emit("createShareLink", this.prop.row);
		},
		copyInternalLink: async function () {
			let url: string;
			if (this.prop.row.type === "folder") {
				url =
					window.location.origin +
					this.$router.resolve({
						name: "files-folder",
						params: {
							bucket: this.selectedBucket,
							folder: encode(this.prop.row.key),
						},
					}).href;
			} else {
				url =
					window.location.origin +
					this.$router.resolve({
						name: "files-file",
						params: {
							bucket: this.selectedBucket,
							folder: this.selectedFolder
								? encode(this.selectedFolder)
								: ROOT_FOLDER,
							file: this.prop.row.nameHash,
						},
					}).href;
			}

			try {
				await navigator.clipboard.writeText(url);
				this.q.notify({
					message: "Link to file copied to clipboard!",
					timeout: 5000,
					type: "positive",
				});
			} catch (err) {
				this.q.notify({
					message: `Failed to copy: ${err}`,
					timeout: 5000,
					type: "negative",
				});
			}
		},
		copyPublicUrl: async function (format?: "HTML" | "Markdown") {
			try {
				const url = publicLink(
					this.bucketPublicUrl ?? "",
					this.prop.row.key,
					format,
				);
				await navigator.clipboard.writeText(url);
				this.q.notify({
					message: "Public URL copied to clipboard!",
					timeout: 5000,
					type: "positive",
				});
			} catch (err) {
				this.q.notify({
					message: `Failed to copy: ${err}`,
					timeout: 5000,
					type: "negative",
				});
			}
		},
		downloadObject: async function () {
			try {
				const response = await apiHandler.downloadFile(
					this.selectedBucket,
					this.prop.row.key,
					{ downloadType: "objectUrl" },
				);

				const blob = new Blob([response.data]);
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.download = this.prop.row.name;
				link.href = url;
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				URL.revokeObjectURL(url);
			} catch (err) {
				this.q.notify({
					message: `Download failed: ${messageOf(err)}`,
					timeout: 5000,
					type: "negative",
				});
			}
		},
	},
	setup() {
		return {
			mainStore: useMainStore(),
			q: feedback,
		};
	},
});
</script>
