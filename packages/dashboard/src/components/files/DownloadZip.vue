<template>
  <button class="list-item" v-if="menu" data-dismiss :disabled="disabled" @click="download">
    <span>Download ZIP</span>
  </button>
  <UiAction v-else flat dense icon="archive" color="primary" label="Download ZIP" :disable="disabled" :loading="busy" @click="download" />
</template>

<script lang="ts">
import type { AxiosRequestConfig } from "axios";
import { api } from "boot/axios";
import { bytesToSize, encode, messageOf, sleep, statusOf } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import type { Row, StoredObject } from "src/types";
import { dedupePaths, entryPath, writeZip, zipName } from "src/zipStream";
import { useMainStore } from "stores/main-store";
import { type PropType, defineComponent } from "vue";

type Entry = {
	key: string;
	path: string;
	size: number;
	modified: string | number;
};
type Sink = {
	write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
	close: () => Promise<void>;
	abort: () => Promise<void>;
};
// Not in every browser, so TypeScript doesn't know it
type SavePicker = (options: object) => Promise<FileSystemFileHandle>;

const BLOB_PART_SIZE = 16 * 1024 * 1024;

/** Fails instead of archiving a truncated or unexpected response. */
function checkSize(stream: ReadableStream<Uint8Array>, expected: number) {
	let received = 0;
	return stream.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				received += chunk.length;
				controller.enqueue(chunk);
			},
			flush() {
				if (received !== expected)
					throw new Error(
						`expected ${expected} bytes but received ${received}, the file may have changed`,
					);
			},
		}),
	);
}

/** GET with retries for network and server errors, until the headers arrive. */
async function get(
	url: string,
	config: AxiosRequestConfig & { signal: AbortSignal },
) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await api.get(url, config);
		} catch (err) {
			const status = statusOf(err);
			if (config.signal.aborted || attempt === 3 || (status && status < 500)) {
				throw status ? new Error(`Server returned ${status}`) : err;
			}
			await sleep(500 * attempt);
			config.signal.throwIfAborted?.();
		}
	}
}

/** Streams straight to a file on disk picked by the user. */
async function fileSink(handle: FileSystemFileHandle): Promise<Sink> {
	const writable = await handle.createWritable();
	return {
		write: (chunk) => writable.write(chunk),
		close: () => writable.close(),
		abort: () => writable.abort(),
	};
}

/**
 * Fallback: builds a Blob. Chunks are regularly folded into Blobs, which
 * browsers can move out of the JS heap.
 */
function blobSink(name: string): Sink {
	let blobs: Blob[] = [];
	let chunks: Uint8Array<ArrayBuffer>[] = [];
	let pending = 0;
	const fold = () => {
		blobs.push(new Blob(chunks));
		chunks = [];
		pending = 0;
	};
	return {
		write: async (chunk) => {
			chunks.push(chunk);
			pending += chunk.length;
			if (pending >= BLOB_PART_SIZE) fold();
		},
		close: async () => {
			fold();
			const url = URL.createObjectURL(
				new Blob(blobs, { type: "application/zip" }),
			);
			const link = document.createElement("a");
			link.download = name;
			link.href = url;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			// Give the browser time to start reading the Blob
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
		},
		abort: async () => {
			blobs = [];
			chunks = [];
		},
	};
}

export default defineComponent({
	name: "DownloadZip",
	props: {
		bucket: { type: String, required: true },
		rows: { type: Array as PropType<Row[]>, required: true },
		menu: { type: Boolean, default: false },
	},
	data: () => ({
		busy: false,
	}),
	computed: {
		disabled: function () {
			return this.busy || this.rows.length === 0;
		},
	},
	methods: {
		// The menu (and this component) is unmounted as soon as it is clicked, so
		// progress lives in a global notification and props are copied upfront.
		download: async function () {
			if (this.disabled) return;
			const bucket = this.bucket;
			const rows = [...this.rows];
			const name = zipName(bucket, rows);
			this.busy = true;

			try {
				let handle: FileSystemFileHandle | null = null;
				const { showSaveFilePicker } = window as unknown as {
					showSaveFilePicker?: SavePicker;
				};
				if (typeof showSaveFilePicker === "function") {
					try {
						// Must be the first await: it requires the user's click
						handle = await showSaveFilePicker({
							suggestedName: name,
							types: [
								{
									description: "ZIP archive",
									accept: { "application/zip": [".zip"] },
								},
							],
						});
					} catch (err) {
						if ((err as Error).name === "AbortError") return; // picker dismissed
						// Blocked (e.g. inside an iframe): use the Blob fallback
					}
				}
				await this.run(bucket, rows, name, handle);
			} finally {
				this.busy = false;
			}
		},
		run: async function (
			bucket: string,
			rows: Row[],
			name: string,
			handle: FileSystemFileHandle | null,
		) {
			const controller = new AbortController();
			const { signal } = controller;
			const notify = this.q.notify({
				type: "ongoing",
				message: `Preparing ${name}...`,
				actions: [
					{
						label: "Cancel",
						handler: () => controller.abort(),
					},
				],
			});
			const finish = (type: string, message: string, caption = "") =>
				notify({
					type,
					message,
					caption,
					spinner: false,
					timeout: 5000,
					actions: [],
				});

			let sink: Sink | null = null;
			try {
				const { entries, hidden } = await this.listEntries(
					bucket,
					rows,
					signal,
				);
				if (entries.length === 0) {
					throw new Error("there are no files to download");
				}

				const target = handle ? await fileSink(handle) : blobSink(name);
				sink = target;
				const total = entries.reduce((sum, entry) => sum + entry.size, 0);
				let received = 0;
				let lastUpdate = 0;

				await writeZip(
					entries,
					async (entry) => {
						try {
							const response = await get(
								`/buckets/${bucket}/${encodeURIComponent(encode(entry.key))}`,
								// Going through axios keeps the auth headers
								{ adapter: "fetch", responseType: "stream", signal },
							);
							// Compressed responses are decoded by the browser
							return response.headers["content-encoding"]
								? response.data
								: checkSize(response.data, entry.size);
						} catch (err) {
							throw new Error(`${entry.key}: ${messageOf(err)}`);
						}
					},
					async (chunk) => {
						if (signal.aborted) throw new Error("Cancelled");
						await target.write(chunk);
						received += chunk.length;
						if (Date.now() - lastUpdate > 250) {
							lastUpdate = Date.now();
							notify({
								message: `Downloading ${name}`,
								caption: `${bytesToSize(received)} of ~${bytesToSize(total)}`,
							});
						}
					},
				);
				if (signal.aborted) throw new Error("Cancelled");
				await target.close();
				finish(
					"positive",
					`${name} downloaded`,
					hidden ? `${hidden} hidden files were not included` : "",
				);
			} catch (err) {
				// Never leave a partial archive that looks complete
				await sink?.abort().catch(() => {});
				if (signal.aborted) {
					finish("info", "ZIP download cancelled");
				} else {
					finish("negative", `ZIP download failed: ${messageOf(err)}`);
				}
			}
		},
		listEntries: async function (
			bucket: string,
			rows: Row[],
			signal: AbortSignal,
		) {
			const entries: Entry[] = [];
			let hidden = 0;

			for (const row of rows) {
				if (row.type !== "folder") {
					entries.push({
						key: row.key,
						path: entryPath(row, row.key),
						size: row.sizeRaw || 0,
						modified: row.timestamp,
					});
					continue;
				}

				let cursor: string | null = null;
				do {
					const {
						data,
					}: {
						data: {
							objects: StoredObject[];
							truncated: boolean;
							cursor: string;
						};
					} = await get(`/buckets/${bucket}`, {
						params: { prefix: encode(row.key), delimiter: "", cursor },
						signal,
					});
					for (const obj of data.objects) {
						// Same rule as the file list, applied at every level
						if (
							this.mainStore.showHiddenFiles !== true &&
							/(^|\/)\./.test(obj.key.slice(row.key.length))
						) {
							hidden++;
							continue;
						}
						entries.push({
							key: obj.key,
							path: entryPath(row, obj.key),
							size: obj.size,
							modified: obj.uploaded,
						});
					}
					cursor = data.truncated ? data.cursor : null;
				} while (cursor);
			}

			return { entries: dedupePaths(entries), hidden };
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
