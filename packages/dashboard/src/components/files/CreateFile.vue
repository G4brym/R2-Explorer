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
                   :rules="[ (val: string) => val && val.length > 0 || 'Please type something']" />
        </section>

        <footer align="right" class="actions text-primary">
          <UiAction flat label="Cancel" data-dismiss />
          <UiAction flat label="Create" type="submit" :loading="loading" />
        </footer>
      </form>
    </article>
  </UiModal>
</template>

<script lang="ts">
import { apiHandler, folderOf, messageOf, statusOf } from "src/appUtils";
import { feedback } from "src/lib/feedback";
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
			try {
				await this.create();
				this.cancel();
				this.$bus.emit("fetchFiles");
			} catch (error) {
				this.loading = false;
				feedback.notify({
					type: "negative",
					message:
						statusOf(error) === 409
							? "There is already a file with this name"
							: `Could not create the file: ${messageOf(error)}`,
				});
			}
		},
		create: async function () {
			const newFile = new Blob([""], { type: "text/plain" });
			await apiHandler.uploadObjects(
				newFile,
				this.selectedFolder + this.newFileName.replace(/^\/+/, ""),
				this.selectedBucket,
				undefined,
				{ createOnly: true },
			);
		},
		open: function () {
			this.modal = true;
		},
	},
	computed: {
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
		selectedFolder: function () {
			return folderOf(this.$route.params);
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
