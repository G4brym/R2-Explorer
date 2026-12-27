<template>
  <template v-if="this.file">
  <div>
    <article class="card">
      <section class="section " vertical>
          <div unelevated>
            <UiAction push icon="arrow_back" :to="{ name: `email-folder`, params: { bucket: $route.params.bucket, folder: $route.params.folder }}">
              <span class="sr-only">Back</span>
            </UiAction>






            <template v-if="fileHead">
              <UiAction push icon="mark_email_unread" aria-label="Mark email as unread" @click="markAsUnread" v-if="fileHead.customMetadata.read === 'true'">
                <span class="sr-only">Mark email as unread</span>
              </UiAction>
              <UiAction push icon="mark_email_read" aria-label="Mark email as read" @click="markAsRead" v-else>
                <span class="sr-only">Mark email as read</span>
              </UiAction>
            </template>
          </div>
      </section>

      <section class="section" vertical>
        <h5 class="font-18 my-0">{{ file.subject }}</h5>
      </section>

      <section horizontal class="section px-2">
        <div class="d-flex row">
          <UiIcon name="account_circle" size="xl" class="mr-2"/>
          <div class="d-flex column">
            <span>{{ file.from.name }} <small class="text-muted">&lt;{{ file.from.address }}></small></span>
            <span>to {{ file.to[0].address }}</span>
          </div>
        </div>

        <div class="ml-auto">
          <small class="">{{ file.date }} ({{timeSince(new Date(file.date))}})</small>
        </div>
      </section>

      <footer class="actions" vertical>
        <div class="overflow-auto d-block email-wrapper">
          <iframe v-if="srcdoc" frameborder="0" scrolling="no" class="w-100 d-block" @load="contentFinishedLoading"
                  ref="renderWindow"
                  id="renderWindow"
                  :srcdoc="srcdoc"
                  sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
                  csp="script-src 'none'"
          />
          <div v-else style="white-space:pre-wrap" v-text="file.text"></div>
        </div>
      </footer>


      <footer class="actions" vertical v-if="attachments.length > 0">
        <hr/>
        <h6 class="my-4">Attachments</h6>

        <div class="row attachments">
            <div v-for="attachment of file.attachments" class="col-md-4 col-sm-12" :key="attachment.filename">

              <article class="card">
                <section class="section p-2 flex" style="align-items: center">
                  <UiIcon name="description" size="md" color="blue" class="mr-2"/>
                  {{ attachment.filename }}
                  <UiAction color="white" text-color="black" icon="download" class="mr-0 ml-auto" @click="downloadAtt(attachment)" />
                </section>
              </article>

            </div>
        </div>
      </footer>
    </article>

  </div>
  </template>

    <template v-else>
      <div class="text-center my-6">
        <div class="skeleton"/>
      </div>
    </template>

</template>

<script>
import { api } from "boot/axios";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";
import { apiHandler, decode, encode, timeSince } from "../../appUtils";

export default defineComponent({
	name: "EmailFolderPage",
	data: () => ({
		srcdoc: null,
		file: null,
		fileHead: null,
		timeInterval: null,
		attachments: [],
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
		timeSince,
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
			const fileName = decode(this.selectedFile);

			const fileData = await apiHandler.downloadFile(
				this.selectedBucket,
				this.filePath,
				{},
			);

			const filename = fileName.split(".json")[0];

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
					att.downloadUrl = `${this.mainStore.serverUrl}/api/buckets/${this.selectedBucket}/${encode(`.r2-explorer/emails/${this.selectedFolder}/${filename}/${att.filename}`)}`;

					let contentId = att.contentId;
					if (contentId) {
						if (contentId.startsWith("<") && contentId.endsWith(">")) {
							contentId = contentId.substring(1, contentId.length - 1);
						}

						const matchString = `cid:${contentId}`;
						if (htmlContent.includes(matchString)) {
							htmlContent = htmlContent.replaceAll(
								`cid:${contentId}`,
								att.downloadUrl,
							);
							att.display = false;
						}
					}
				}

				this.srcdoc = htmlContent;
			}

			this.attachments = fileData.data.attachments.filter((obj) => obj.display);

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
		downloadAtt: (attachment) => {
			// return
			const link = document.createElement("a");
			link.download = attachment.filename;

			link.href = attachment.downloadUrl;

			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
		},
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

<style scoped lang="scss">
iframe {
  width: 100%;
}

.attachments {
  gap: 10px;

  @media (max-width: 992px) {
    flex-direction: column;
  }
}
</style>
