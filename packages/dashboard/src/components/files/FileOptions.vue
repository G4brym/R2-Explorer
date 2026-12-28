<template>
  <UiModal v-model="deleteModal" @hide="reset">
    <article class="card">
      <section class="section row column" v-if="row">
        <UiIcon class="mb-4" icon="delete" color="red" text-color="white" />
        <span v-if="row.type === 'folder'" class="ml-2">Are you sure you want to delete the folder <code>{{row.name}}</code>, and
          <code v-if="deleteFolderInnerFilesCount !== null">{{deleteFolderInnerFilesCount}}</code>
          <code v-else><div class="skeleton"/></code>
          files inside, including hidden ones?</span>
        <span v-else class="ml-2">Are you sure you want to delete the file <code>{{row.name}}</code>?</span>
      </section>

      <footer class="actions" align="right">
        <UiAction flat label="Cancel" color="primary" data-dismiss />
        <UiAction flat label="Delete" :disable="row?.type==='folder' && deleteFolderInnerFilesCount===null" color="red" :loading="loading" @click="deleteConfirm" />
      </footer>
    </article>
  </UiModal>

  <UiModal v-model="renameModal" @hide="reset">
    <article class="card" style="width: 460px;">
      <section class="section row column" v-if="row">
        <UiIcon class="mb-4" icon="edit" color="orange" text-color="white" />
        <UiField v-model="renameInput" label="File name" />
      </section>

      <footer class="actions" align="right">
        <UiAction flat label="Cancel" color="primary" data-dismiss />
        <UiAction flat label="Rename" color="orange" :loading="loading" @click="renameConfirm" />
      </footer>
    </article>
  </UiModal>

  <UiModal v-model="updateMetadataModal" @hide="reset">
    <article class="card" style="width: 460px;">
      <section class="section row column" v-if="row">
        <h6 class="mt-0 mb-2 flex">HTTP Metadata <UiAction class="mr-0 ml-auto" round size="sm" color="primary" icon="add" @click="updateHttpMetadata.push({key: '', value: ''})" /></h6>
        <div class="flex row" v-for="(val, index) in updateHttpMetadata" :key="index">
          <div>
            <UiField v-model="updateHttpMetadata[index].key" label="Key" />
          </div>
          <div>
            <UiField v-model="updateHttpMetadata[index].value" label="Value" />
          </div>
          <div class="flex">
            <UiAction class="my-auto" round size="sm" color="orange" icon="remove" @click="updateHttpMetadata.splice(index, 1)" />
          </div>
        </div>

        <h6 class="mt-8 mb-2 flex">Custom Metadata <UiAction class="mr-0 ml-auto" round size="sm" color="primary" icon="add" @click="updateCustomMetadata.push({key: '', value: ''})" /></h6>
        <div class="flex row" v-for="(val, index) in updateCustomMetadata" :key="index">
          <div>
            <UiField v-model="updateCustomMetadata[index].key" label="Key" />
          </div>
          <div>
            <UiField v-model="updateCustomMetadata[index].value" label="Value" />
          </div>
          <div class="flex">
            <UiAction class="my-auto" round size="sm" color="orange" icon="remove" @click="updateCustomMetadata.splice(index, 1)" />
          </div>
        </div>

      </section>

      <footer class="actions" align="right">
        <UiAction flat label="Cancel" color="primary" data-dismiss />
        <UiAction flat label="Update Metadata" color="orange" :loading="loading" @click="updateConfirm" />
      </footer>
    </article>
  </UiModal>
</template>

<script>
import { ROOT_FOLDER, apiHandler, decode, encode } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "FileOptions",
	data: () => ({
		row: null,
		deleteFolderContents: [],
		deleteModal: false,
		// Bucket of `row`, the route can change while a popup is open
		bucket: null,
		request: 0,
		renameModal: false,
		updateMetadataModal: false,
		deleteFolderInnerFilesCount: null,
		renameInput: "",
		updateCustomMetadata: [],
		updateHttpMetadata: [],
		loading: false,
	}),
	methods: {
		deleteObject: async function (row) {
			this.reset();
			const request = this.request;
			const bucket = this.selectedBucket;
			this.bucket = bucket;
			this.deleteModal = true;
			this.row = row;
			if (row.type !== "folder") return;
			try {
				const contents = await apiHandler.listFolder(bucket, row.key);
				// Closed or opened for something else in the meantime
				if (request !== this.request) return;
				this.deleteFolderContents = contents;
				this.deleteFolderInnerFilesCount = contents.length;
			} catch (error) {
				if (request !== this.request) return;
				this.reset();
				this.q.notify({
					type: "negative",
					message: `Could not list ${row.name}: ${error.message}`,
				});
			}
		},
		renameObject: async function (row) {
			this.reset();
			this.renameModal = true;
			this.bucket = this.selectedBucket;
			this.row = row;
			// `name` can be a path in search results, favorites and recent files
			this.renameInput = row.key.split("/").pop();
		},
		updateMetadataObject: async function (row) {
			this.reset();
			const request = this.request;
			this.updateMetadataModal = true;
			this.bucket = this.selectedBucket;
			this.row = row;
			this.loading = true;
			try {
				// Not every listing includes the metadata, and saving replaces it
				const current = await apiHandler.headFile(this.bucket, row.key);
				if (request !== this.request) return;
				this.fillMetadata(current);
				this.loading = false;
			} catch (error) {
				if (request !== this.request) return;
				this.reset();
				this.q.notify({
					type: "negative",
					message: `Could not load the metadata: ${error.message}`,
				});
			}
		},
		fillMetadata: function (row) {
			if (row.httpMetadata) {
				this.updateHttpMetadata = Object.entries(row.httpMetadata).map(
					([key, value]) => {
						return { key: key, value: value };
					},
				);
			}
			if (row.customMetadata) {
				this.updateCustomMetadata = Object.entries(row.customMetadata).map(
					([key, value]) => {
						return { key: key, value: value };
					},
				);
			}
		},
		generateCopyName: (key, isFolder) => {
			if (isFolder) {
				const base = key.replace(/\/$/, "");
				return `${base} (copy)/`;
			}
			const lastDot = key.lastIndexOf(".");
			const lastSlash = key.lastIndexOf("/");
			if (lastDot > lastSlash + 1) {
				return `${key.substring(0, lastDot)} (copy)${key.substring(lastDot)}`;
			}
			return `${key} (copy)`;
		},
		duplicateObject: async function (row) {
			// The user can navigate to another bucket while this runs
			const bucket = this.selectedBucket;
			if (row.type === "folder") {
				const sourcePrefix = row.key;
				const destPrefix = this.generateCopyName(sourcePrefix, true);

				const notif = this.q.notify({
					group: false,
					spinner: true,
					message: "Duplicating folder...",
					caption: "0%",
					timeout: 0,
				});

				let skipped = 0;
				try {
					const contents = await apiHandler.listFolder(bucket, sourcePrefix);
					await apiHandler.createFolder(destPrefix, bucket);
					for (const [i, { key }] of contents.entries()) {
						const copied = await this.transferFile(
							apiHandler.copyObject,
							bucket,
							key,
							destPrefix + key.slice(sourcePrefix.length),
						);
						if (!copied) skipped++;
						notif({
							caption: `${Math.floor((i * 100) / contents.length)}%`,
						});
					}
				} catch (error) {
					notif({
						type: "negative",
						spinner: false,
						caption: "",
						message: `Could not duplicate the folder: ${error.message}`,
						timeout: 5000,
					});
					this.$bus.emit("fetchFiles");
					return;
				}

				notif({
					icon: "done",
					spinner: false,
					caption: skipped ? `${skipped} files skipped` : "100%",
					message: "Folder duplicated!",
					timeout: 2500,
				});
			} else {
				const destKey = this.generateCopyName(row.key, false);
				if (
					!(await this.transferFile(
						apiHandler.copyObject,
						bucket,
						row.key,
						destKey,
					))
				)
					return;
				this.q.notify({
					group: false,
					icon: "done",
					spinner: false,
					message: "File duplicated!",
					timeout: 2500,
				});
			}

			this.$bus.emit("fetchFiles");
		},
		async transferFile(action, bucket, key, target) {
			if (key === target) return false;
			let replace = false;
			for (;;) {
				try {
					await action(bucket, key, target, replace);
					return true;
				} catch (error) {
					if (
						error.response?.status !== 409 ||
						error.response?.data !== "Destination already exists"
					) {
						this.q.notify({
							type: "negative",
							message: `Could not transfer ${key}: ${error.message}`,
						});
						return false;
					}
					const choice = await new Promise((resolve) =>
						this.q
							.dialog({
								title: "Name conflict",
								message: `${target} already exists`,
								options: {
									type: "radio",
									model: "skip",
									items: [
										{ label: "Skip", value: "skip" },
										{ label: "Keep both", value: "keep" },
										{ label: "Replace", value: "replace" },
									],
								},
								cancel: true,
							})
							.onOk(resolve)
							.onDismiss(() => resolve("skip")),
					);
					if (choice === "skip") return false;
					replace = choice === "replace";
					if (!replace) target = this.generateCopyName(target, false);
				}
			}
		},
		renameConfirm: async function () {
			if (this.renameInput.replace(/^\/+/, "").length === 0) {
				return;
			}

			const request = this.request;
			this.loading = true;
			const renamed = await this.transferFile(
				apiHandler.renameObject,
				this.bucket,
				this.row.key,
				this.row.key
					.split("/")
					.slice(0, -1)
					.concat(this.renameInput.replace(/^\/+/, ""))
					.join("/"),
			);

			this.$bus.emit("fetchFiles");
			// Closed or opened for something else in the meantime
			if (request === this.request) this.reset();
			if (!renamed) return;
			this.q.notify({
				group: false,
				icon: "done", // we add an icon
				spinner: false, // we reset the spinner setting so the icon can be displayed
				message: "File renamed!",
				timeout: 2500, // we will timeout it in 2.5s
			});
		},
		updateConfirm: async function () {
			const request = this.request;
			const entries = (list) =>
				Object.fromEntries(list.map(({ key, value }) => [key, value]));
			this.loading = true;
			try {
				await apiHandler.updateMetadata(
					this.bucket,
					this.row.key,
					entries(this.updateCustomMetadata),
					entries(this.updateHttpMetadata),
				);
			} catch (error) {
				if (request === this.request) this.loading = false;
				this.q.notify({
					type: "negative",
					message: `Could not save the metadata: ${error.message}`,
				});
				return;
			}
			this.$bus.emit("fetchFiles");
			if (request === this.request) this.reset();
			this.q.notify({
				group: false,
				icon: "done", // we add an icon
				spinner: false, // we reset the spinner setting so the icon can be displayed
				message: "File Updated!",
				timeout: 2500, // we will timeout it in 2.5s
			});
		},
		deleteConfirm: async function () {
			// Closing the popup resets the properties
			const bucket = this.bucket;
			const row = this.row;
			const folder = row.type === "folder";
			if (folder && this.deleteFolderInnerFilesCount === null) return;
			const keys = [
				...this.deleteFolderContents.map(({ key }) => key),
				row.key,
			];
			this.reset();

			const notif = this.q.notify({
				group: false,
				spinner: true,
				message: folder ? "Deleting files..." : "Deleting file...",
				caption: folder ? "0%" : "",
				timeout: 0,
			});
			try {
				for (const [i, key] of keys.entries()) {
					await apiHandler.deleteObject(key, bucket);
					if (folder)
						notif({ caption: `${Math.floor((i * 100) / keys.length)}%` });
				}
				notif({
					icon: "done",
					spinner: false,
					caption: folder ? "100%" : "",
					message: folder ? "Folder deleted!" : "File deleted!",
					timeout: 2500,
				});
			} catch (error) {
				notif({
					type: "negative",
					spinner: false,
					caption: "",
					message: `Could not delete ${row.name}: ${error.message}`,
					timeout: 5000,
				});
			}
			this.$bus.emit("fetchFiles");
		},
		reset: function () {
			this.request++;
			this.loading = false;
			this.deleteModal = false;
			this.renameModal = false;
			this.updateMetadataModal = false;
			this.renameInput = "";
			this.updateCustomMetadata = [];
			this.updateHttpMetadata = [];
			this.row = null;
			this.bucket = null;
			this.deleteFolderInnerFilesCount = null;
			this.deleteFolderContents = [];
		},
	},
	watch: {
		// The open popup is about a file that is no longer on screen
		selectedBucket: function () {
			this.reset();
		},
	},
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
		selectedFolder: function () {
			if (
				this.$route.params.folder &&
				this.$route.params.folder !== ROOT_FOLDER
			) {
				return decode(this.$route.params.folder);
			}
			return "";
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
