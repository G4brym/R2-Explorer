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

  <upload-panel v-if="!mainStore.apiReadonly" />
</template>

<script>
import { useQuasar } from "quasar";
import { ROOT_FOLDER, apiHandler, decode } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import UploadPanel from "./UploadPanel.vue";
import { enqueue, setOnIdle } from "./uploadManager";

export default {
	components: { UploadPanel },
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
		async uploadFiles(folders) {
			if (!this.mainStore.canWrite(this.selectedBucket, this.selectedFolder))
				return;
			// Captured now, as the user can navigate while folders are created
			const bucket = this.selectedBucket;
			const parentFolder = this.selectedFolder;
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

				if (targetFolder === "/" || targetFolder === ROOT_FOLDER) {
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
				const filePromise = new Promise((resolve, reject) => {
					item.file((file) => {
						folders[path].push(file);

						resolve();
					});
				});

				await filePromise;
			} else if (item.isDirectory) {
				const newPath = path ? `${path}/${item.name}` : item.name;
				if (folders[newPath] === undefined) {
					folders[newPath] = [];
				}

				// Get folder contents
				const dirReader = item.createReader();

				const promise = new Promise((resolve, reject) => {
					dirReader.readEntries(async (entries) => {
						for (let i = 0; i < entries.length; i++) {
							await this.traverseFileTree(
								entries[i],
								newPath,
								folders,
								depth + 1,
							);
						}
						resolve();
					});
				});

				await promise;
			}
		},
		async drop(event) {
			if (!this.isHover) {
				return;
			}

			// files uploaded on root
			const rootFiles = event.dataTransfer.files;

			// folders and files
			const items = await event.dataTransfer.items;
			const folders = {};

			for (const item of items) {
				// webkitGetAsEntry is where the magic happens
				const entry = item.webkitGetAsEntry();
				if (entry) {
					await this.traverseFileTree(entry, "", folders, 0);
				}
			}

			// Root files also include the root folders
			const cleanedRootFiles = [];
			for (const rootFile of rootFiles) {
				if (folders[rootFile.name] === undefined) {
					cleanedRootFiles.push(rootFile);
				}
			}

			folders[""] = cleanedRootFiles;

			// console.log(cleanedRootFiles)
			// console.log(folders)

			this.uploadFiles(folders);

			this.isHover = false;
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
			q: useQuasar(),
		};
	},
};
</script>

<style lang="scss" scoped>
.upload-box {
  //outline: 2px dashed black;
  .box {
    display: none;
  }

  .drop-files {
    align-items: center;
    justify-content: center;
    z-index: -1;
    display: flex;
    position: absolute;
    right: 0;
    left: 0;
    bottom: 0;
    top: 0;
    flex-direction: column;
  }

  &.active {
    outline: 2px dashed black;
    border-radius: 5px;
    height: 100%;

    .box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 50px;
      border-radius: 5px;
      background: rgb(255 255 255 / 85%);
    }

    .drop-files {
      background: rgb(0 0 0 / 10%);
      z-index: 10;
    }

  }

}
</style>
