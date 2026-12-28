<template><section class="browser"><header class="page-title mb-5"><h1>Inbox</h1><UiAction icon="refresh" label="Refresh" :loading="loading" @click="fetchFiles"/></header>
<div class="skeleton" v-if="loading"/><table class="file-table mailbox" v-else><thead><tr><th>Sender</th><th>Subject</th><th>Received</th></tr></thead><tbody>
<tr v-for="row in rows" :key="row.key" tabindex="0" :class="rowClass({row})" @click="rowClick($event,row)" @keydown.enter="rowClick($event,row)"><td class="email-sender">{{row.sender}}</td><td class="email-subject">{{row.subject}} <UiIcon v-if="row.has_attachments" name="attachment"/></td><td>{{row.lastModified}}</td></tr></tbody></table>
<p v-if="!loading&&!rows.length" class="empty">This bucket doesn't have Emails</p><button v-if="!loading&&hasMorePages" @click="more">Load more emails</button></section></template>
<script>
import { api } from "boot/axios";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";
import { apiHandler, encode, timeSince } from "../../appUtils";

export default defineComponent({
	name: "EmailFolderPage",
	data: () => ({
		timeInterval: null,
		indexCursors: null,
		loading: false,
		page: 0,
		hasMorePages: true,
		rows: [],
	}),
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
		selectedFolder: () => "inbox",
	},
	watch: {
		selectedBucket(newVal) {
			this.fetchFiles();
		},
	},
	methods: {
		async more() {
			this.loading = true;
			try {
				await this.loadNextPage(++this.page, () => {});
				this.hasMorePages = this.page + 1 < this.indexCursors.length;
			} finally {
				this.loading = false;
			}
		},
		rowClass: (prop) =>
			prop.row.customMetadata.read === "true" ? "email-read" : "email-unread",
		rowClick: function (evt, row, index) {
			const file = row.key.replace(/^.*[\\/]/, "");
			// const folder = row.key.replace(file, '')

			this.$router.push({
				name: "email-file",
				params: {
					bucket: this.selectedBucket,
					folder: this.selectedFolder,
					file: encode(file),
				},
			});
		},
		createOrUpdateIndex: async function (currentIndex) {
			let truncated = true;

			// fallback when there's no previous index
			let cursor = null;
			let pageNum = 0;
			let indexData = {
				version: 1,
				cursors: [],
			};

			if (currentIndex) {
				// There is a previous index
				indexData = currentIndex;
				if (currentIndex.cursors.length > 0) {
					// Pop last page, as its going to be updated
					const lastPage = currentIndex.cursors.pop();
					pageNum = lastPage.page;
					cursor = lastPage.cursor;
				}
			}

			while (truncated) {
				console.log(`Updating index page ${pageNum}`);
				const response = await api.get(
					`/buckets/${this.selectedBucket}?include=customMetadata&include=httpMetadata`,
					{
						params: {
							delimiter: "/",
							prefix: encode(`.r2-explorer/emails/${this.selectedFolder}/`),
							cursor: cursor,
						},
					},
				);

				indexData.cursors.push({
					page: pageNum,
					cursor: cursor,
					items: response.data.objects.length,
				});

				// update cursor for next page
				cursor = response.data.cursor;
				truncated = response.data.truncated;
				pageNum++;
			}

			return indexData;
		},
		getOrCreateIndex: async function () {
			const indexKey = `.r2-explorer/emails/index-${this.selectedFolder}.json`;
			const fileData = await apiHandler
				.downloadFile(this.selectedBucket, indexKey, {})
				.then((obj) => obj.data)
				.catch((obj) => null);

			const updatedIndex = await this.createOrUpdateIndex(fileData);

			const blob = new Blob([JSON.stringify(updatedIndex)], {
				type: "application/json",
			});
			try {
				await apiHandler.uploadObjects(blob, indexKey, this.selectedBucket);
			} catch (e) {}

			return updatedIndex;
		},
		loadNextPage: async function (index, done) {
			const page = this.indexCursors[index];

			if (page) {
				await this.loadIndexPage(page);
			} else {
				// No more pages to load

				this.hasMorePages = false;
			}

			done();
		},
		fetchFiles: async function () {
			this.loading = true;
			this.rows = [];

			const indexData = await this.getOrCreateIndex();

			this.indexCursors = indexData.cursors.reverse();

			await this.loadNextPage(0, () => {});
			this.page = 0;
			this.hasMorePages = this.indexCursors.length > 1;

			this.loading = false;
		},
		loadIndexPage: async function (page) {
			const response = await apiHandler.listObjects(
				this.selectedBucket,
				`.r2-explorer/emails/${this.selectedFolder}/`,
				"/",
				page.cursor,
			);

			if (response.data.objects) {
				const files = response.data.objects
					.filter((obj) => {
						return !obj.key.endsWith("/"); // Remove selected folder
					})
					.map((obj) => {
						const date = new Date(
							Number.parseInt(obj.customMetadata.timestamp),
						);

						return {
							...obj,
							sender:
								obj.customMetadata.from_name || obj.customMetadata.from_address,
							subject: obj.customMetadata.subject,
							has_attachments: obj.customMetadata.has_attachments === "true",
							read: obj.customMetadata.read,
							lastModified: timeSince(date),
							timestamp: Number.parseInt(obj.customMetadata.timestamp),
						};
					});

				for (const f of files.reverse()) {
					this.rows.push(f);
				}
			}
		},
	},
	unmounted() {
		clearInterval(this.timeInterval);
		this.timeInterval = null;
	},
	mounted() {
		this.timeInterval = setInterval(() => {
			this.fetchFiles();
		}, 300000); // 5 minutes
	},
	created() {
		this.fetchFiles();
	},
	setup() {
		return {
			mainStore: useMainStore(),
		};
	},
});
</script>
