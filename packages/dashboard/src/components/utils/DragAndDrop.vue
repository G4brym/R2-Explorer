<template>
  <div
    ref="dragContainer"
    class="upload-box"
    :class="{ 'active': isHover }"
    @dragover.prevent="dragover"
    @dragleave.prevent="dragleave"
    @drop.prevent="drop"
  >
    <slot></slot>
    <div class="drop-files">
      <div class="box">
        <h3>Drop files to upload</h3>
        <span class="font-28"><i class="bi bi-cloud-upload-fill"></i></span>
      </div>
    </div>
  </div>

  <!--  <input style="display: none" @change="inputFiles" type="file" name="files[]" ref="uploader" multiple directory="" webkitdirectory="" moxdirectory=""/>-->
  <input style="display: none" @change="inputFiles" type="file" name="files[]" ref="filesUploader" multiple/>
  <input style="display: none" @change="inputFolders" type="file" webkitdirectory name="files[]" ref="foldersUploader"
         multiple/>

</template>

<script>
import { ROOT_FOLDER, apiHandler, decode } from "src/appUtils";
import { feedback } from "src/lib/feedback";
import { useMainStore } from "stores/main-store";
import { enqueue, setOnIdle } from "./uploadManager";

export default {
	data: () => ({
		isHover: false,
		filelist: [], // Store our uploaded files
		dragContainer: {
			top: 0,
			bottom: 0,
			left: 0,
			right: 0,
		},
	}),
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket;
		},
		selectedFolder: function () {
			if (
				this.$route.params.folder &&
				this.$route.params.folder !== ROOT_FOLDER
			) {
				return decode(this.$route.params.folder);
			}
			return "";
		},
	},
	methods: {
		openFilesUploader() {
			this.$refs.filesUploader.click();
		},
		openFoldersUploader() {
			this.$refs.foldersUploader.click();
		},
		dragover(event) {
			if (!event.dataTransfer?.types.includes("Files")) return;
			if (
				!this.mainStore.canWrite(this.selectedBucket, this.selectedFolder) ||
				this.isHover === true
			) {
				return;
			}

			const coordinates = this.$refs.dragContainer.getBoundingClientRect();
			this.dragContainer = {
				top: coordinates.top,
				bottom: coordinates.bottom,
				left: coordinates.left,
				right: coordinates.right,
			};

			this.isHover = true;
		},
		dragleave(event) {
			if (this.isHover === false) {
				return;
			}

			if (
				event.clientX < this.dragContainer.left ||
				event.clientX > this.dragContainer.right ||
				event.clientY > this.dragContainer.bottom ||
				event.clientY < this.dragContainer.top
			) {
				this.isHover = false;
			}
		},
		inputFiles(event) {
			const files = Array.from(event.target.files);
			// Allow selecting the same file again
			event.target.value = "";
			this.uploadFiles({ "": files });
		},
		inputFolders(event) {
			const folders = {};
			for (const file of event.target.files) {
				const lastIndex = file.webkitRelativePath.lastIndexOf("/");
				const path = file.webkitRelativePath.slice(0, lastIndex);

				if (folders[path] === undefined) {
					folders[path] = [];
				}

				folders[path].push(file);
			}

			// Allow selecting the same folder again
			event.target.value = "";
			this.uploadFiles(folders);
		},
		/** Captured early, as the user can navigate while files are processed. */
		destination() {
			return { bucket: this.selectedBucket, parentFolder: this.selectedFolder };
		},
		async uploadFiles(folders, { bucket, parentFolder } = this.destination()) {
			if (!this.mainStore.canWrite(bucket, parentFolder)) return;
			const uploads = [];
			let createdFolders = false;

			for (const [folder, files] of Object.entries(folders)) {
				if (folder !== "") {
					try {
						await apiHandler.createFolder(`${parentFolder + folder}/`, bucket);
						createdFolders = true;
					} catch (e) {
						// Files can still be uploaded without the folder placeholder
						console.error(`Unable to create folder ${folder}: ${e.message}`);
					}
				}

				let targetFolder = parentFolder + folder;
				if (targetFolder.length > 0 && targetFolder.slice(-1) !== "/") {
					targetFolder += "/";
				}

				if (targetFolder === ROOT_FOLDER) {
					targetFolder = "";
				}

				for (const file of files) {
					uploads.push({ file, key: targetFolder + file.name });
				}
			}

			if (createdFolders) {
				this.$bus.emit("fetchFiles");
			}

			await enqueue(uploads, bucket);
		},
		onUploadsFinished(count) {
			this.q.notify({
				group: false,
				icon: "done",
				message: count === 1 ? "File uploaded!" : `${count} files uploaded!`,
				timeout: 5000,
			});
			this.$bus.emit("fetchFiles");
		},
		async traverseFileTree(item, path, folders, depth) {
			path = path || "";

			// Root files are handled outside
			if (item.isFile && depth > 0) {
				folders[path].push(
					await new Promise((resolve, reject) => item.file(resolve, reject)),
				);
			} else if (item.isDirectory) {
				const newPath = path ? `${path}/${item.name}` : item.name;
				if (folders[newPath] === undefined) {
					folders[newPath] = [];
				}

				// Get folder contents
				const dirReader = item.createReader();

				// Browsers return the entries in batches (100 in Chromium), an empty
				// one means the end
				for (;;) {
					const entries = await new Promise((resolve, reject) =>
						dirReader.readEntries(resolve, reject),
					);
					if (entries.length === 0) break;
					for (const entry of entries) {
						await this.traverseFileTree(entry, newPath, folders, depth + 1);
					}
				}
			}
		},
		async drop(event) {
			if (!this.isHover) {
				return;
			}

			this.isHover = false;
			const destination = this.destination();

			// The browser empties dataTransfer after the first await
			const rootFiles = [...event.dataTransfer.files];
			const entries = [...event.dataTransfer.items]
				.map((item) => item.webkitGetAsEntry())
				.filter(Boolean);
			const folders = {};

			try {
				for (const entry of entries) {
					await this.traverseFileTree(entry, "", folders, 0);
				}
			} catch (e) {
				this.q.notify({
					type: "negative",
					message: `Unable to read the dropped files: ${e.message}`,
				});
				return;
			}

			// Root files also include the root folders
			folders[""] = rootFiles.filter(
				(file) => folders[file.name] === undefined,
			);

			this.uploadFiles(folders, destination);
		},
	},
	mounted() {
		setOnIdle(this.onUploadsFinished);
		this.$bus.on("openFilesUploader", this.openFilesUploader);
		this.$bus.on("openFoldersUploader", this.openFoldersUploader);
	},
	beforeUnmount() {
		this.$bus.off("openFilesUploader");
		this.$bus.off("openFoldersUploader");
	},
	setup() {
		return {
			mainStore: useMainStore(),
			q: feedback,
		};
	},
};
</script>

<style scoped>
.drop-files{display:none}.active .drop-files{position:fixed;inset:12px;z-index:90;pointer-events:none;display:grid;place-items:center;background:color-mix(in srgb,var(--tint) 88%,transparent);border:2px dashed var(--accent);border-radius:16px;color:var(--accent)}
</style>
