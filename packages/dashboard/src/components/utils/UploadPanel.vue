<template>
  <q-card v-if="uploads.items.length > 0" class="upload-panel" data-testid="upload-panel">
    <q-card-section class="q-py-sm text-subtitle2">
      Uploads ({{ uploads.items.length }})
    </q-card-section>
    <q-separator />
    <q-list separator class="upload-list">
      <q-item v-for="item in uploads.items" :key="item.id" data-testid="upload-item">
        <q-item-section>
          <q-item-label class="ellipsis" :title="`${item.bucket}/${item.key}`">{{ item.name }}</q-item-label>
          <q-linear-progress
            :value="progress(item)"
            :color="item.status === 'error' ? 'negative' : 'primary'"
            :aria-label="`Upload progress of ${item.name}`"
            class="q-my-xs"
          />
          <q-item-label caption data-testid="upload-status">{{ describe(item) }}</q-item-label>
          <q-item-label v-if="item.error" caption class="text-negative" role="alert">{{ item.error }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div class="row no-wrap">
            <q-btn
              v-if="['queued', 'uploading'].includes(item.status)"
              flat round dense icon="pause" title="Pause" aria-label="Pause upload" @click="pause(item)"
            />
            <q-btn
              v-if="item.status === 'paused'"
              flat round dense icon="play_arrow" title="Resume" aria-label="Resume upload" @click="resume(item)"
            />
            <q-btn
              v-if="item.status === 'error'"
              flat round dense icon="refresh" title="Retry" aria-label="Retry upload" @click="resume(item)"
            />
            <q-btn
              v-if="item.status === 'needs-file'"
              flat round dense icon="attach_file" title="Select file to resume" aria-label="Select file to resume"
              @click="selectFile(item)"
            />
            <q-btn
              flat round dense icon="close" title="Cancel" aria-label="Cancel upload"
              :disable="['completing', 'cancelling'].includes(item.status)"
              @click="cancel(item)"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
  </q-card>
</template>

<script>
import { bytesToSize } from "src/appUtils";
import { attachFile, cancel, pause, resume, uploads } from "./uploadManager";

const LABELS = {
	queued: "Waiting",
	completing: "Finishing",
	paused: "Paused",
	error: "Failed",
	"needs-file": "Select the same file to resume",
	cancelling: "Cancelling",
};

function formatDuration(seconds) {
	const total = Math.ceil(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	if (hours > 0) return `${hours}h ${minutes}m`;
	return minutes > 0 ? `${minutes}m ${total % 60}s` : `${total}s`;
}

export default {
	name: "UploadPanel",
	data: () => ({ uploads }),
	methods: {
		attachFile,
		cancel,
		pause,
		resume,
		progress(item) {
			return item.size > 0 ? item.loaded / item.size : 0;
		},
		describe(item) {
			const percent = `${Math.floor(this.progress(item) * 100)}%`;
			if (item.status !== "uploading") {
				return `${LABELS[item.status]} · ${percent}`;
			}
			if (item.speed <= 0) return percent;
			const eta = formatDuration((item.size - item.loaded) / item.speed);
			// bytesToSize doesn't support values below 1
			const speed = bytesToSize(Math.max(1, item.speed));
			return `${percent} · ${speed}/s · ${eta} left`;
		},
		selectFile(item) {
			// Kept in the instance so it isn't garbage collected while choosing
			this.picker = document.createElement("input");
			this.picker.type = "file";
			this.picker.onchange = (event) => {
				const file = event.target.files[0];
				if (file) this.attachFile(item, file);
			};
			this.picker.click();
		},
	},
};
</script>

<style lang="scss" scoped>
.upload-panel {
  position: fixed;
  right: 16px;
  bottom: 16px;
  width: 380px;
  max-width: calc(100vw - 32px);
  z-index: 2000;
}

.upload-list {
  max-height: 40vh;
  overflow-y: auto;
}
</style>
