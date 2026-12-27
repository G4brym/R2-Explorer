<template>
  <UiModal
    v-model="open"
    side title="File preview"
    @hide="close"
  >
    <article class="card flex column">
      <section class="section row items-center p-3 " style="font-size: 20px">

        <div class="truncate grow" :title="filename">{{ filename }}</div>

        <template v-if="editMode">
          <UiAction icon="delete" label="Cancel" size="md" class="ml-4" color="red" dense @click="cancelEdit" />
          <UiAction icon="save" label="Save" size="md" class="ml-4" color="green" dense @click="saveEdit" />
        </template>
        <template v-else>
          <UiAction v-if="['text','markdown','csv','html','json'].includes(type) && mainStore.canWrite($route.params.bucket,file?.key)" icon="edit" label="Edit" size="md" class="ml-4" color="orange" dense @click="enableEdit" />
        </template>

        <span class="grow" />
        <UiAction icon="close" size="md" round dense data-dismiss />
      </section>

      <section class="section scroll" style="flex: 1">
        <template v-if="fileData === undefined && type">

          <div class="text-center my-6">
            <div class="skeleton"/>
          </div>

          <div class="text-center my-6">
            <progress stripe size="10px" :value="downloadProgress" />
          </div>

        </template>
        <template v-else>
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
            <pdf-viewer :pdfUrl="fileData" />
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
            <pre v-text="JSON.stringify(fileData, null, 2)"></pre>
          </template>

          <template v-else-if="type === 'html'">
            <pre v-html="safeMarkup(fileData)"></pre>
          </template>

          <template v-else-if="type === 'markdown'">
            <div class="markdown" v-html="safeMarkup(markdownParser(fileData))"></div>
          </template>

          <template v-else-if="type === 'csv'">
            <div class="markdown" v-html="safeMarkup(csvParser(fileData))"></div>
          </template>

          <template v-else-if="type === 'logs'">
            <log-gz :filedata="fileData" />
          </template>

          <template v-else-if="type === 'email'">
            <email-viewer :filedata="fileData" />
          </template>

          <template v-else-if="fileData">
            <div class="flex column" style="height: 100%; flex-wrap: nowrap; max-width: 100%; line-break: anywhere;">
              <article class="card bg-muted" flat square>
                <section class="section">
                  Unknown file type. Showing plain text.
                </section>
              </article>
              <div class="file-edit">
                <div style="white-space:pre-wrap" v-text="fileData"></div>
              </div>
            </div>
          </template>
        </template>
      </section>
    </article>
  </UiModal>
</template>

<script>
import EmailViewer from "components/preview/EmailViewer.vue";
import { defineAsyncComponent } from "vue";
const PdfViewer = defineAsyncComponent(() => import("./PdfViewer.vue"));
import LogGz from "components/preview/logGz.vue";
import DOMPurify from "dompurify";
import {
	ROOT_FOLDER,
	apiHandler,
	bytesToMegabytes,
	decode,
} from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { parseMarkdown } from "src/parsers/markdown";
import { useMainStore } from "stores/main-store";

export default {
	components: {
		LogGz,
		PdfViewer,
		EmailViewer,
	},
	data: () => ({
		open: false,
		editMode: false,

		downloadProgress: 0,
		abortControl: undefined,
		type: undefined,
		file: undefined,
		filename: undefined,
		fileData: undefined,
		fileDataEdited: undefined,

		previewConfig: [
			{
				extensions: ["png", "jpg", "jpeg", "webp", "avif"],
				type: "image",
				downloadType: "objectUrl",
			},
			{
				extensions: ["mp3"],
				type: "audio",
				downloadType: "objectUrl",
			},
			{
				extensions: ["mp4", "ogg"],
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
				extensions: ["html"],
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
		getType(filename) {
			for (const config of this.previewConfig) {
				for (const extension of config.extensions) {
					if (filename.toLowerCase().endsWith(extension)) {
						return { type: config.type, downloadType: config.downloadType };
					}
				}
			}

			// Open unknown files as text
			return {
				type: "unknown",
				downloadType: "text",
			};
		},
		async openFile(file) {
			if (file.sizeRaw > 200 * 1024 * 1024) {
				this.q.notify({
					message: "File is too big to preview.",
					color: "orange",
				});

				return;
			}

			const previewConfig = this.getType(file.name);
			// if (previewConfig === undefined) {
			//   this.q.notify({
			//     message: "File preview is not supported.",
			//     color: "orange"
			//   });
			//
			//   return;
			// }

			this.abortControl?.abort();
			const controller = new AbortController();
			this.abortControl = controller;

			await this.$router.push({
				name: "files-file",
				query: this.$route.query,
				params: {
					bucket: this.$route.params.bucket,
					folder: this.$route.params.folder || ROOT_FOLDER,
					file: file.nameHash,
				},
			});

			// This needs to be set before download to open the modal
			this.filename = file.name;
			this.file = file;
			this.open = true;

			if (previewConfig) {
				this.type = previewConfig.type;

				const response = await apiHandler
					.downloadFile(
						this.$route.params.bucket,
						file.key,
						previewConfig,
						(progressEvent) => {
							this.downloadProgress =
								progressEvent.loaded / progressEvent.total;
						},
						controller,
					)
					.catch(() => null);
				if (controller.signal.aborted) return;
				if (!response) {
					this.q.notify({
						message: "Cannot download preview",
						type: "negative",
					});
					this.open = false;
					return;
				}

				let data;
				if (previewConfig.downloadType === "objectUrl") {
					const blob = new Blob([response.data]);
					data = URL.createObjectURL(blob);
				} else if (previewConfig.downloadType === "blob") {
					data = response.data;
				} else {
					data = response.data;
				}

				this.fileData = data;
			}
		},
		close() {
			if (this.abortControl) {
				this.abortControl.abort();
			}

			this.cancelEdit();

			// console.log('call')
			if (this.$route.params.file) {
				if (this.$route.params.folder === ROOT_FOLDER) {
					// File was in root folder, mount files home
					this.$router.push({
						name: "files-home",
						query: this.$route.query,
						params: {
							bucket: this.$route.params.bucket,
						},
					});
				} else {
					// File was in folder, mount that folder
					this.$router.push({
						name: "files-folder",
						query: this.$route.query,
						params: {
							bucket: this.$route.params.bucket,
							folder: this.$route.params.folder,
						},
					});
				}
			}

			if (
				typeof this.fileData === "string" &&
				this.fileData.startsWith("blob:")
			)
				URL.revokeObjectURL(this.fileData);
			this.type = undefined;
			this.fileData = undefined;
			this.filename = undefined;
			this.abortControl = undefined;
			this.downloadProgress = 0;
		},
		markdownParser(text) {
			return parseMarkdown(text);
		},
		csvParser: (text) => {
			let result = "";
			const rows = text.split("\n");
			if (rows.length === 0) {
				return "<h2>Empty csv</h2>";
			}

			for (const [index, row] of rows.entries()) {
				let line = "";
				const columns = row
					.split(/(\s*"[^"]+"\s*|\s*[^,]+|,)(?=,|$)/g)
					.filter((item) => {
						return item !== "" && item !== ",";
					});

				for (const col of columns) {
					if (index === 0) {
						line += `<th>${col.replaceAll('"', "")}</th>`;
					} else {
						line += `<td>${col.replaceAll('"', "")}</td>`;
					}
				}

				result += `<tr>${line}</tr>`;
			}

			return `<table class="table">${result}</table>`;
		},

		// Edit functions
		enableEdit: function () {
			if (typeof this.fileData === "object") {
				this.fileDataEdited = JSON.stringify(this.fileData, null, 2);
			} else {
				this.fileDataEdited = this.fileData;
			}
			this.editMode = true;
		},
		cancelEdit: function () {
			this.editMode = false;
			this.fileDataEdited = undefined;
		},
		validateEdit: (type, content) => {
			if (type === "json") {
				try {
					JSON.parse(content);
					return true;
				} catch (e) {
					return false;
				}
			}

			return true;
		},
		saveEdit: async function () {
			const isValid = this.validateEdit(this.type, this.fileDataEdited);
			if (!isValid) {
				this.q.notify({
					type: "negative",
					message: `Content is not valid ${this.type}.`,
				});
				return;
			}

			const notif = this.q.notify({
				group: false,
				spinner: true,
				message: "Updating file...",
				caption: "0%",
				timeout: 0,
			});

			const bucket = this.selectedBucket;
			const file = this.file;
			const { key } = file;
			const content = this.fileDataEdited;
			try {
				// Not every listing includes the metadata, and uploading replaces it
				const { httpMetadata, customMetadata } = await apiHandler.headFile(
					bucket,
					key,
				);
				const newFile = new Blob([content], {
					type: httpMetadata?.contentType ?? "",
				});
				await apiHandler.uploadObjects(
					newFile,
					key,
					bucket,
					(progress) => {
						notif({
							caption: `${Math.floor((progress.loaded * 100) / newFile.size)}%`,
						});
					},
					{ httpMetadata, customMetadata },
				);
			} catch (error) {
				notif({
					type: "negative",
					spinner: false,
					caption: "",
					message: `Could not update the file: ${error.message}`,
					timeout: 5000,
				});
				return;
			}

			notif({
				icon: "done", // we add an icon
				spinner: false, // we reset the spinner setting so the icon can be displayed
				caption: "100%",
				message: "File updated!",
				timeout: 5000, // we will timeout it in 5s
			});

			this.$bus.emit("fetchFiles");
			// Closed, or something else is being edited since
			if (
				!this.open ||
				this.file !== file ||
				this.selectedBucket !== bucket ||
				this.fileDataEdited !== content
			)
				return;
			this.cancelEdit();
			this.openFile(file);
		},
	},
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
	},
	setup() {
		return {
			safeMarkup: (markup) =>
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
};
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
