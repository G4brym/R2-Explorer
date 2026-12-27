<template>
  <q-page class="">
    <div class="q-pa-md" ref="pageContainer" @scroll="handleScroll" style="height: 100vh; overflow-y: auto;">
      <div class="flex items-center q-mb-sm">
        <RecycleBin v-if="mainStore.config?.recycleBin && mainStore.isAdmin(selectedBucket) && !mainStore.apiReadonly" :key="selectedBucket" :bucket="selectedBucket" @restored="resetAndFetchFiles" />
        <q-breadcrumbs class="col">
          <q-breadcrumbs-el style="cursor: pointer" v-for="obj in breadcrumbs" :key="obj.name" :label="obj.name" @click="breadcrumbsClick(obj)" />
        </q-breadcrumbs>
        <q-btn flat round :icon="grid?'view_list':'grid_view'" :aria-label="grid?'List view':'Grid view'" @click="toggleGrid" />
        <q-btn flat round icon="tune" aria-label="Search filters" :color="advanced?'primary':undefined" @click="advanced=!advanced;clearSearch()" />
        <q-input
          dense
          outlined
          v-model="searchQuery"
          :placeholder="advanced?'Search anywhere...':'Search by prefix...'"
          clearable
          class="q-mr-sm"
          style="width: 200px"
          @keyup.enter="handleSearch"
          @clear="clearSearch"
        >
          <template v-slot:prepend>
            <q-icon name="search" class="cursor-pointer" @click="handleSearch" />
          </template>
        </q-input>
        <q-btn
          flat
          dense
          icon="link"
          color="primary"
          v-if="mainStore.isAdmin(selectedBucket)" label="Manage Shares"
          @click="$refs.shareFile.openManageShares()"
        >
          <q-tooltip>View and manage all share links</q-tooltip>
        </q-btn>
      </div>

      <div v-if="advanced" class="row q-gutter-sm items-center q-mb-md">
        <q-input outlined dense v-model="filters.extension" label="Extension" style="width:120px"/>
        <q-input v-for="(label,key) in {min:'Min bytes',max:'Max bytes'}" :key="key" outlined dense type="number" min="0" v-model="filters[key]" :label="label" style="width:130px"/>
        <q-input outlined dense stack-label type="date" label="From" v-model="filters.from" />
        <q-input outlined dense stack-label type="date" label="Until" v-model="filters.until" />
        <q-checkbox v-model="filters.recursive" label="Subfolders" />
        <q-btn flat label="Apply filters" color="primary" @click="handleSearch" />
      </div>
      <drag-and-drop ref="uploader">

        <div v-if="selection.length" class="row items-center q-gutter-sm q-mb-sm" role="toolbar" aria-label="Selected items">
          <strong>{{selection.length}} selected</strong>
          <DownloadZip :bucket="selectedBucket" :rows="selection" />
          <template v-if="selection.every(row=>mainStore.canWrite(selectedBucket,row.key))">
            <q-btn v-for="action in ['Copy','Move','Delete']" :key="action" flat dense :color="action==='Delete'?'negative':'primary'" :label="action" :disable="working" @click="batch(action)" />
          </template>
          <q-btn flat dense label="Clear selection" @click="selection=[]" />
        </div>
        <q-table
          ref="table"
          :grid="grid"
          :rows="rows"
          :columns="columns"
          row-key="key"
          selection="multiple"
          v-model:selected="selection"
          @selection="rememberSelection"
          :loading="loading"
          :hide-pagination="true"
          :rows-per-page-options="[0]"
          column-sort-order="da"
          :flat="true"
          table-class="file-list"
          @row-dblclick="openRowClick"
          @row-click="openRowDlbClick"
        >

          <template #item="prop">
            <div class="q-pa-xs col-6 col-sm-4 col-md-3 col-xl-2">
              <q-card flat bordered tabindex="0" class="file-tile cursor-pointer" :class="{'text-primary':prop.selected}" @keydown.self="tileKey($event,prop.row)" @dblclick="openObject(prop.row)" @click="openRowDlbClick($event,prop.row)">
                <MediaTile :key="prop.row.key+prop.row.timestamp" :bucket="selectedBucket" :row="prop.row" />
                <div class="row items-center no-wrap">
                  <q-checkbox v-model="prop.selected" :aria-label="'Select '+prop.row.name" />
                  <div class="col ellipsis" :title="prop.row.name">{{prop.row.name}}</div>
                  <q-btn round flat icon="more_vert" aria-label="Actions" @click.stop><q-menu><FileContextMenu :prop="prop" @openObject="openObject" @deleteObject="$refs.options.deleteObject" @renameObject="$refs.options.renameObject" @duplicateObject="$refs.options.duplicateObject" @updateMetadataObject="$refs.options.updateMetadataObject" @createShareLink="$refs.shareFile.openCreateShare" /></q-menu></q-btn>
                </div>
                <q-menu context-menu touch-position><FileContextMenu :prop="prop" @openObject="openObject" @deleteObject="$refs.options.deleteObject" @renameObject="$refs.options.renameObject" @duplicateObject="$refs.options.duplicateObject" @updateMetadataObject="$refs.options.updateMetadataObject" @createShareLink="$refs.shareFile.openCreateShare" /></q-menu>
              </q-card>
            </div>
          </template>
          <template v-slot:loading>
              <div class="full-width q-my-lg">
                  <h6 class="flex items-center justify-center">
                      <q-spinner
                              color="primary"
                              size="xl"
                      />
                  </h6>
              </div>
          </template>

          <template v-slot:no-data>
            <div class="full-width q-my-lg" v-if="!loading">
              <h6 class="flex items-center justify-center"><q-icon name="folder" color="orange" size="lg" />{{ advanced ? (hasMore?'No matches on this page':'No matches') : 'This folder is empty' }}</h6>
            </div>
          </template>

          <template v-slot:body-cell-name="prop">
            <td class="flex" style="align-items: center">
              <q-icon :name="prop.row.icon" size="sm" :color="prop.row.color" class="q-mr-xs" />
              {{prop.row.name}}
            </td>
          </template>

          <template v-slot:body-cell="prop">
            <q-td :props="prop">
              {{prop.value}}
            </q-td>
            <q-menu
              touch-position
              context-menu
            >
              <FileContextMenu :prop="prop" @openObject="openObject" @deleteObject="$refs.options.deleteObject" @renameObject="$refs.options.renameObject" @duplicateObject="$refs.options.duplicateObject" @updateMetadataObject="$refs.options.updateMetadataObject" @createShareLink="$refs.shareFile.openCreateShare" />
            </q-menu>
          </template>

          <template v-slot:body-cell-options="prop">
            <td class="text-right">
              <q-btn round flat icon="more_vert" size="sm">
                <q-menu>
                  <FileContextMenu :prop="prop" @openObject="openObject" @deleteObject="$refs.options.deleteObject" @renameObject="$refs.options.renameObject" @duplicateObject="$refs.options.duplicateObject" @updateMetadataObject="$refs.options.updateMetadataObject" @createShareLink="$refs.shareFile.openCreateShare" />
                </q-menu>
              </q-btn>
            </td>
          </template>
        </q-table>

        <q-btn v-if="hasMore && !loading && !loadingMore" label="Load next page" @click="loadMoreFiles" />
        <div v-if="loadingMore" class="q-pa-md text-center">
          <q-spinner color="primary" size="md" />
          <div class="q-mt-sm text-grey">Loading more files...</div>
        </div>

        <div v-if="!hasMore && rows.length > 0 && !loading" class="q-pa-md text-center text-grey">
          No more files to load
        </div>

      </drag-and-drop>

    </div>
  </q-page>

  <file-preview ref="preview"/>
  <file-options ref="options" />
  <share-file ref="shareFile" />
</template>

<script>
import { api } from "boot/axios";
import DownloadZip from "components/files/DownloadZip.vue";
import FileOptions from "components/files/FileOptions.vue";
import MediaTile from "components/files/MediaTile.vue";
import RecycleBin from "components/files/RecycleBin.vue";
import ShareFile from "components/files/ShareFile.vue";
import FilePreview from "components/preview/FilePreview.vue";
import DragAndDrop from "components/utils/DragAndDrop.vue";
import FileContextMenu from "pages/files/FileContextMenu.vue";
import { useQuasar } from "quasar";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";
import {
	ROOT_FOLDER,
	apiHandler,
	decode,
	encode,
	mapFile,
} from "../../appUtils";

export default defineComponent({
	name: "FilesIndexPage",
	components: {
		MediaTile,
		DownloadZip,
		RecycleBin,
		FileContextMenu,
		FileOptions,
		DragAndDrop,
		FilePreview,
		ShareFile,
	},
	data: () => ({
		grid: false,
		selection: [],
		anchor: null,
		working: false,
		loading: false,
		loadingMore: false,
		rows: [],
		cursor: null,
		hasMore: true,
		advanced: false,
		generation: 0,
		filters: { recursive: true },
		criteria: null,
		searchQuery: "",
		columns: [
			{
				name: "name",
				required: true,
				label: "Name",
				align: "left",
				field: "name",
				sortable: true,
				sort: (a, b, rowA, rowB) => {
					if (rowA.type === "folder") {
						if (rowB.type === "folder") {
							// both are folders
							return a.localeCompare(b);
						}
						// only first is folder
						return 1;
					}
					if (rowB.type === "folder") {
						// only second is folder
						return -1;
					}
					// none is folder
					return a.localeCompare(b);
				},
			},
			{
				name: "lastModified",
				required: true,
				label: "Last Modified",
				align: "left",
				field: "lastModified",
				sortable: true,
				sort: (a, b, rowA, rowB) => {
					return rowA.timestamp - rowB.timestamp;
				},
			},
			{
				name: "size",
				required: true,
				label: "Size",
				align: "left",
				field: "size",
				sortable: true,
				sort: (a, b, rowA, rowB) => {
					return rowA.sizeRaw - rowB.sizeRaw;
				},
			},
			{
				name: "options",
				label: "",
				sortable: false,
			},
		],
	}),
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
		searchPrefix: function () {
			return this.selectedFolder + this.searchQuery;
		},
		breadcrumbs: function () {
			if (this.selectedFolder) {
				return [
					{
						name: this.selectedBucket,
						path: "/",
					},
					...this.selectedFolder
						.split("/")
						.filter((obj) => obj !== "")
						.map((item, index, arr) => {
							return {
								name: item,
								path: `${arr
									.slice(0, index + 1)
									.join("/")
									.replace("Home/", "")}/`,
							};
						}),
				];
			}
			return [
				{
					name: this.selectedBucket,
					path: "/",
				},
			];
		},
	},
	watch: {
		selectedBucket(newVal) {
			this.searchQuery = "";
			this.resetAndFetchFiles();
		},
		selectedFolder(newVal) {
			this.searchQuery = "";
			this.resetAndFetchFiles();
		},
	},
	methods: {
		toggleGrid() {
			this.grid = !this.grid;
			try {
				localStorage.setItem("r2:grid", String(this.grid));
			} catch {}
		},
		tileKey(event, row) {
			if (event.key === "Enter") return this.openObject(row);
			if (
				!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
			)
				return;
			event.preventDefault();
			const tiles = [
				...this.$refs.pageContainer.querySelectorAll(".file-tile"),
			];
			const columns = tiles.filter(
				(t) =>
					t.getBoundingClientRect().top ===
					tiles[0].getBoundingClientRect().top,
			).length;
			const step = {
				ArrowLeft: -1,
				ArrowRight: 1,
				ArrowUp: -columns,
				ArrowDown: columns,
			}[event.key];
			tiles[tiles.indexOf(event.target) + step]?.focus();
		},
		rememberSelection({ rows }) {
			this.anchor = rows.length === 1 ? rows[0] : null;
		},
		async batch(action) {
			const bucket = this.selectedBucket;
			const rows = [...this.selection];
			const deleting = action === "Delete";
			const answer = await new Promise((resolve) =>
				this.q
					.dialog({
						title: `${action} ${rows.length} selected items?`,
						message: deleting
							? "Includes nested files."
							: "Destination folder from bucket root (leave empty for root)",
						...(deleting ? {} : { prompt: { model: "", type: "text" } }),
						cancel: true,
						persistent: true,
					})
					.onOk((value) => resolve(value ?? ""))
					.onDismiss(() => resolve(null)),
			);
			if (answer === null) return;
			const path = deleting ? "" : answer.replace(/^\/+|\/+$/g, "");
			const prefix = path ? `${path}/` : "";
			if (
				!deleting &&
				rows.some((r) => r.type === "folder" && prefix.startsWith(r.key))
			) {
				this.q.notify({
					type: "negative",
					message: "Choose a destination outside the selected folders",
				});
				return;
			}
			this.working = true;
			let done = 0;
			let skipped = 0;
			try {
				for (const row of rows) {
					const folder = row.type === "folder";
					const objects = folder
						? await apiHandler.fetchFile(bucket, row.key, "")
						: [row];
					if (folder && deleting) objects.push(row);
					const target = prefix + row.name;
					if (folder && !deleting && target !== row.key)
						await apiHandler.createFolder(target, bucket);
					let complete = true;
					for (const obj of objects) {
						if (deleting) await apiHandler.deleteObject(obj.key, bucket);
						else if (
							!(await this.$refs.options.transferFile(
								action === "Move"
									? apiHandler.renameObject
									: apiHandler.copyObject,
								bucket,
								obj.key,
								target + obj.key.slice(row.key.length),
							))
						) {
							skipped++;
							complete = false;
							continue;
						}
						done++;
					}
					if (folder && action === "Move" && complete && target !== row.key)
						await apiHandler.deleteObject(row.key, bucket);
				}
				this.q.notify({
					message: `${action}: ${done} processed, ${skipped} skipped`,
				});
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: `${action} stopped after ${done}: ${error.message}`,
				});
			} finally {
				this.working = false;
				this.resetAndFetchFiles();
			}
		},
		openRowClick: function (evt, row, index) {
			evt.preventDefault();
			this.openObject(row);
		},
		openRowDlbClick: function (evt, row, index) {
			evt.preventDefault();
			if (evt.ctrlKey || evt.metaKey || evt.shiftKey) {
				const rows = this.$refs.table.filteredSortedRows;
				const start = rows.indexOf(this.anchor);
				const end = rows.indexOf(row);
				if (evt.shiftKey && start >= 0 && end >= 0)
					this.selection = rows.slice(
						Math.min(start, end),
						Math.max(start, end) + 1,
					);
				else {
					this.selection = this.selection.some((r) => r.key === row.key)
						? this.selection.filter((r) => r.key !== row.key)
						: [...this.selection, row];
					this.anchor = row;
				}
				return;
			}
			this.$bus.emit("openFileDetails", row);
		},
		breadcrumbsClick: function (obj) {
			this.$router.push({
				name: "files-folder",
				params: { bucket: this.selectedBucket, folder: encode(obj.path) },
			});
		},
		rowClick: function (evt, row) {
			if (row.type === "folder") {
				this.$router.push({
					name: "files-folder",
					params: { bucket: this.selectedBucket, folder: encode(row.key) },
				});
			} else {
				// console.log(row)
				this.$refs.preview.openFile(row);
			}
		},
		openObject: function (row) {
			if (row.type === "folder") {
				this.$router.push({
					name: "files-folder",
					params: { bucket: this.selectedBucket, folder: encode(row.key) },
				});
			} else {
				// console.log(row)
				this.$refs.preview.openFile(row);
			}
		},
		renameObject: function (row) {
			if (row.type === "folder") {
				this.$router.push({
					name: "files-folder",
					params: { bucket: this.selectedBucket, folder: encode(row.key) },
				});
			} else {
				// console.log(row)
				this.$refs.preview.openFile(row);
			}
		},
		resetAndFetchFiles: async function () {
			this.generation++;
			this.loading = false;
			this.loadingMore = false;
			const { from, until, ...filters } = this.filters;
			this.criteria = this.advanced
				? {
						...filters,
						prefix: this.selectedFolder,
						q: this.searchQuery || "",
						after: from ? new Date(`${from}T00:00:00`).getTime() : undefined,
						before: until
							? new Date(`${until}T23:59:59.999`).getTime()
							: undefined,
					}
				: null;
			this.selection = [];
			this.anchor = null;
			this.rows = [];
			this.cursor = null;
			this.hasMore = true;
			await this.fetchFiles();
		},
		handleSearch: function () {
			this.resetAndFetchFiles();
		},
		clearSearch: function () {
			this.searchQuery = "";
			this.resetAndFetchFiles();
		},
		fetchFiles: async function (more = false) {
			if (this.loading || this.loadingMore || !this.hasMore) return;
			const generation = this.generation;
			const flag = more ? "loadingMore" : "loading";
			this[flag] = true;
			try {
				let result;
				if (this.criteria) {
					const { data } = await api.get(
						`/buckets/${this.selectedBucket}/search/files`,
						{ params: { ...this.criteria, cursor: this.cursor } },
					);
					result = {
						...data,
						files: data.objects
							.map((o) => mapFile(o, this.selectedFolder))
							.filter(
								(o) =>
									this.mainStore.showHiddenFiles || !/(^|\/)\./.test(o.name),
							),
					};
				} else
					result = await apiHandler.fetchFilePage(
						this.selectedBucket,
						this.searchPrefix,
						"/",
						this.cursor,
						this.selectedFolder,
					);
				if (generation !== this.generation) return;
				this.rows = more ? [...this.rows, ...result.files] : result.files;
				this.cursor = result.cursor;
				this.hasMore = result.truncated;
			} catch (error) {
				if (generation === this.generation)
					this.q.notify({
						type: "negative",
						message: `Could not list files: ${error.message}`,
					});
			} finally {
				if (generation === this.generation) this[flag] = false;
			}
		},
		loadMoreFiles() {
			return this.fetchFiles(true);
		},
		handleScroll: function (event) {
			const container = this.$refs.pageContainer;
			if (!container || this.loadingMore || !this.hasMore) {
				return;
			}

			const scrollTop = container.scrollTop;
			const scrollHeight = container.scrollHeight;
			const clientHeight = container.clientHeight;

			// Load more when user is within 200px of the bottom
			if (scrollTop + clientHeight >= scrollHeight - 200) {
				this.loadMoreFiles();
			}
		},
		openPreviewFromKey: async function () {
			let key = `${decode(this.$route.params.file)}`;
			if (this.selectedFolder && this.selectedFolder !== ROOT_FOLDER) {
				key = `${this.selectedFolder}${decode(this.$route.params.file)}`;
			}

			const file = await apiHandler.headFile(this.selectedBucket, key);
			this.$refs.preview.openFile(file);
		},
	},
	created() {
		this.resetAndFetchFiles();
	},
	mounted() {
		this.$refs.table.sort("name");
		try {
			this.grid = localStorage.getItem("r2:grid") === "true";
		} catch {}

		this.$bus.on("fetchFiles", this.resetAndFetchFiles);

		if (this.$route.params.file) {
			this.openPreviewFromKey();
		}
	},
	beforeUnmount() {
		this.$bus.off("fetchFiles");
	},
	setup() {
		return {
			mainStore: useMainStore(),
			q: useQuasar(),
		};
	},
});
</script>

<style>
.file-list table , .file-list tbody , .file-list thead {
  width: 100%;
  display: block;
}


.file-list td:nth-of-type(2), .file-list th:nth-of-type(2) {
  overflow-x: hidden;
  white-space: nowrap;
  flex-grow: 1;
  text-overflow: ellipsis;
}

.file-list tr {
  display: flex;
  width: 100%;
  justify-content: center;

}
</style>
