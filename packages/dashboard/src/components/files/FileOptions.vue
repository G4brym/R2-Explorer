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
    <form class="card" style="width: 460px;" @submit.prevent="renameConfirm">
      <section class="section row column" v-if="row">
        <UiIcon class="mb-4" icon="edit" color="orange" text-color="white" />
        <UiField v-model="renameInput" :label="row.type==='folder'?'Folder name':'File name'" autofocus />
      </section>

      <footer class="actions" align="right">
        <UiAction flat label="Cancel" color="primary" data-dismiss />
        <UiAction flat label="Rename" color="orange" type="submit" :loading="loading" />
      </footer>
    </form>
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

<script lang="ts">
import { apiHandler, messageOf, statusOf } from "src/appUtils";
import { pool, restoreFiles } from "src/lib/bulk";
import { feedback } from "src/lib/feedback";
import type { Row } from "src/types";
import { defineComponent } from "vue";

type Pair = { key: string; value: unknown };
/** Shared by all the files of one action. */
type Rules = {
	all?: string;
	/** Undoing can't bring back what was replaced. */
	replaced?: boolean;
	asking?: Promise<unknown>;
};
type Transfer = (
	bucket: string,
	key: string,
	target: string,
	replace: boolean,
) => Promise<unknown>;

export default defineComponent({
	name: "FileOptions",
	data: () => ({
		row: null as Row | null,
		deleteFolderContents: [] as { key: string }[],
		deleteModal: false,
		// Bucket of `row`, the route can change while a popup is open
		bucket: "",
		request: 0,
		renameModal: false,
		updateMetadataModal: false,
		deleteFolderInnerFilesCount: null as number | null,
		renameInput: "",
		updateCustomMetadata: [] as Pair[],
		updateHttpMetadata: [] as Pair[],
		loading: false,
	}),
	methods: {
		deleteObject: async function (row: Row) {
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
					message: `Could not list ${row.name}: ${messageOf(error)}`,
				});
			}
		},
		renameObject: async function (row: Row) {
			this.reset();
			this.renameModal = true;
			this.bucket = this.selectedBucket;
			this.row = row;
			// `name` can be a path in search results, favorites and recent files
			this.renameInput = row.key.replace(/\/$/, "").split("/").pop() ?? "";
		},
		updateMetadataObject: async function (row: Row) {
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
					message: `Could not load the metadata: ${messageOf(error)}`,
				});
			}
		},
		fillMetadata: function (row: Row) {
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
		generateCopyName: (key: string, isFolder: boolean) => {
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
		duplicateObject: async function (row: Row) {
			// The user can navigate to another bucket while this runs
			const bucket = this.selectedBucket;
			if (row.type === "folder") {
				const sourcePrefix = row.key;
				const destPrefix = this.generateCopyName(sourcePrefix, true);

				const notif = this.q.notify({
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
						message: `Could not duplicate the folder: ${messageOf(error)}`,
						timeout: 5000,
					});
					this.$bus.emit("fetchFiles");
					return;
				}

				notif({
					spinner: false,
					caption: skipped ? `${skipped} files skipped` : "100%",
					message: "Folder duplicated!",
					timeout: 2500,
				});
			} else {
				const destKey = this.generateCopyName(row.key, false);
				try {
					const copied = await this.transferFile(
						apiHandler.copyObject,
						bucket,
						row.key,
						destKey,
					);
					if (!copied) return;
				} catch (error) {
					this.q.notify({
						type: "negative",
						message: `Could not duplicate the file: ${messageOf(error)}`,
					});
					return;
				}
				this.q.notify({
					spinner: false,
					message: "File duplicated!",
					timeout: 2500,
				});
			}

			this.$bus.emit("fetchFiles");
		},
		/** Returns the final name, or false when it wasn't copied. */
		async transferFile(
			action: Transfer,
			bucket: string,
			key: string,
			destination: string,
			rules: Rules = {},
		): Promise<string | false> {
			let target = destination;
			if (key === target) return false;
			let replace = false;
			let keep = false;
			for (;;) {
				try {
					await action(bucket, key, target, replace);
					if (replace) rules.replaced = true;
					return target;
				} catch (error) {
					if (
						statusOf(error) !== 409 ||
						messageOf(error) !== "Destination already exists"
					) {
						throw error;
					}
					const choice: string = keep
						? "keep"
						: await this.askConflict(target, rules);
					if (choice === "skip") return false;
					replace = choice === "replace";
					keep = !replace;
					if (keep) target = this.generateCopyName(target, false);
				}
			}
		},
		/** One question at a time, the answer can be for all the files. */
		async askConflict(target: string, rules: Rules): Promise<string> {
			while (rules.asking) await rules.asking;
			if (rules.all) return rules.all;
			const answer = new Promise<string>((resolve) =>
				this.q
					.dialog({
						title: "Name conflict",
						message: `${target} already exists`,
						options: {
							model: "skip",
							items: [
								{ label: "Skip", value: "skip" },
								{ label: "Keep both", value: "keep" },
								{ label: "Replace", value: "replace" },
							],
						},
						checkbox: "Do this for all conflicts",
					})
					.onOk((value, all) => {
						if (all) rules.all = value;
						resolve(value);
					})
					.onDismiss(() => resolve("skip")),
			);
			rules.asking = answer;
			try {
				return await answer;
			} finally {
				rules.asking = undefined;
			}
		},
		/** Two folders with the same name become one. */
		askMerge(target: string, move: boolean) {
			return new Promise<boolean>((resolve) =>
				this.q
					.dialog({
						title: "Combine the folders?",
						message: `${target} already exists. The files of both stay together.${move ? " Share links of the folder you move stop showing its files." : ""}`,
					})
					.onOk(() => resolve(true))
					.onDismiss(() => resolve(false)),
			);
		},
		/** Moves or copies files and folders, and offers to undo it. */
		async transferRows(
			bucket: string,
			jobs: { row: Row; target: string }[],
			action: "Move" | "Copy",
			doneMessage?: string,
		) {
			const inside = jobs.find(
				({ row, target }) =>
					row.type === "folder" &&
					target !== row.key &&
					target.startsWith(row.key),
			);
			if (inside) {
				this.q.notify({
					type: "negative",
					message: `${inside.row.key} can't be inside itself`,
				});
				return;
			}
			const verb = action === "Move" ? "Moving" : "Copying";
			const past = action === "Move" ? "moved" : "copied";
			const run =
				action === "Move" ? apiHandler.renameObject : apiHandler.copyObject;
			const rules: Rules = {};
			const moved: { from: string; to: string }[] = [];
			const markers: { from: string; to: string }[] = [];
			const folders: { from: string; to: string; merged: boolean }[] = [];
			const undo = () =>
				action === "Move" &&
				(moved.length || markers.length || folders.length) &&
				!rules.replaced
					? [
							{
								label: "Undo",
								handler: () => this.undoMove(bucket, moved, markers, folders),
							},
						]
					: undefined;
			let done = 0;
			let skipped = 0;
			const notif = this.q.notify({
				spinner: true,
				message: `${verb}…`,
				timeout: 0,
			});
			try {
				for (const { row, target } of jobs) {
					if (target === row.key) {
						skipped++;
						continue;
					}
					const folder = row.type === "folder";
					const files = folder
						? await apiHandler.listFolder(bucket, row.key)
						: [{ key: row.key }];
					let merged = false;
					if (folder) {
						const { data } = await apiHandler.listObjects(bucket, target);
						merged = !!(
							data.objects?.some(({ key }) => key !== target) ||
							data.delimitedPrefixes?.length
						);
						if (merged && !(await this.askMerge(target, action === "Move"))) {
							skipped++;
							continue;
						}
						await apiHandler.createFolder(target, bucket);
					}
					const left: string[] = [];
					await pool(
						files.filter(({ key }) => !key.endsWith("/")),
						async ({ key }) => {
							const to = target + key.slice(row.key.length);
							const result = await this.transferFile(
								run,
								bucket,
								key,
								to,
								rules,
							);
							if (!result) {
								skipped++;
								left.push(key);
								return;
							}
							moved.push({ from: key, to: result });
							done++;
							notif({ caption: `${done} ${past}` });
						},
					);
					if (!folder) continue;
					// Then the folders, from the inside. Where files stay, they stay too
					const inner = files
						.filter(({ key }) => key.endsWith("/"))
						.sort((a, b) => b.key.length - a.key.length);
					for (const { key } of inner) {
						if (left.some((file) => file.startsWith(key))) continue;
						const to = target + key.slice(row.key.length);
						if (action === "Copy")
							await apiHandler.copyObject(bucket, key, to, true);
						else {
							await apiHandler.renameObject(bucket, key, to, true, merged);
							markers.push({ from: key, to });
						}
					}
					if (action === "Move" && !left.length) {
						await apiHandler.renameObject(
							bucket,
							row.key,
							target,
							false,
							merged,
						);
						folders.push({ from: row.key, to: target, merged });
					}
				}
			} catch (error) {
				notif({
					type: "negative",
					spinner: false,
					caption: "",
					message: `${verb} stopped after ${done}: ${messageOf(error)}`,
					timeout: 10_000,
					actions: undo(),
				});
				return;
			} finally {
				this.$bus.emit("fetchFiles");
			}
			const only = !done && jobs.length > skipped;
			const actions = undo();
			notif({
				spinner: false,
				caption: skipped ? `${skipped} skipped` : "",
				message:
					(jobs.length > skipped && doneMessage) ||
					(only
						? `Folder ${past}`
						: `${done} ${done === 1 ? "file" : "files"} ${past}`),
				timeout: actions ? 10_000 : 3500,
				actions,
			});
		},
		async undoMove(
			bucket: string,
			files: { from: string; to: string }[],
			markers: { from: string; to: string }[],
			folders: { from: string; to: string; merged: boolean }[],
		) {
			const back = ({ from, to }: { from: string; to: string }) =>
				apiHandler.renameObject(bucket, to, from);
			try {
				await pool(files, back);
				for (const marker of markers) await back(marker);
				// What was there before the move stays
				for (const folder of folders)
					if (folder.merged) await apiHandler.createFolder(folder.from, bucket);
					else await back(folder);
				this.q.notify({ message: "Undone" });
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: `Could not undo everything: ${messageOf(error)}`,
				});
			}
			this.$bus.emit("fetchFiles");
		},
		renameConfirm: async function () {
			const name = this.renameInput.replace(/^\/+|\/+$/g, "");
			const { row, bucket } = this;
			if (!name || !row) return;
			const folder = row.type === "folder";
			const parent = row.key.slice(
				0,
				row.key.replace(/\/$/, "").lastIndexOf("/") + 1,
			);
			this.reset();
			await this.transferRows(
				bucket,
				[{ row, target: `${parent}${name}${folder ? "/" : ""}` }],
				"Move",
				folder ? "Folder renamed!" : "File renamed!",
			);
		},
		updateConfirm: async function () {
			const { request, row } = this;
			if (!row) return;
			const entries = (list: Pair[]) =>
				Object.fromEntries(list.map(({ key, value }) => [key, value]));
			this.loading = true;
			try {
				await apiHandler.updateMetadata(
					this.bucket,
					row.key,
					entries(this.updateCustomMetadata),
					entries(this.updateHttpMetadata),
				);
			} catch (error) {
				if (request === this.request) this.loading = false;
				this.q.notify({
					type: "negative",
					message: `Could not save the metadata: ${messageOf(error)}`,
				});
				return;
			}
			this.$bus.emit("fetchFiles");
			if (request === this.request) this.reset();
			this.q.notify({
				spinner: false, // we reset the spinner setting so the icon can be displayed
				message: "File Updated!",
				timeout: 2500, // we will timeout it in 2.5s
			});
		},
		deleteConfirm: async function () {
			// Closing the popup resets the properties
			const bucket = this.bucket;
			const row = this.row;
			if (!row) return;
			const folder = row.type === "folder";
			if (folder && this.deleteFolderInnerFilesCount === null) return;
			const keys = [
				...this.deleteFolderContents.map(({ key }) => key),
				row.key,
			];
			this.reset();
			await this.deleteKeys(bucket, keys, folder ? "Folder" : "File");
		},
		/** Files first and then their folder, which is the last one. */
		async deleteKeys(bucket: string, keys: string[], what: string) {
			const trash: string[] = [];
			let done = 0;
			const notif = this.q.notify({
				spinner: true,
				message: "Deleting…",
				timeout: 0,
			});
			const remove = async (key: string) => {
				const { data } = await apiHandler.deleteObject(key, bucket);
				if (data?.trash) trash.push(data.trash);
				done++;
				if (keys.length > 1) notif({ caption: `${done} of ${keys.length}` });
			};
			const undo = () =>
				trash.length
					? [
							{
								label: "Undo",
								handler: async () => {
									await restoreFiles(bucket, trash);
									this.$bus.emit("fetchFiles");
								},
							},
						]
					: undefined;
			try {
				await pool(
					keys.filter((key) => !key.endsWith("/")),
					remove,
				);
				for (const key of keys.filter((key) => key.endsWith("/")).reverse())
					await remove(key);
				notif({
					spinner: false,
					caption: "",
					message: `${what} deleted!`,
					timeout: trash.length ? 10_000 : 2500,
					actions: undo(),
				});
			} catch (error) {
				notif({
					type: "negative",
					spinner: false,
					caption: "",
					message: `Deleting stopped after ${done}: ${messageOf(error)}`,
					timeout: 10_000,
					actions: undo(),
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
			this.bucket = "";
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
			return this.$route.params.bucket as string;
		},
	},
	setup() {
		return {
			q: feedback,
		};
	},
});
</script>
