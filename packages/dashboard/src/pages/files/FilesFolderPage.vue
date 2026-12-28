<template>
  <div ref="pageContainer" class="browser" @scroll="handleScroll" @click="menu=null">
    <StorageView v-if="view==='storage'" :key="selectedBucket" :bucket="selectedBucket" :hidden="mainStore.showHiddenFiles" @open="openObject"/>
    <template v-else>
    <header class="page-title">
      <div class="title-area"><nav class="breadcrumbs" aria-label="Breadcrumbs"><template v-for="(obj,i) in breadcrumbs" :key="obj.path"><ChevronRight v-if="i"/><button @click="breadcrumbsClick(obj)">{{obj.name}}</button></template></nav>
        <h1>{{view==='recent'?'Recent':view==='favorites'?'Favorites':selectedFolder?breadcrumbs.at(-1)?.name:'All files'}}</h1></div>
      <div class="flex gap-2"><Button v-if="mainStore.isAdmin(selectedBucket)" variant="outline" aria-label="Manage Shares" @click="shares"><Link2/><span class="desktop-only">Manage Shares</span></Button>
        <Button v-if="mainStore.canWrite(selectedBucket,selectedFolder)" @click="$bus.emit('openFilesUploader')"><Upload/>Upload</Button></div>
    </header>
    <div class="tools">
      <form class="search" @submit.prevent="handleSearch"><button aria-label="Search"><Search/></button><input ref="search" type="text" v-model="searchQuery" :placeholder="advanced?'Search anywhere...':view?'Filter files...':'Search by prefix...'" aria-label="Search files"/><button v-if="searchQuery" type="button" @click="clearSearch" aria-label="Clear search"><X/></button><kbd v-else>/</kbd></form>
      <button v-if="!view" class="icon-btn" aria-label="Search filters" :aria-pressed="advanced" @click="advanced=!advanced;clearSearch()"><SlidersHorizontal/></button>
      <div class="grow"/><button v-if="!grid" class="icon-btn" aria-label="Manage columns" @click="columnsOpen=true"><Columns3/></button>
      <div class="switcher"><button class="icon-btn" aria-label="List view" :aria-pressed="!grid" @click="grid&&toggleGrid()"><List/></button><button class="icon-btn" aria-label="Grid view" :aria-pressed="grid" @click="!grid&&toggleGrid()"><LayoutGrid/></button></div>
    </div>
    <form v-if="advanced" class="filters" @submit.prevent="handleSearch">
      <UiField v-model="filters.extension" label="Extension"/><UiField type="number" min="0" v-model="filters.min" label="Min bytes"/><UiField type="number" min="0" v-model="filters.max" label="Max bytes"/>
      <UiField type="date" label="From" v-model="filters.from"/><UiField type="date" label="Until" v-model="filters.until"/>
      <label class="flex gap-2 items-center"><input type="checkbox" v-model="filters.recursive"/>Subfolders</label><Button>Apply filters</Button>
    </form>
    </template>
    <drag-and-drop ref="uploader">
      <template v-if="view!=='storage'">
      <div v-if="selection.length" class="batch" role="toolbar" aria-label="Selected items"><strong>{{selection.length}} selected</strong>
        <DownloadZip :bucket="selectedBucket" :rows="selection"/>
        <template v-if="selection.every(row=>mainStore.canWrite(selectedBucket,row.key))"><Button v-for="action in ['Copy','Move','Delete']" :key="action" :variant="action==='Delete'?'destructive':'ghost'" :disabled="working" @click="batch(action)">{{action}}</Button></template>
        <button class="icon-btn ml-auto" aria-label="Clear selection" @click="selection=[]"><X/></button></div>
      <BrowserRows ref="table" :key="view" :recent="view==='recent'" :rows="displayRows" :bucket="selectedBucket" :selection="selection" :grid="grid" :loading="loading" :favorites="favorites" :modified="settings.modified" :size="settings.size" @open="openObject" @choose="chooseRow" @select="checkRow" @star="star" @menu="showMenu" @tile-key="tileKey" @all="selectAll" @move="moveDrop">
        <div class="empty"><FolderOpen/><h2>{{view==='favorites'?'No favorites yet':view==='recent'?'No recent files':advanced||searchQuery?'No matches':'This folder is empty'}}</h2><p>{{view==='favorites'?'Star a file or folder to find it here.':view==='recent'?'Files you open appear here.':advanced||searchQuery?'Try a different query or check the next page.':mainStore.canWrite(selectedBucket,selectedFolder)?'Drag files here or use Upload.':''}}</p></div>
      </BrowserRows>
      <div v-if="loadingMore" class="skeleton"/><div v-if="!loading" class="summary"><span>{{displayRows.length}} {{displayRows.length===1?'item':'items'}}</span><button v-if="hasMore&&!loadingMore" @click="loadMoreFiles">Load next page</button><span class="desktop-only">Double-click to open · Space to preview</span></div>
      </template>
    </drag-and-drop>
    <Teleport to="body"><template v-if="menu"><div class="menu-shade" @click="menu=null" @contextmenu.prevent="menu=null"/><div class="menu context" ref="popup" @keydown="menuKey" :style="{left:menu.x+'px',top:menu.y+'px'}" @click="menu=null"><FileContextMenu :prop="menu" @openObject="openObject" @deleteObject="row=>options()?.deleteObject(row)" @renameObject="row=>options()?.renameObject(row)" @duplicateObject="row=>options()?.duplicateObject(row)" @updateMetadataObject="row=>options()?.updateMetadataObject(row)" @createShareLink="row=>shareFile()?.openCreateShare(row)"/></div></template></Teleport>
    <UiModal v-model="columnsOpen" title="Columns"><div class="card p-5 space-y-4"><h2>Visible columns</h2><label class="flex gap-2 items-center"><input type="checkbox" v-model="settings.modified"/> Last Modified</label><label class="flex gap-2 items-center"><input type="checkbox" v-model="settings.size"/> Size</label><p class="muted">Drag a column divider to resize it on desktop.</p><Button data-dismiss>Done</Button></div></UiModal>
    <file-preview ref="preview"/><file-options ref="options"/><share-file ref="shareFile"/>
  </div>
</template>
<script lang="ts">
import { api } from "boot/axios";
import DownloadZip from "components/files/DownloadZip.vue";
import FileOptions from "components/files/FileOptions.vue";

import BrowserRows from "components/files/BrowserRows.vue";
import ShareFile from "components/files/ShareFile.vue";
import StorageView from "components/files/StorageView.vue";
import FilePreview from "components/preview/FilePreview.vue";
import { Button } from "components/ui/button";
import DragAndDrop from "components/utils/DragAndDrop.vue";
import {
	ChevronRight,
	Columns3,
	FolderOpen,
	LayoutGrid,
	Link2,
	List,
	Search,
	SlidersHorizontal,
	Upload,
	X,
} from "lucide-vue-next";
import FileContextMenu from "pages/files/FileContextMenu.vue";
import { feedback } from "src/lib/feedback";
import { loadMarks, saveMarks } from "src/lib/marks";
import { readPreference, savePreference } from "src/lib/utils";
import type { Row, StoredObject } from "src/types";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";
import {
	apiHandler,
	decode,
	encode,
	folderOf,
	mapFile,
	messageOf,
	statusOf,
} from "../../appUtils";

type Point = { row: Row; x: number; y: number };
type Filters = {
	recursive: boolean;
	extension?: string;
	min?: string;
	max?: string;
	from?: string;
	until?: string;
};
type Page = { files: Row[]; truncated: boolean; cursor?: string | null };

export default defineComponent({
	name: "FilesIndexPage",
	components: {
		DownloadZip,
		BrowserRows,
		StorageView,
		Button,
		ChevronRight,
		Link2,
		Upload,
		Search,
		X,
		SlidersHorizontal,
		Columns3,
		List,
		LayoutGrid,
		FolderOpen,
		FileContextMenu,
		FileOptions,
		DragAndDrop,
		FilePreview,
		ShareFile,
	},
	data: () => ({
		grid: false,
		selection: [] as Row[],
		anchor: null as Row | null,
		working: false,
		loading: false,
		loadingMore: false,
		rows: [] as Row[],
		cursor: null as string | null,
		hasMore: true,
		advanced: false,
		generation: 0,
		filters: { recursive: true } as Filters,
		criteria: null as object | null,
		searchQuery: "",
		menu: null as Point | null,
		columnsOpen: false,
		settings: readPreference("columns", { modified: true, size: true }),
		favorites: [] as string[],
		recent: [] as string[],
		active: null as Row | null,
		opener: null as HTMLElement | null,
	}),
	computed: {
		view(): string {
			const view = String(this.$route.query.view ?? "");
			return ["recent", "favorites", "storage"].includes(view) ? view : "";
		},
		user() {
			return this.mainStore.auth?.username;
		},
		displayRows() {
			if (!this.view || !this.searchQuery) return this.rows;
			return this.rows.filter((row) =>
				row.name.toLowerCase().includes(this.searchQuery.toLowerCase()),
			);
		},
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
		selectedFolder: function () {
			return folderOf(this.$route.params);
		},
		searchPrefix: function () {
			return this.selectedFolder + this.searchQuery;
		},
		breadcrumbs: function () {
			const root = { name: this.selectedBucket, path: "" };
			// Kept exact, folder names can be empty ("/a/", "a//b/")
			const parts = this.selectedFolder.split("/").slice(0, -1);
			return [
				root,
				...parts.map((name, index) => ({
					name: name || "/",
					path: `${parts.slice(0, index + 1).join("/")}/`,
				})),
			];
		},
	},
	watch: {
		settings: {
			deep: true,
			handler(value) {
				savePreference("columns", value);
			},
		},
		view() {
			this.searchQuery = "";
			this.advanced = false;
			this.resetAndFetchFiles();
		},
		"$route.params.file"(file) {
			const preview = this.preview();
			if (!file && preview?.open) preview.open = false;
			// With the back and forward buttons
			if (file && !preview?.open) this.openPreviewFromKey();
		},
		selectedBucket() {
			this.searchQuery = "";
			this.resetAndFetchFiles();
		},
		selectedFolder() {
			this.searchQuery = "";
			this.resetAndFetchFiles();
		},
	},
	methods: {
		listeners() {
			return Object.entries({
				focusSearch: this.focusSearch,
				columns: this.columnsDialog,
				shares: this.shares,
				toggleGrid: this.toggleGrid,
				fetchFiles: this.resetAndFetchFiles,
			});
		},
		// Not computed, refs change when the view does
		preview() {
			return this.$refs.preview as InstanceType<typeof FilePreview> | undefined;
		},
		options() {
			return this.$refs.options as InstanceType<typeof FileOptions> | undefined;
		},
		shareFile() {
			return this.$refs.shareFile as InstanceType<typeof ShareFile> | undefined;
		},
		shares() {
			this.shareFile()?.openManageShares();
		},
		columnsDialog() {
			if (this.grid) this.toggleGrid();
			this.columnsOpen = true;
		},
		focusSearch() {
			(this.$refs.search as HTMLInputElement | undefined)?.focus();
		},
		star(row: Row) {
			this.favorites = this.favorites.includes(row.key)
				? this.favorites.filter((k) => k !== row.key)
				: [row.key, ...this.favorites];
			this.saveMark({
				key: row.key,
				starred: this.favorites.includes(row.key),
			});
			if (this.view === "favorites")
				this.rows = this.rows.filter(({ key }) => this.favorites.includes(key));
		},
		async readMarks() {
			const bucket = this.selectedBucket;
			try {
				const marks = await loadMarks(bucket, this.user);
				if (bucket === this.selectedBucket) Object.assign(this, marks);
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: `Could not load the favorites: ${messageOf(error)}`,
				});
			}
		},
		async saveMark(change: { key: string; starred?: boolean; opened?: true }) {
			const { favorites, recent } = this;
			try {
				await saveMarks(
					this.selectedBucket,
					this.user,
					{ favorites, recent },
					change,
				);
			} catch (error) {
				// The list of recent files isn't worth a message
				if (change.starred === undefined) return;
				this.q.notify({
					type: "negative",
					message: `Could not save the favorite: ${messageOf(error)}`,
				});
				this.readMarks();
			}
		},
		closeMenu() {
			this.menu = null;
			// Back to where the keyboard was
			this.opener?.focus();
		},
		menuKey(event: KeyboardEvent) {
			const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
			if (!step) return;
			event.preventDefault();
			const buttons = [
				...(this.$refs.popup as HTMLElement).querySelectorAll("button"),
			];
			const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
			buttons.at((at + step) % buttons.length)?.focus();
		},
		async showMenu(event: MouseEvent, row: Row) {
			this.active = row;
			this.opener = event.currentTarget as HTMLElement;
			const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
			this.menu = {
				row,
				x: event.clientX || rect.left,
				y: event.clientY || rect.bottom,
			};
			await this.$nextTick();
			const el = this.$refs.popup as HTMLElement | undefined;
			if (!el || !this.menu) return;
			this.menu.x = Math.max(
				8,
				Math.min(this.menu.x, window.innerWidth - el.offsetWidth - 12),
			);
			this.menu.y = Math.max(
				8,
				Math.min(this.menu.y, window.innerHeight - el.offsetHeight - 12),
			);
			el.querySelector("button")?.focus();
		},
		checkRow(event: MouseEvent, row: Row) {
			this.chooseRow(
				{ ctrlKey: true, shiftKey: event.shiftKey, preventDefault() {} },
				row,
			);
		},
		selectAll() {
			this.selection =
				this.selection.length === this.displayRows.length
					? []
					: [...this.displayRows];
		},
		async moveDrop(row: Row, target: Row) {
			if (
				this.working ||
				row.key === target.key ||
				(row.type === "folder" && target.key.startsWith(row.key)) ||
				!this.mainStore.canWrite(this.selectedBucket, target.key) ||
				!this.mainStore.canWrite(this.selectedBucket, row.key)
			)
				return;
			const rows = this.selection.includes(row) ? this.selection : [row];
			if (
				rows.some(
					(r) =>
						(r.type === "folder" && target.key.startsWith(r.key)) ||
						!this.mainStore.canWrite(this.selectedBucket, r.key),
				)
			)
				return;
			this.selection = rows;
			await this.batch("Move", target.key);
		},
		shortcuts(event: KeyboardEvent) {
			const options = this.options();
			if (this.menu && event.key === "Escape") {
				this.closeMenu();
				return;
			}
			if (
				this.menu ||
				this.working ||
				(event.target as HTMLElement).closest(
					"input:not([type=checkbox]),textarea,select,[contenteditable]",
				) ||
				document.querySelector("[role=dialog]")
			)
				return;
			const row = this.selection.length === 1 ? this.selection[0] : this.active;
			if (event.key === "/" && !event.ctrlKey) {
				event.preventDefault();
				this.focusSearch();
			}
			if (event.key === "Escape") {
				this.selection = [];
				this.active = null;
				this.columnsOpen = false;
			}
			if ((event.ctrlKey || event.metaKey) && event.key === "a" && !this.view) {
				event.preventDefault();
				this.selection = [...this.displayRows];
			}
			if (
				event.key === "F2" &&
				row?.type === "file" &&
				this.mainStore.canWrite(this.selectedBucket, row.key)
			) {
				event.preventDefault();
				options?.renameObject(row);
			}
			if (
				event.key === "Delete" &&
				this.selection.length &&
				this.selection.every((r) =>
					this.mainStore.canWrite(this.selectedBucket, r.key),
				)
			) {
				event.preventDefault();
				this.batch("Delete");
			}
		},
		toggleGrid() {
			this.grid = !this.grid;
			try {
				localStorage.setItem("r2:grid", String(this.grid));
			} catch {}
		},
		tileKey(event: KeyboardEvent, row: Row) {
			const current = event.target as HTMLElement;
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				this.openObject(row);
				return;
			}
			if (!this.grid && ["ArrowDown", "ArrowUp"].includes(event.key)) {
				event.preventDefault();
				const next =
					event.key === "ArrowDown"
						? current.nextElementSibling
						: current.previousElementSibling;
				(next as HTMLElement | null)?.focus();
				return;
			}
			if (
				!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
			)
				return;
			event.preventDefault();
			const tiles = [
				...(
					this.$refs.pageContainer as HTMLElement
				).querySelectorAll<HTMLElement>(".file-tile"),
			];
			const columns = tiles.filter(
				(t) =>
					t.getBoundingClientRect().top ===
					tiles[0].getBoundingClientRect().top,
			).length;
			const steps: Record<string, number> = {
				ArrowLeft: -1,
				ArrowRight: 1,
				ArrowUp: -columns,
				ArrowDown: columns,
			};
			tiles[tiles.indexOf(current) + steps[event.key]]?.focus();
		},
		async batch(action: string, destination?: string) {
			// Captured now, as the user can navigate while this runs
			const bucket = this.selectedBucket;
			const options = this.options();
			if (!options) return;
			const rows = [...this.selection];
			const deleting = action === "Delete";
			const answer =
				destination ??
				(await new Promise<string | null>((resolve) =>
					this.q
						.dialog({
							title: `${action} ${rows.length} selected items?`,
							message: deleting
								? "Includes nested and hidden files."
								: "Destination folder from bucket root (leave empty for root)",
							...(deleting ? {} : { prompt: { model: "" } }),
						})
						.onOk((value) => resolve(value ?? ""))
						.onDismiss(() => resolve(null)),
				));
			if (answer === null) return;
			const path = deleting ? "" : answer.replace(/^\/+|\/+$/g, "");
			// Only typed paths are normalized, `destination` is an exact folder key
			const prefix = destination ?? (path ? `${path}/` : "");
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
					const objects: { key: string }[] = folder
						? await apiHandler.listFolder(bucket, row.key)
						: [row];
					if (folder && deleting) objects.push(row);
					const target =
						prefix +
						row.key.replace(/\/$/, "").split("/").pop() +
						(folder ? "/" : "");
					if (target === row.key && !deleting) {
						skipped++;
						continue;
					}
					if (folder && !deleting && target !== row.key)
						await apiHandler.createFolder(target, bucket);
					let complete = true;
					for (const obj of objects) {
						if (deleting) await apiHandler.deleteObject(obj.key, bucket);
						else if (
							!(await options.transferFile(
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
					message: `${action} stopped after ${done}: ${messageOf(error)}`,
				});
			} finally {
				this.working = false;
				this.resetAndFetchFiles();
			}
		},
		chooseRow: function (
			evt: Partial<MouseEvent> & { preventDefault(): void },
			row: Row,
		) {
			evt.preventDefault();
			if (evt.ctrlKey || evt.metaKey || evt.shiftKey) {
				const rows = (this.$refs.table as InstanceType<typeof BrowserRows>)
					.sorted;
				const start = rows.findIndex((r) => r.key === this.anchor?.key);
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
			this.active = row;
			(evt.currentTarget as HTMLElement | null)?.focus();
		},
		breadcrumbsClick: function (obj: { path: string }) {
			this.$router.push(
				obj.path
					? {
							name: "files-folder",
							params: { bucket: this.selectedBucket, folder: encode(obj.path) },
						}
					: { name: "files-home", params: { bucket: this.selectedBucket } },
			);
		},
		openObject: function (row: Row) {
			if (row.type === "folder") {
				this.$router.push({
					name: "files-folder",
					params: { bucket: this.selectedBucket, folder: encode(row.key) },
				});
			} else {
				this.recent = [
					row.key,
					...this.recent.filter((k) => k !== row.key),
				].slice(0, 30);
				this.saveMark({ key: row.key, opened: true });
				this.preview()?.openFile(row);
			}
		},
		resetAndFetchFiles: async function () {
			this.generation++;
			this.active = null;
			this.menu = null;
			const marks = this.readMarks();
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
			if (this.view === "storage") {
				this.hasMore = false;
				return;
			}
			if (["favorites", "recent"].includes(this.view)) {
				const generation = this.generation;
				const bucket = this.selectedBucket;
				this.loading = true;
				this.hasMore = false;
				await marks;
				if (generation !== this.generation) return;
				const keys = this.view === "recent" ? this.recent : this.favorites;
				const items: Row[] = [];
				for (let i = 0; i < keys.length; i += 6) {
					const part = await Promise.all(
						keys.slice(i, i + 6).map(async (key): Promise<Row | null> => {
							try {
								if (key.endsWith("/")) {
									const { data } = await apiHandler.listObjects(
										bucket,
										key,
										"",
									);
									return data.objects?.length
										? {
												key,
												name: key,
												hash: encode(key),
												type: "folder",
												lastModified: "—",
												size: "—",
												sizeRaw: 0,
												timestamp: 0,
												icon: "folder",
												color: "orange",
											}
										: null;
								}
								const file = await apiHandler.headFile(bucket, key);
								return { ...file, name: key, nameHash: encode(key) };
							} catch {
								return null;
							}
						}),
					);
					if (generation !== this.generation) return;
					items.push(...part.filter((row) => !!row));
				}
				this.rows = items;
				this.loading = false;
				return;
			}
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
				let result: Page;
				if (this.criteria) {
					const { data } = await api.get<
						Omit<Page, "files"> & { objects: StoredObject[] }
					>(`/buckets/${this.selectedBucket}/search/files`, {
						params: { ...this.criteria, cursor: this.cursor },
					});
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
				const visible = result.files.filter(
					(row) => !row.key.startsWith(".r2-explorer/"),
				);
				this.rows = more ? [...this.rows, ...visible] : visible;
				this.cursor = result.cursor ?? null;
				this.hasMore = result.truncated;
			} catch (error) {
				if (generation === this.generation)
					this.q.notify({
						type: "negative",
						message: `Could not list files: ${messageOf(error)}`,
					});
			} finally {
				if (generation === this.generation) this[flag] = false;
			}
		},
		loadMoreFiles() {
			return this.fetchFiles(true);
		},
		handleScroll: function () {
			const container = this.$refs.pageContainer as HTMLElement | undefined;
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
			const hash = this.$route.params.file;
			const key = this.selectedFolder + decode(String(hash));
			const bucket = this.selectedBucket;
			let file: Row;
			try {
				file = await apiHandler.headFile(bucket, key);
			} catch (error) {
				if (this.$route.params.file !== hash) return;
				this.q.notify({
					type: "negative",
					message:
						statusOf(error) === 404
							? `"${key}" no longer exists`
							: `Could not open "${key}": ${messageOf(error)}`,
				});
				const { folder } = this.$route.params;
				this.$router.replace(
					this.selectedFolder
						? { name: "files-folder", params: { bucket, folder } }
						: { name: "files-home", params: { bucket } },
				);
				return;
			}
			if (this.$route.params.file !== hash) return;
			file.nameHash = encode(key.slice(this.selectedFolder.length));
			this.openObject(file);
		},
	},
	created() {
		this.resetAndFetchFiles();
	},
	mounted() {
		document.addEventListener("keydown", this.shortcuts);
		for (const [name, fn] of this.listeners()) this.$bus.on(name, fn);
		try {
			this.grid = localStorage.getItem("r2:grid") === "true";
		} catch {}

		if (this.$route.params.file) {
			this.openPreviewFromKey();
		}
	},
	beforeUnmount() {
		this.generation++;
		document.removeEventListener("keydown", this.shortcuts);
		for (const [name, fn] of this.listeners()) this.$bus.off(name, fn);
	},
	setup() {
		return {
			mainStore: useMainStore(),
			q: feedback,
		};
	},
});
</script>
