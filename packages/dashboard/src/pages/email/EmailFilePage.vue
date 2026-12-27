<template>
  <section class="browser email">
    <template v-if="file">
      <div class="flex gap-2 mb-5">
        <UiAction round icon="arrow_back" aria-label="Back" :to="{ name: `email-folder`, params: { bucket: $route.params.bucket, folder: $route.params.folder }}"/>
        <template v-if="fileHead">
          <UiAction v-if="fileHead.customMetadata.read === 'true'" round icon="mark_email_unread" aria-label="Mark email as unread" @click="markAsUnread"/>
          <UiAction v-else round icon="mark_email_read" aria-label="Mark email as read" @click="markAsRead"/>
        </template>
      </div>
      <h1 class="break-words">{{ file.subject }}</h1>
      <header class="email-meta">
        <div class="min-w-0 break-words">
          <div><strong>{{ file.from.name }}</strong> <span class="muted">&lt;{{ file.from.address }}&gt;</span></div>
          <div class="muted">to {{ file.to[0]?.address }}</div>
        </div>
        <time class="muted" :datetime="file.date">{{ new Date(file.date).toLocaleString() }}</time>
      </header>
      <iframe v-if="srcdoc" ref="renderWindow" title="Email content" scrolling="no" @load="contentFinishedLoading"
              :srcdoc="srcdoc"
              sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
              csp="script-src 'none'"/>
      <div v-else class="whitespace-pre-wrap" v-text="file.text"></div>
      <section v-if="attachments.length" class="mt-6">
        <h2 class="mb-3">Attachments</h2>
        <div class="attachments">
          <div v-for="attachment of attachments" :key="attachment.filename">
            <UiIcon name="description"/><span class="truncate grow" :title="attachment.filename">{{ attachment.filename }}</span>
            <UiAction round icon="download" :aria-label="`Download ${attachment.filename}`" @click="downloadAtt(attachment)"/>
          </div>
        </div>
      </section>
    </template>
    <div v-else class="skeleton"/>
  </section>
</template>

<script>
import { api } from "boot/axios";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";
import { apiHandler, decode, encode } from "../../appUtils";

export default defineComponent({
	name: "EmailFolderPage",
	data: () => ({
		srcdoc: null,
		file: null,
		fileHead: null,
		timeInterval: null,
		attachments: [],
		objectUrls: [],
	}),
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
		selectedFolder: function () {
			return this.$route.params.folder;
		},
		selectedFile: function () {
			return this.$route.params.file;
		},
		filePath: function () {
			const fileName = decode(this.selectedFile);
			return `.r2-explorer/emails/${this.selectedFolder}/${fileName}`;
		},
	},
	watch: {
		selectedBucket(newVal) {
			this.$router.push({
				name: "email-folder",
				params: { bucket: newVal, folder: encode(this.selectedFolder) },
			});
		},
	},
	methods: {
		contentFinishedLoading() {
			clearInterval(this.timeInterval);
			this.timeInterval = null;

			this.resizeIframe();
		},
		resizeIframe() {
			if (this.$refs.renderWindow) {
				this.$refs.renderWindow.style.height = `${
					this.$refs.renderWindow.contentWindow.document.documentElement
						.scrollHeight
				}px`;
			}
		},

		fetchEmail: async function () {
			const fileData = await apiHandler.downloadFile(
				this.selectedBucket,
				this.filePath,
				{},
			);

			this.file = fileData.data;
			let htmlContent = fileData.data.html;

			if (htmlContent) {
				// Add target blank to all links
				htmlContent = htmlContent.replaceAll(
					/<a(.*?)>(.*?)<\/a>/gi,
					'<a$1 target="_blank">$2</a>',
				);

				// Inject attachment url and replace in html to point to correct path
				for (const att of fileData.data.attachments) {
					att.display = true;

					let contentId = att.contentId;
					if (contentId) {
						if (contentId.startsWith("<") && contentId.endsWith(">")) {
							contentId = contentId.substring(1, contentId.length - 1);
						}

						const matchString = `cid:${contentId}`;
						if (htmlContent.includes(matchString)) {
							// Requests need the session header, so images are inlined as blobs
							try {
								const url = await this.attachmentUrl(att);
								this.objectUrls.push(url);
								htmlContent = htmlContent.replaceAll(matchString, url);
								att.display = false;
							} catch {
								// Keep it in the attachment list
							}
						}
					}
				}

				this.srcdoc = htmlContent;
			}

			this.attachments = (fileData.data.attachments || []).filter(
				(obj) => obj.display !== false,
			);

			apiHandler
				.headFile(this.selectedBucket, this.filePath)
				.then(async (obj) => {
					if (obj.customMetadata.read === "false") {
						this.fileHead = await apiHandler.updateMetadata(
							this.selectedBucket,
							this.filePath,
							{
								...obj.customMetadata,
								read: true,
							},
						);
					} else {
						this.fileHead = obj;
					}
				});

			setTimeout(() => {
				this.contentFinishedLoading();
			}, 10000);

			this.timeInterval = setInterval(() => {
				this.resizeIframe();
			}, 400);
		},
		markAsUnread: async function () {
			this.fileHead = await apiHandler.updateMetadata(
				this.selectedBucket,
				this.filePath,
				{
					...this.fileHead.customMetadata,
					read: false,
				},
			);

			this.q.notify({
				group: false,
				icon: "done", // we add an icon
				spinner: false, // we reset the spinner setting so the icon can be displayed
				message: "Email marked as unread!",
				timeout: 2500, // we will timeout it in 2.5s
			});
		},
		markAsRead: async function () {
			this.fileHead = await apiHandler.updateMetadata(
				this.selectedBucket,
				this.filePath,
				{
					...this.fileHead.customMetadata,
					read: true,
				},
			);

			this.q.notify({
				group: false,
				icon: "done", // we add an icon
				spinner: false, // we reset the spinner setting so the icon can be displayed
				message: "Email marked as read!",
				timeout: 2500, // we will timeout it in 2.5s
			});
		},
		attachmentUrl: async function (attachment) {
			const folder = this.filePath.replace(/\.json$/, "");
			const { data } = await apiHandler.downloadFile(
				this.selectedBucket,
				`${folder}/${attachment.filename}`,
				{ downloadType: "blob" },
			);
			return URL.createObjectURL(
				new Blob([data], { type: attachment.mimeType }),
			);
		},
		downloadAtt: async function (attachment) {
			try {
				const url = await this.attachmentUrl(attachment);
				const link = document.createElement("a");
				link.download = attachment.filename;
				link.href = url;
				link.click();
				setTimeout(() => URL.revokeObjectURL(url), 60000);
			} catch {
				this.q.notify({
					message: "Cannot download attachment",
					type: "negative",
				});
			}
		},
	},
	beforeUnmount() {
		clearInterval(this.timeInterval);
		for (const url of this.objectUrls) URL.revokeObjectURL(url);
	},
	created() {
		this.fetchEmail();
	},
	setup() {
		return {
			mainStore: useMainStore(),
			q: feedback,
		};
	},
});
</script>

<style scoped>
iframe {
  width: 100%;
  background: #fff;
  border-radius: 10px;
}
.email-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
  margin: 16px 0;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border);
}
.attachments {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
  gap: 10px;
}
.attachments > div {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 6px 6px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
</style>
