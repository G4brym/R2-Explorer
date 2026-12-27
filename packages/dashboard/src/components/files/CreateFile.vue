<template>
  <UiModal v-model="modal" @hide="cancel">
    <article class="card" style="width: 390px">
      <form
        @submit.prevent="onSubmit"
      >
        <section class="section">
          <div class="text-h6">New File Name</div>
        </section>

        <section class="section pt-0">
          <UiField dense v-model="newFileName" autofocus
                   lazy-rules
                   :rules="[ val => val && val.length > 0 || 'Please type something']" />
        </section>

        <footer align="right" class="actions text-primary">
          <UiAction flat label="Cancel" data-dismiss />
          <UiAction flat label="Create" type="submit" :loading="loading" />
        </footer>
      </form>
    </article>
  </UiModal>
</template>

<script>
import { ROOT_FOLDER, apiHandler, decode, encode } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "CreateFile",
	data: () => ({
		modal: false,
		newFileName: "",
		loading: false,
	}),
	methods: {
		cancel: function () {
			this.modal = false;
			this.newFileName = "";
			this.loading = false;
		},
		onSubmit: async function () {
			this.loading = true;

			const newFile = new Blob([""], { type: "text/plain" });
			await apiHandler.uploadObjects(
				newFile,
				this.selectedFolder + this.newFileName.replace(/^\/+/, ""),
				this.selectedBucket,
			);

			this.$bus.emit("fetchFiles");

			// TODO: open the new file in preview and edit mode
			// await this.$router.push({
			//   name: "files-file",
			//   params: {
			//     bucket: this.$route.params.bucket,
			//     folder: this.$route.params.folder || ROOT_FOLDER,
			//     file: encode(this.newFileName)
			//   }
			// });

			this.loading = false;
			this.modal = false;
			this.newFileName = "";
		},
		open: function () {
			this.modal = true;
		},
	},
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
	setup() {
		const mainStore = useMainStore();

		return {
			mainStore,
		};
	},
});
</script>
