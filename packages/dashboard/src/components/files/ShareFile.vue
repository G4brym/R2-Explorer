<template>

  <UiModal v-model="createShareModal" @hide="resetCreate">
    <article class="card" style="width:460px;">
      <section class="section row items-center">
        <UiIcon icon="share" color="blue" text-color="white" />
        <span class="ml-2 text-h6">{{editing?'Edit share':row?.type==='folder'?'Share folder':'Share File'}}</span>
      </section>

      <section class="section" v-if="row">
        <div class="text-subtitle2 mb-2"><div v-if="row.type==='folder'">All current and future files under this path will be public to link holders.</div>Path: <code>{{ row.name }}</code></div>

        <UiField
          v-model.number="expiresInHours"
          type="number"
          label="Expires in (hours, 0 = never)"
          :hint="editing?'Blank keeps current expiry; 0 removes it':'Leave as 0 for permanent link'"
          min="0"
          class="mb-2"
        />
        <div class="flex gap-2 mb-4"><button v-for="(hours,label) in {'1 day':24,'7 days':168,'30 days':720,Never:0}" :key="label" type="button" class="chip" :aria-pressed="expiresInHours===hours" @click="expiresInHours=hours">{{label}}</button></div>

        <UiField
          v-model="password"
          type="password"
          label="Password (optional)"
          :hint="editing?'Leave empty to keep password':'Leave empty for no password protection'"
          class="mb-4"
        />

        <label v-if="editing && !password"><input type="checkbox" v-model="removePassword" /> Remove password</label>
        <UiField
          v-model.number="maxDownloads"
          type="number"
          label="Max Downloads (optional)"
          hint="Leave as 0 for unlimited downloads"
          min="0"
          class="mb-4"
        />

        <div v-if="shareUrl" class="mt-4 p-4 bg-muted rounded-lg">
          <div class="text-subtitle2 mb-2">Share Link Created!</div>
          <div class="flex items-center">
            <UiField
              v-model="shareUrl"
              readonly
              dense
              outlined
              class="col"
            />
            <UiAction
              flat
              round
              dense
              icon="content_copy"
              color="primary"
              class="ml-2"
              @click="copyToClipboard(shareUrl)"
            >
              <span class="sr-only">Copy to clipboard</span>
            </UiAction>
          </div>
          <div v-if="expiresAt" class="text-caption mt-2">
            Expires: {{ formatExpiry(expiresAt) }}
          </div>
        </div>
      </section>

      <footer class="actions" align="right">
        <UiAction flat label="Close" color="primary" data-dismiss />
        <UiAction
          v-if="!shareUrl"
          flat
          :label="editing?'Save changes':'Create Link'"
          color="blue"
          :loading="loading"
          @click="createShare"
        />
      </footer>
    </article>
  </UiModal>


  <UiModal v-model="manageSharesModal" @hide="resetManage">
    <article class="card" style="width:840px;">
      <section class="section row items-center">
        <UiIcon icon="link" color="blue" text-color="white" />
        <span class="ml-2 text-h6">Manage Share Links</span>
        <span class="grow" />
        <UiAction icon="close" flat round dense data-dismiss />
      </section>

      <section class="section">
        <div>{{shares.length}} loaded · {{shares.reduce((sum,s)=>sum+s.currentDownloads,0)}} downloads</div>
        <div v-if="loadingShares" class="skeleton"/>
        <p v-else-if="!shares.length" class="p-4">No share links yet.</p>
        <article class="share-row" v-for="entry of shares" :key="entry.shareId">
          <div class="min-w-0"><strong>{{entry.key}}</strong><a :href="entry.shareUrl" target="_blank" rel="noreferrer" class="block truncate">{{entry.shareUrl}}</a><small>Created {{formatExpiry(entry.createdAt)}} {{entry.hasPassword?'· Password protected':''}}</small></div>
          <div>{{entry.missing?'File missing':entry.isExpired?'Expired':'Active'}} · {{entry.currentDownloads}} <span v-if="entry.maxDownloads">/ {{entry.maxDownloads}}</span><span v-else>/ ∞</span></div>
          <div class="flex"><UiAction round icon="content_copy" aria-label="Copy link" @click="copyToClipboard(entry.shareUrl)"/><UiAction round icon="edit" aria-label="Edit share" @click="editShare(entry)"/><UiAction round icon="delete" aria-label="Revoke share" @click="deleteShare(entry)"/></div>
        </article>
        <UiAction v-if="cursor" flat label="Load more shares" :loading="loadingShares" @click="loadShares(cursor)"/>
      </section>
    </article>
  </UiModal>
</template>

<script lang="ts">
import { apiHandler, messageOf } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import type { Share } from "src/types";
import { defineComponent } from "vue";

type Target = { key: string; name: string; type?: string };

export default defineComponent({
	name: "ShareFile",
	data: () => ({
		row: null as Target | null,
		createShareModal: false,
		request: 0,
		manageSharesModal: false,
		loading: false,
		loadingShares: false,
		expiresInHours: 0 as number | null,
		password: "",
		maxDownloads: 0,
		shareUrl: "",
		shareId: "",
		expiresAt: undefined as number | undefined,
		shares: [] as Share[],
		editing: null as string | null,
		removePassword: false,
		cursor: null as string | null,
	}),
	methods: {
		openCreateShare: function (row: Target) {
			this.createShareModal = true;
			this.row = row;
		},
		openManageShares: async function () {
			this.manageSharesModal = true;
			await this.loadShares();
		},
		editShare(row: Share) {
			this.editing = row.shareId;
			this.maxDownloads = row.maxDownloads || 0;
			this.expiresInHours = null;
			this.openCreateShare({ ...row, name: row.key });
		},
		loadShares: async function (cursor?: string | null) {
			this.loadingShares = true;
			try {
				const response = await apiHandler.listShares(
					this.selectedBucket,
					cursor,
				);
				this.cursor = response.data.cursor;
				this.shares = cursor
					? [...this.shares, ...response.data.shares]
					: response.data.shares;
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: "Failed to load shares",
					caption: messageOf(error),
				});
			} finally {
				this.loadingShares = false;
			}
		},
		createShare: async function () {
			const { row } = this;
			if (!row) return;
			this.loading = true;
			const request = this.request;
			try {
				const options: {
					shareId?: string;
					password?: string;
					expiresIn?: number;
					maxDownloads?: number;
				} = {};
				const hours = Number(this.expiresInHours);
				// An empty number field is an empty string
				const typed = ![null, ""].includes(
					this.expiresInHours as string | null,
				);
				const downloads = Number(this.maxDownloads);
				if (
					!(hours >= 0) ||
					!(downloads >= 0) ||
					!Number.isInteger(downloads)
				) {
					this.q.notify({
						type: "negative",
						message: "Use 0 or more for the hours and the downloads",
					});
					return;
				}
				if (this.editing) {
					options.shareId = this.editing;
					if (this.removePassword) options.password = "";
				}

				if (hours > 0 || (this.editing && typed && hours === 0)) {
					options.expiresIn = hours * 3600; // Convert hours to seconds
				}

				if (this.password) {
					options.password = this.password;
				}

				// Omitted keeps the current limit when editing, 0 removes it
				if (this.maxDownloads > 0 || this.editing) {
					options.maxDownloads = this.maxDownloads || 0;
				}

				const response = await apiHandler.createShareLink(
					this.selectedBucket,
					row.key,
					options,
				);

				// The popup was closed, it may be open for another file by now
				if (request !== this.request) return;

				if (this.editing) {
					this.createShareModal = false;
					await this.loadShares();
					return;
				}
				this.shareUrl = response.data.shareUrl;
				this.shareId = response.data.shareId;
				this.expiresAt = response.data.expiresAt;

				this.q.notify({
					type: "positive",
					message: "Share link created!",
				});
			} catch (error) {
				this.q.notify({
					type: "negative",
					message: "Failed to create share link",
					caption: messageOf(error),
				});
			} finally {
				if (request === this.request) this.loading = false;
			}
		},
		deleteShare: async function (share: Share) {
			this.q
				.dialog({
					title: "Revoke Share Link",
					message: `Are you sure you want to revoke this share link for "${share.key}"?`,
				})
				.onOk(async () => {
					try {
						await apiHandler.deleteShareLink(
							this.selectedBucket,
							share.shareId,
						);
						this.q.notify({
							type: "positive",
							message: "Share link revoked",
						});
						await this.loadShares();
					} catch (error) {
						this.q.notify({
							type: "negative",
							message: "Failed to revoke share link",
							caption: messageOf(error),
						});
					}
				});
		},
		copyToClipboard: async function (text: string) {
			try {
				await navigator.clipboard.writeText(text);
			} catch {
				this.q.notify({
					type: "negative",
					message: "Copy the link manually",
				});
				return;
			}
			this.q.notify({
				type: "positive",
				message: "Copied to clipboard!",
				timeout: 1000,
			});
		},
		formatExpiry: (timestamp: number) => new Date(timestamp).toLocaleString(),
		resetCreate: function () {
			this.request++;
			this.createShareModal = false;
			this.loading = false;
			this.expiresInHours = 0;
			this.password = "";
			this.maxDownloads = 0;
			this.shareUrl = "";
			this.shareId = "";
			this.expiresAt = undefined;
			this.editing = null;
			this.removePassword = false;
			this.row = null;
		},
		resetManage: function () {
			this.manageSharesModal = false;
			this.loadingShares = false;
			this.shares = [];
		},
	},
	watch: {
		// The open popup is about files that are no longer on screen
		selectedBucket: function () {
			this.createShareModal = false;
			this.manageSharesModal = false;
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
