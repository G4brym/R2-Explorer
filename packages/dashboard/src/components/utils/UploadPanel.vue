<template>
  <article class="card upload-panel" v-if="uploads.items.length > 0" data-testid="upload-panel">
    <section class="section py-2 text-subtitle2">
      <button class="flex items-center justify-between w-full" :aria-expanded="!collapsed" @click="collapsed=!collapsed">Uploads ({{ uploads.items.length }}) <span>{{collapsed?"Expand":"Minimize"}}</span></button>
    </section>
    <div v-if="conflicts.length > 1" v-show="!collapsed" class="conflicts"><span class="w-full">{{conflicts.length}} names are already in use</span><Button variant="outline" @click="solve(conflicts,'replace')">Replace all</Button><Button variant="outline" @click="solve(conflicts,'keep')">Keep all</Button><Button variant="ghost" @click="conflicts.forEach(cancel)">Skip all</Button></div>
    <hr />
    <div v-show="!collapsed" separator class="items upload-list">
      <div class="list-item" v-for="item in uploads.items" :key="item.id" data-testid="upload-item">
        <span>
          <span class="item-label ellipsis" :title="`${item.bucket}/${item.key}`">{{ item.name }}</span>
          <progress v-if="item.status!=='conflict'" max="1"
            :value="progress(item)"
            :color="item.status === 'error' ? 'negative' : 'primary'"
            :aria-label="`Upload progress of ${item.name}`"
            class="my-1"
          />
          <span class="item-label" data-testid="upload-status">{{ describe(item) }}</span>
          <span v-if="item.error" caption class="item-label text-negative" role="alert">{{ item.error }}</span>
          <span v-if="item.status==='conflict'" class="conflicts"><Button variant="outline" @click="solve([item],'replace')">Replace</Button><Button variant="outline" @click="solve([item],'keep')">Keep both</Button><Button variant="ghost" @click="cancel(item)">Skip</Button></span>
        </span>
        <span>
          <div class="row no-wrap">
            <UiAction
              v-if="['queued', 'uploading'].includes(item.status)"
              flat round dense icon="pause" title="Pause" aria-label="Pause upload" @click="pause(item)"
            />
            <UiAction
              v-if="item.status === 'paused'"
              flat round dense icon="play_arrow" title="Resume" aria-label="Resume upload" @click="resume(item)"
            />
            <UiAction
              v-if="item.status === 'error'"
              flat round dense icon="refresh" title="Retry" aria-label="Retry upload" @click="resume(item)"
            />
            <UiAction
              v-if="item.status === 'needs-file'"
              flat round dense icon="attach_file" title="Select file to resume" aria-label="Select file to resume"
              @click="selectFile(item)"
            />
            <UiAction
              flat round dense icon="close" title="Cancel" aria-label="Cancel upload"
              :disable="['completing', 'cancelling'].includes(item.status)"
              @click="cancel(item)"
            />
          </div>
        </span>
      </div>
    </div>
  </article>
</template>

<script lang="ts">
import { Button } from "components/ui/button";
import { bytesToSize } from "src/appUtils";
import { defineComponent } from "vue";
import {
	type UploadItem,
	attachFile,
	cancel,
	pause,
	resume,
	solve,
	uploads,
} from "./uploadManager";

const LABELS: Partial<Record<UploadItem["status"], string>> = {
	queued: "Waiting",
	completing: "Finishing",
	paused: "Paused",
	conflict: "This name is already in use",
	error: "Failed",
	"needs-file": "Select the same file to resume",
	cancelling: "Cancelling",
};

function formatDuration(seconds: number) {
	const total = Math.ceil(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	if (hours > 0) return `${hours}h ${minutes}m`;
	return minutes > 0 ? `${minutes}m ${total % 60}s` : `${total}s`;
}

export default defineComponent({
	name: "UploadPanel",
	components: { Button },
	computed: {
		conflicts(): UploadItem[] {
			return this.uploads.items.filter((item) => item.status === "conflict");
		},
	},
	data: () => ({
		uploads,
		collapsed: false,
		picker: null as HTMLInputElement | null,
	}),
	methods: {
		attachFile,
		cancel,
		pause,
		resume,
		solve,
		progress(item: UploadItem) {
			return item.size > 0 ? item.loaded / item.size : 0;
		},
		describe(item: UploadItem) {
			const percent = `${Math.floor(this.progress(item) * 100)}%`;
			if (item.status === "conflict") return LABELS.conflict;
			if (item.status !== "uploading") {
				return `${LABELS[item.status]} · ${percent}`;
			}
			if (item.speed <= 0) return percent;
			const eta = formatDuration((item.size - item.loaded) / item.speed);
			// bytesToSize doesn't support values below 1
			const speed = bytesToSize(Math.max(1, item.speed));
			return `${percent} · ${speed}/s · ${eta} left`;
		},
		selectFile(item: UploadItem) {
			// Kept in the instance so it isn't garbage collected while choosing
			const picker = document.createElement("input");
			this.picker = picker;
			picker.type = "file";
			picker.onchange = () => {
				const file = picker.files?.[0];
				if (file) this.attachFile(item, file);
			};
			picker.click();
		},
	},
});
</script>

<style lang="scss" scoped>
.upload-panel {
  position: fixed;
  right: 16px;
  bottom: 16px;
  width: 380px;
  max-width: calc(100vw - 32px);
  z-index: 35;box-shadow:var(--shadow);border:1px solid var(--border);@media(max-width:799px){bottom:84px;}
}

.conflicts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
}
.section + .conflicts { padding: 0 16px 12px; }

.upload-list {
  max-height: 40vh;
  overflow-y: auto;
}
</style>
