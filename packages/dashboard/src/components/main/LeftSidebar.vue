<template>
  <div class="sidebar-content">
    <div class="side-heading">Workspace</div>
    <button class="create-btn" v-if="mainStore.canWrite(selectedBucket,folder) && selectedApp==='files'" @click="creating=!creating" :aria-expanded="creating"><Plus/>New<ChevronDown class="ml-auto"/></button>
    <button class="create-btn" v-else-if="canUseApp" @click="$bus.emit(selectedApp==='notes'?'newNote':'uploadPhotos');$emit('navigate')"><Plus/>{{selectedApp==='notes'?'New note':'Upload photos'}}</button>
    <div v-else class="read-only"><LockKeyhole/>Read only</div>
    <div v-if="creating" class="menu create-menu" @click="creating=false" @keydown.esc="creating=false">
      <button @click="newFile"><FilePlus/>New File</button><button @click="newFolder"><FolderPlus/>New Folder</button>
      <hr/><button @click="$bus.emit('openFilesUploader')"><Upload/>Upload Files</button><button @click="$bus.emit('openFoldersUploader')"><FolderUp/>Upload Folders</button>
    </div>
    <nav @click="$emit('navigate')">
      <button :class="{current:selectedApp==='files'&&!$route.query.view}" @click="gotoFiles"><Files/>Files</button>
      <button v-for="item in views" :key="item.name" :class="{current:selectedApp==='files'&&$route.query.view===item.name}" @click="changeApp('files',item.name)"><component :is="item.icon"/>{{item.label}}</button>
      <RecycleBin v-if="mainStore.config.recycleBin && mainStore.isAdmin(selectedBucket) && !mainStore.apiReadonly" :key="selectedBucket" :bucket="selectedBucket" @restored="$bus.emit('fetchFiles')"/>
    </nav>
    <template v-if="apps.length"><div class="side-heading">Apps</div>
    <nav @click="$emit('navigate')"><button v-for="app in apps" :key="app.name" :class="{current:selectedApp===app.name}" @click="changeApp(app.name)"><component :is="app.icon"/>{{app.label}}</button></nav></template>
    <div class="side-heading">Buckets</div>
    <nav @click="$emit('navigate')"><button v-for="bucket in mainStore.buckets" :key="bucket.name" :title="bucket.name" @click="$router.push({name:'files-home',params:{bucket:bucket.name}})"><Database/><span class="truncate">{{bucket.name}}</span><span v-if="selectedBucket===bucket.name" class="dot"/></button></nav>
    <div class="grow"/>
    <nav v-if="mainStore.auth?.username" @click="$emit('navigate')"><button @click="tokensOpen=true"><KeyRound/>Access tokens</button></nav>
    <div class="sidebar-bottom"><button @click="showInfo"><Info/>Info</button><span>v{{mainStore.version}}</span></div>
  </div>
  <UiModal v-model="infoPopup" title="About"><div class="card p-5 space-y-3"><h2>Thank you for using R2-Explorer!</h2><p>You are running version <b>{{mainStore.version}}</b></p><p v-if="mainStore.auth">{{mainStore.auth.username}} · {{mainStore.auth.type}}</p><p v-else>Not authenticated</p><p v-if="updateAvailable"><a href="https://r2explorer.com/getting-started/updating-your-project/" target="_blank" rel="noopener">Update to {{latestVersion}}</a></p><h3>Server Configuration</h3><pre>{{JSON.stringify(mainStore.config,null,2)}}</pre><footer class="actions"><UiAction label="OK" data-dismiss/></footer></div></UiModal>
  <AccessTokens v-model="tokensOpen"/>
  <create-folder ref="createFolder"/><create-file ref="createFile"/>
</template>
<script lang="ts">
import CreateFile from "components/files/CreateFile.vue";
import CreateFolder from "components/files/CreateFolder.vue";
import RecycleBin from "components/files/RecycleBin.vue";
import AccessTokens from "components/main/AccessTokens.vue";
import {
	ChevronDown,
	Clock,
	Database,
	FilePlus,
	Files,
	FolderPlus,
	FolderUp,
	HardDrive,
	Images,
	Info,
	KeyRound,
	LockKeyhole,
	NotebookPen,
	Plus,
	Star,
	Upload,
} from "lucide-vue-next";
import { folderOf } from "src/appUtils";
import { useMainStore } from "stores/main-store";
import { defineComponent } from "vue";

export default defineComponent({
	name: "LeftSidebar",
	data: () => ({
		creating: false,
		infoPopup: false,
		tokensOpen: false,
		updateAvailable: false,
		latestVersion: "",
	}),
	emits: ["navigate"],
	components: {
		AccessTokens,
		KeyRound,
		CreateFolder,
		CreateFile,
		ChevronDown,
		Database,
		Files,
		FilePlus,
		FolderPlus,
		FolderUp,
		Info,
		LockKeyhole,
		Plus,
		Upload,
		RecycleBin,
	},
	mounted() {
		document.addEventListener("pointerdown", this.dismiss);
		this.$bus.on("newFolder", this.newFolder);
		this.$bus.on("newFile", this.newFile);
		this.$bus.on("info", this.showInfo);
		this.$bus.on("tokens", this.showTokens);
	},
	beforeUnmount() {
		document.removeEventListener("pointerdown", this.dismiss);
		this.$bus.off("newFolder", this.newFolder);
		this.$bus.off("newFile", this.newFile);
		this.$bus.off("info", this.showInfo);
		this.$bus.off("tokens", this.showTokens);
	},
	methods: {
		dismiss(event: Event) {
			if (!(event.target as Element).closest(".create-menu,.create-btn"))
				this.creating = false;
		},
		async checkUpdates() {
			try {
				const resp = await fetch(
					"https://api.github.com/repos/G4brym/R2-Explorer/releases/latest",
				);
				if (!resp.ok) {
					console.log("Unable to retrieve latest r2-explorer updates :(");
					console.log(
						"Manually check them here: https://github.com/G4brym/R2-Explorer/releases",
					);
				} else {
					const parsed = await resp.json();
					const latestVersion = parsed.tag_name.replace("v", "");
					if (this.isUpdateAvailable(this.mainStore.version, latestVersion)) {
						this.latestVersion = latestVersion;
						this.updateAvailable = true;
					}
				}
			} catch {}
		},

		newFolder() {
			(this.$refs.createFolder as InstanceType<typeof CreateFolder>).open();
		},
		newFile() {
			(this.$refs.createFile as InstanceType<typeof CreateFile>).open();
		},
		showTokens() {
			this.tokensOpen = true;
		},
		showInfo() {
			this.infoPopup = true;
			this.checkUpdates();
		},
		gotoFiles: function () {
			this.changeApp("files");
		},
		changeApp: function (app: string, view?: string) {
			this.$router.push({
				name: `${app}-home`,
				query: view ? { view } : {},
				params: { bucket: this.selectedBucket },
			});
		},
		isUpdateAvailable: (currentVersion: string, latestVersion: string) => {
			const parse = (version: string) => {
				const [numbers, beta] = version.split("-");
				// A final version is newer than its betas
				return [...numbers.split(".").map(Number), beta ? 0 : 1];
			};
			const current = parse(currentVersion);
			const latest = parse(latestVersion);
			for (const [i, part] of latest.entries())
				if (part !== current[i]) return part > current[i];

			return false;
		},
	},
	computed: {
		apps() {
			const { notes, photos } = this.mainStore.config.apps ?? {};
			return [
				photos && { label: "Photos", name: "photos", icon: Images },
				notes && { label: "Notes", name: "notes", icon: NotebookPen },
			].filter((app) => !!app);
		},
		folder() {
			return this.selectedApp === "files" ? folderOf(this.$route.params) : "";
		},
		/** Apps have their own folders, the root can be read only. */
		canUseApp() {
			if (this.selectedApp === "files") return false;
			const { notes } = this.mainStore.config.apps ?? {};
			if (this.selectedApp === "notes")
				return this.mainStore.canWrite(
					this.selectedBucket,
					(notes || undefined)?.folder ?? "Notes/",
				);
			const rules = this.mainStore.buckets.find(
				({ name }) => name === this.selectedBucket,
			);
			return !this.mainStore.apiReadonly && rules?.writePrefixes?.length !== 0;
		},
		selectedBucket: function () {
			return this.$route.params.bucket as string;
		},
		selectedApp: function () {
			return String(this.$route.name ?? "files").split("-")[0];
		},
	},
	setup() {
		const mainStore = useMainStore();

		return {
			views: [
				{ label: "Favorites", name: "favorites", icon: Star },
				{ label: "Recent", name: "recent", icon: Clock },
				{ label: "Storage", name: "storage", icon: HardDrive },
			],
			mainStore,
		};
	},
});
</script>
