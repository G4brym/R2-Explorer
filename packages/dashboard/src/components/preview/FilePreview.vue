<template>
  <UiModal
    :model-value="open"
    side title="File preview"
    @update:model-value="requestClose"
    @hide="close"
  >
    <article class="card flex column">
      <section class="section row items-center p-3 " style="font-size: 20px">

        <div class="truncate grow" :title="filename">{{ filename }}</div>

        <template v-if="editMode">
          <UiAction icon="delete" label="Cancel" size="md" class="ml-4" color="red" dense :disable="saving" @click="cancelEdit" />
          <UiAction icon="save" label="Save" size="md" class="ml-4" color="green" dense :loading="saving" @click="saveEdit()" />
        </template>
        <template v-else>
          <UiAction v-if="editable && mainStore.canWrite(selectedBucket,file?.key)" icon="edit" label="Edit" size="md" class="ml-4" color="orange" dense @click="enableEdit" />
          <template v-if="siblings.length>1&&at>=0"><button class="icon-btn ml-2" aria-label="Previous file" :disabled="!at" @click="step(-1)"><ChevronLeft/></button><button class="icon-btn" aria-label="Next file" :disabled="at===siblings.length-1" @click="step(1)"><ChevronRight/></button></template>
          <UiAction v-if="file" icon="download" aria-label="Download" size="md" class="ml-2" round @click="download" />
        </template>

        <span class="grow" />
        <UiAction icon="close" aria-label="Close" size="md" round dense data-dismiss />
      </section>

      <section class="section scroll" style="flex: 1">
        <template v-if="fileData === undefined && !binary && type && type !== 'none'">

          <div class="text-center my-6">
            <div class="skeleton"/>
          </div>

          <div class="text-center my-6">
            <progress stripe size="10px" :value="downloadProgress" />
          </div>

        </template>
        <template v-else>
          <p v-if="notUtf8" class="banner">This file isn't UTF-8, so it can be read here but not edited.</p>
          <template v-if="editMode">
            <div class="flex column" style="height: 100%">
              <article class="card bg-muted" flat square>
                <section class="section">
                  Saving replaces the current file.
                </section>
              </article>
              <div class="file-edit">
                <UiField
                  v-model="fileDataEdited"
                  filled
                  outlined
                  type="textarea"
                />
              </div>
            </div>
          </template>

          <template v-else-if="type === 'pdf'">
            <pdf-viewer v-if="fileData" :pdfUrl="fileData" />
          </template>

          <template v-else-if="type === 'image'">
            <img :src="fileData" class="preview-image" />
          </template>

          <template v-else-if="type === 'audio'">
            <div class="text-center">
              <audio controls>
                <source :src="fileData">
                Your browser does not support the audio element.
              </audio>
            </div>
          </template>

          <template v-else-if="type === 'video'">
            <div class="text-center">
              <video controls style="max-width: 100%; height: auto">
                <source :src="fileData">
                Your browser does not support the video tag.
              </video>
            </div>
          </template>

          <template v-else-if="type === 'text'">
            <div style="white-space:pre-wrap" v-text="fileData"></div>
          </template>

          <template v-else-if="type === 'json'">
            <pre v-text="jsonText(fileData ?? '')"></pre>
          </template>

          <template v-else-if="type === 'html'">
            <pre v-html="safeMarkup(fileData ?? '')"></pre>
          </template>

          <template v-else-if="type === 'markdown'">
            <div class="markdown" v-html="safeMarkup(markdownParser(fileData ?? ''))"></div>
          </template>

          <template v-else-if="type === 'csv'">
            <p v-if="!rows.length">This file is empty</p>
            <div v-else class="markdown csv"><table class="table"><thead><tr><th v-for="(cell,i) in rows[0]" :key="i">{{cell}}</th></tr></thead><tbody><tr v-for="(row,i) in rows.slice(1,maxRows)" :key="i"><td v-for="(cell,n) in row" :key="n">{{cell}}</td></tr></tbody></table></div>
            <p v-if="rows.length>maxRows" class="muted">Only the first {{maxRows}} rows are shown.</p>
          </template>

          <template v-else-if="type === 'logs'">
            <log-gz v-if="binary" :filedata="binary" />
          </template>

          <template v-else-if="type === 'email'">
            <email-viewer :filedata="fileData ?? ''" />
          </template>

          <div v-else-if="type === 'none'" class="empty"><h2>No preview available</h2><p>Download the file to open it.</p></div>
        </template>
      </section>
    </article>
  </UiModal>
</template>

<script lang="ts">
import EmailViewer from "components/preview/EmailViewer.vue";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import type { Row } from "src/types";
import { type PropType, defineAsyncComponent, defineComponent } from "vue";
const PdfViewer = defineAsyncComponent(() => import("./PdfViewer.vue"));
import LogGz from "components/preview/logGz.vue";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { ROOT_FOLDER, apiHandler, messageOf, statusOf } from "src/appUtils";
import { saveFile } from "src/lib/download";
import { feedback } from "src/lib/feedback";
import { keepLineEndings, parseCsv, readText } from "src/lib/text";
import { useMainStore } from "stores/main-store";

export default defineComponent({
	props: {
		siblings: { type: Array as PropType<Row[]>, default: () => [] },
	},
	emits: ["navigate"],
	components: {
		ChevronLeft,
		ChevronRight,
		LogGz,
		PdfViewer,
		EmailViewer,
	},
	data: () => ({
		open: false,
		editMode: false,
		saving: false,
		editable: false,
		notUtf8: false,
		etag: undefined as string | undefined,
		maxRows: 2000,
		stopGuard: () => {},

		downloadProgress: 0,
		abortControl: undefined as AbortController | undefined,
		type: undefined as string | undefined,
		file: undefined as Row | undefined,
		filename: undefined as string | undefined,
		// Text, or the address of a blob
		fileData: undefined as string | undefined,
		// Only for the compressed logs
		binary: undefined as ArrayBuffer | undefined,
		fileDataEdited: undefined as string | undefined,

		previewConfig: [
			{
				extensions: [
					"png",
					"jpg",
					"jpeg",
					"webp",
					"avif",
					"gif",
					"svg",
					"bmp",
					"ico",
				],
				type: "image",
				downloadType: "objectUrl",
			},
			{
				extensions: ["mp3", "wav", "m4a", "flac", "aac", "opus"],
				type: "audio",
				downloadType: "objectUrl",
			},
			{
				extensions: ["mp4", "ogg", "webm", "mov", "m4v"],
				type: "video",
				downloadType: "objectUrl",
			},
			{
				extensions: ["pdf"],
				type: "pdf",
				downloadType: "objectUrl",
			},
			{
				extensions: ["txt"],
				type: "text",
				downloadType: "text",
			},
			{
				extensions: ["md"],
				type: "markdown",
				downloadType: "text",
			},
			{
				extensions: ["csv"],
				type: "csv",
				downloadType: "text",
			},
			{
				extensions: ["json"],
				type: "json",
				downloadType: "text",
			},
			{
				extensions: ["html", "htm"],
				type: "html",
				downloadType: "text",
			},
			{
				extensions: ["log.gz"],
				type: "logs",
				downloadType: "blob",
			},
			{
				extensions: ["eml"],
				type: "email",
				downloadType: "text",
			},
		],
	}),
	methods: {
		getType(filename: string) {
			for (const config of this.previewConfig) {
				for (const extension of config.extensions) {
					if (filename.toLowerCase().endsWith(`.${extension}`)) {
						return { type: config.type, downloadType: config.downloadType };
					}
				}
			}

			// Shown as text, unless the content is binary
			return {
				type: "unknown",
				downloadType: "text",
			};
		},
		async openFile(file: Row) {
			const config = this.getType(file.name);
			const unknown = config.type === "unknown";
			const large = file.sizeRaw > (unknown ? 5 : 200) * 1024 * 1024;

			this.abortControl?.abort();
			this.release();
			const controller = new AbortController();
			this.abortControl = controller;

			// This needs to be set before download to open the modal
			this.filename = file.name;
			this.file = file;
			this.open = true;
			// Closing goes back to the folder, not to every file seen before
			const change = this.$route.params.file ? "replace" : "push";
			await this.$router[change]({
				name: "files-file",
				query: this.$route.query,
				params: {
					bucket: this.$route.params.bucket,
					folder: this.$route.params.folder || ROOT_FOLDER,
					file: file.nameHash,
				},
			});
			if (controller.signal.aborted) return;
			if (large) {
				this.type = "none";
				return;
			}
			this.type = config.type;

			const response = await apiHandler
				.downloadFile(
					this.selectedBucket,
					file.key,
					// Decoded here, to know if it's really text
					{ downloadType: "blob" },
					(progressEvent) => {
						this.downloadProgress =
							progressEvent.loaded / (progressEvent.total || file.sizeRaw);
					},
					controller,
				)
				.catch((error) => {
					if (!controller.signal.aborted)
						this.q.notify({
							message: `Cannot open ${file.name}: ${statusOf(error) === 404 ? "it no longer exists" : messageOf(error)}`,
							type: "negative",
						});
					return null;
				});
			if (controller.signal.aborted) return;
			if (!response) {
				this.open = false;
				return;
			}

			if (config.downloadType === "objectUrl") {
				// Browsers only show SVG images with the right type
				const type = /\.svg$/i.test(file.name) ? "image/svg+xml" : "";
				this.fileData = URL.createObjectURL(
					new Blob([response.data], { type }),
				);
			} else if (config.downloadType === "blob") this.binary = response.data;
			else {
				const { text, binary, editable } = readText(response.data);
				if (unknown) this.type = binary ? "none" : "text";
				this.fileData = text;
				this.editable = editable && this.type !== "email";
				this.notUtf8 = !editable && !binary;
				// Proxies can mark it as weak when they compress the answer
				this.etag = String(response.headers?.etag ?? "").replace(
					/^(W\/)?"|"$/g,
					"",
				);
			}
		},
		step(direction: number) {
			const next = this.siblings[this.at + direction];
			if (next && !this.editMode) this.$emit("navigate", next);
		},
		onKey(event: KeyboardEvent) {
			const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
			if (
				step &&
				this.open &&
				!(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) &&
				!(event.target as HTMLElement).closest("input,textarea,audio,video")
			)
				this.step(step);
		},
		async download() {
			if (!this.file) return;
			try {
				await saveFile(this.selectedBucket, this.file.key);
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: `Download failed: ${messageOf(error)}`,
				});
			}
		},
		/** Asks before losing what was written. */
		confirmDiscard() {
			if (!this.dirty) return Promise.resolve(true);
			return new Promise<boolean>((resolve) =>
				this.q
					.dialog({
						title: "Discard your changes?",
						message: `What you wrote in "${this.filename}" isn't saved.`,
					})
					.onOk(() => {
						this.cancelEdit();
						resolve(true);
					})
					.onDismiss(() => resolve(false)),
			);
		},
		async requestClose() {
			if (await this.confirmDiscard()) this.open = false;
		},
		beforeUnload(event: BeforeUnloadEvent) {
			if (this.dirty) event.preventDefault();
		},
		/** Clears the previous file. */
		release() {
			if (this.fileData?.startsWith("blob:"))
				URL.revokeObjectURL(this.fileData);
			this.type = undefined;
			this.fileData = undefined;
			this.binary = undefined;
			this.editable = false;
			this.notUtf8 = false;
			this.etag = undefined;
			this.downloadProgress = 0;
		},
		close() {
			if (this.abortControl) {
				this.abortControl.abort();
			}

			this.cancelEdit();

			const { bucket, folder, file } = this.$route.params;
			if (file) {
				const parent = this.$router.resolve({
					name: folder === ROOT_FOLDER ? "files-home" : "files-folder",
					query: this.$route.query,
					params: folder === ROOT_FOLDER ? { bucket } : { bucket, folder },
				});
				// So the back button doesn't open it again
				if (window.history.state?.back === parent.fullPath) this.$router.back();
				else this.$router.replace(parent);
			}

			this.release();
			this.filename = undefined;
			this.file = undefined;
			this.abortControl = undefined;
		},
		markdownParser(text: string) {
			return marked.parse(text, { async: false });
		},
		// Edit functions
		enableEdit: function () {
			this.fileDataEdited = this.fileData ?? "";
			this.editMode = true;
		},
		cancelEdit: function () {
			this.editMode = false;
			this.fileDataEdited = undefined;
		},
		jsonText(text: string) {
			// Files with lines are already readable, and formatting changes big numbers
			if (text.trim().includes("\n")) return text;
			try {
				return JSON.stringify(JSON.parse(text.replace(/^\uFEFF/, "")), null, 2);
			} catch {
				return text;
			}
		},
		validateEdit: (type: string | undefined, content: string) => {
			if (type === "json") {
				try {
					JSON.parse(content.replace(/^\uFEFF/, ""));
					return true;
				} catch (e) {
					return false;
				}
			}

			return true;
		},
		async saveEdit() {
			// Two at the same time would conflict with each other
			if (this.saving || !this.editMode) return;
			this.saving = true;
			try {
				await this.writeEdit();
			} finally {
				this.saving = false;
			}
		},
		async writeEdit() {
			const isValid = this.validateEdit(this.type, this.fileDataEdited ?? "");
			if (!isValid) {
				this.q.notify({
					type: "negative",
					message: `Content is not valid ${this.type}.`,
				});
				return;
			}

			const file = this.file;
			if (!file) return;
			const notif = this.q.notify({
				spinner: true,
				message: "Updating file...",
				caption: "0%",
				timeout: 0,
			});

			const bucket = this.selectedBucket;
			const { key } = file;
			const content = this.fileDataEdited ?? "";
			const text = keepLineEndings(this.fileData ?? "", content);
			let etag: string | undefined;
			try {
				// Not every listing includes the metadata, and uploading replaces it
				const { httpMetadata, customMetadata } = await apiHandler.headFile(
					bucket,
					key,
				);
				const newFile = new Blob([text], {
					type: String(httpMetadata?.contentType ?? ""),
				});
				const { data } = await apiHandler.uploadObjects(
					newFile,
					key,
					bucket,
					(progress) => {
						notif({
							caption: `${Math.floor((progress.loaded * 100) / (newFile.size || 1))}%`,
						});
					},
					{ httpMetadata, customMetadata, etag: this.etag || undefined },
				);
				etag = data?.etag;
			} catch (error) {
				if (statusOf(error) === 409) {
					notif({
						type: "negative",
						spinner: false,
						caption: "",
						message: "This file was changed by someone else",
						timeout: 5000,
					});
					this.q
						.dialog({
							title: "This file was changed by someone else",
							message:
								"Save your version anyway? The changes of the other person are lost.",
						})
						.onOk(() => {
							if (this.file !== file || !this.editMode) return;
							this.etag = undefined;
							this.saveEdit();
						});
					return;
				}
				notif({
					type: "negative",
					spinner: false,
					caption: "",
					message: `Could not update the file: ${messageOf(error)}`,
					timeout: 5000,
				});
				return;
			}

			notif({
				spinner: false, // we reset the spinner setting so the icon can be displayed
				caption: "100%",
				message: "File updated!",
				timeout: 5000, // we will timeout it in 5s
			});

			this.$bus.emit("fetchFiles");
			// Closed, or something else is being edited since
			if (
				!this.open ||
				!this.editMode ||
				this.file !== file ||
				this.selectedBucket !== bucket
			)
				return;
			if (this.fileDataEdited !== content) {
				// Written while it was saving, the next save starts from this one
				this.fileData = text;
				this.etag = etag;
				return;
			}
			this.cancelEdit();
			this.openFile(file);
		},
	},
	mounted() {
		this.stopGuard = this.$router.beforeEach(() => this.confirmDiscard());
		window.addEventListener("beforeunload", this.beforeUnload);
		window.addEventListener("keydown", this.onKey);
	},
	beforeUnmount() {
		this.stopGuard();
		window.removeEventListener("beforeunload", this.beforeUnload);
		window.removeEventListener("keydown", this.onKey);
	},
	computed: {
		rows(): string[][] {
			return this.type === "csv"
				? parseCsv(this.fileData ?? "", this.maxRows + 1)
				: [];
		},
		at(): number {
			return this.siblings.findIndex(({ key }) => key === this.file?.key);
		},
		dirty(): boolean {
			return this.editMode && this.fileDataEdited !== (this.fileData ?? "");
		},
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
	},
	setup() {
		return {
			safeMarkup: (markup: string) =>
				DOMPurify.sanitize(markup, {
					ALLOWED_TAGS: [
						"table",
						"tr",
						"td",
						"th",
						"thead",
						"tbody",
						"br",
						"p",
						"pre",
						"h1",
						"h2",
						"h3",
						"h4",
						"h5",
						"h6",
						"b",
						"i",
						"strong",
						"em",
						"del",
						"blockquote",
						"ul",
						"ol",
						"li",
						"hr",
						"code",
						"a",
					],
					ALLOWED_ATTR: ["href"],
				}),
			mainStore: useMainStore(),
			q: feedback,
		};
	},
});
</script>

<style lang="scss">
.preview-image {
  max-width: 100%;
  height: auto;
  display: block;
  margin: auto;
}

.markdown > img {
  width: 100%;
  height: auto;
}

.file-edit textarea{min-height:55dvh;font-family:monospace;}
</style>
