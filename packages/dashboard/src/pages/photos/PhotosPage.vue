<script setup lang="ts">
import { api } from "boot/axios";
import PhotoTile from "components/photos/PhotoTile.vue";
import PhotoViewer from "components/photos/PhotoViewer.vue";
import Modal from "components/ui/Modal.vue";
import { Button } from "components/ui/button";
import { enqueue } from "components/utils/uploadManager";
import {
	ArrowLeft,
	FolderCog,
	Heart,
	Images,
	Pencil,
	Plus,
	Trash2,
	Upload,
	X,
} from "lucide-vue-next";
import type { Emitter } from "mitt";
import { apiHandler, bytesToSize } from "src/appUtils";
import { restoreFiles } from "src/lib/bulk";
import { feedback } from "src/lib/feedback";
import {
	type Photo,
	addThumbnail,
	canDecode,
	isPhotoName,
	photoTypes,
	photosUrl,
	planUploads,
	watchUploads,
} from "src/lib/photos";
import { useMainStore } from "stores/main-store";
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

type Library = {
	total: number;
	missing: number;
	missingSize: number;
	folders: { folder: string; fixed: boolean }[];
};
type Album = { id: string; name: string; count: number; cover: string | null };

const route = useRoute();
const router = useRouter();
const main = useMainStore();
const bucket = computed(() => String(route.params.bucket));
const albumsUrl = computed(
	() => `/buckets/${encodeURIComponent(bucket.value)}/albums`,
);
const albumId = computed(() => String(route.query.album ?? ""));
const view = computed(() =>
	albumId.value ? "album" : String(route.query.view ?? "timeline"),
);

const library = ref<Library | null>(null);
const photos = ref<Photo[]>([]);
const albums = ref<Album[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(true);
const loadingMore = ref(false);
const failed = ref("");
/** In the address, so the back button closes the photo. */
const opened = computed({
	get: () => String(route.query.photo ?? ""),
	set(id) {
		if (id === opened.value) return;
		const { photo, ...query } = route.query;
		const target = { query: id ? { ...query, photo: id } : query };
		if (id && !photo) router.push(target);
		else if (
			!id &&
			window.history.state?.back === router.resolve(target).fullPath
		)
			router.back();
		else router.replace(target);
	},
});
const selection = ref(new Set<string>());
const libraryOpen = ref(false);
const pickerOpen = ref(false);
const newFolder = ref("");
const newAlbum = ref("");
const dragging = ref(false);
const working = ref(false);
const input = ref<HTMLInputElement>();
const end = ref<HTMLElement>();
const page = ref<HTMLElement>();
const bus = inject<Emitter<Record<string, unknown>>>("bus");
const openPicker = () => input.value?.click();
let anchor = "";
let generation = 0;

const album = computed(() => albums.value.find((a) => a.id === albumId.value));
const folders = computed(
	() => library.value?.folders.map(({ folder }) => folder) ?? [],
);
const uploadFolder = computed(() =>
	folders.value.find((folder) => main.canWrite(bucket.value, folder)),
);
const canWritePhoto = (photo: Photo) => main.canWrite(bucket.value, photo.key);
const canWriteSome = computed(
	() =>
		!main.apiReadonly &&
		main.buckets.find((b) => b.name === bucket.value)?.writePrefixes?.length !==
			0,
);
const canFavorite = computed(
	() => !main.apiReadonly && (!!main.auth || !!main.config.public),
);
const selected = computed(() =>
	photos.value.filter((photo) => selection.value.has(photo.id)),
);
const groups = computed(() => {
	const months = new Map<string, Photo[]>();
	for (const photo of photos.value) {
		const month = new Date(photo.taken).toISOString().slice(0, 7);
		const group = months.get(month);
		if (group) group.push(photo);
		else months.set(month, [photo]);
	}
	return [...months].map(([month, items]) => ({
		month,
		items,
		title: new Date(`${month}-15T00:00:00Z`).toLocaleDateString(undefined, {
			month: "long",
			year: "numeric",
			timeZone: "UTC",
		}),
	}));
});

function problem(error: unknown, message: string) {
	const text = (error as { response?: { data?: unknown } }).response?.data;
	feedback.notify({
		type: "negative",
		message: typeof text === "string" && text ? text : message,
	});
}

async function loadLibrary() {
	const target = bucket.value;
	const { data } = await api.get<Library>(`${photosUrl(target)}/library`);
	if (target === bucket.value) library.value = data;
}
async function loadAlbums() {
	const target = bucket.value;
	const { data } = await api.get<{ albums: Album[] }>(albumsUrl.value);
	if (target === bucket.value) albums.value = data.albums;
}
async function loadPhotos(more = false) {
	if (view.value === "albums") {
		photos.value = [];
		cursor.value = null;
		return;
	}
	const request = more ? generation : ++generation;
	const { data } = await api.get<{ photos: Photo[]; cursor: string | null }>(
		photosUrl(bucket.value),
		{
			params: {
				cursor: more ? cursor.value : undefined,
				album: albumId.value || undefined,
				favorites: view.value === "favorites" ? 1 : undefined,
			},
		},
	);
	if (request !== generation) return;
	const known = new Set(more ? photos.value.map((p) => p.id) : []);
	const fresh = data.photos.filter((p) => !known.has(p.id));
	photos.value = more ? [...photos.value, ...fresh] : fresh;
	cursor.value = data.cursor;
}
async function loadMore() {
	if (!cursor.value || loadingMore.value || loading.value) return;
	loadingMore.value = true;
	try {
		await loadPhotos(true);
	} catch (error) {
		problem(error, "Unable to load more photos");
	} finally {
		loadingMore.value = false;
	}
}
async function refresh() {
	failed.value = "";
	loading.value = true;
	selection.value = new Set();
	const target = bucket.value;
	try {
		await Promise.all([loadLibrary(), loadAlbums(), loadPhotos()]);
	} catch (error) {
		if (target === bucket.value)
			failed.value =
				(error as { response?: { status?: number } }).response?.status === 403
					? "You don't have access to photos in this bucket."
					: "Unable to load the photos.";
	} finally {
		if (target === bucket.value) loading.value = false;
	}
}

/** Puts a new photo in its place, without losing the ones already loaded. */
function addPhoto(photo: Photo) {
	if (view.value !== "timeline" || loading.value) return;
	const list = photos.value.filter((p) => p.id !== photo.id);
	const at = list.findIndex(
		(p) =>
			p.taken < photo.taken || (p.taken === photo.taken && p.id < photo.id),
	);
	// Older than the loaded ones, it appears when scrolling
	if (at < 0 && cursor.value) return;
	list.splice(at < 0 ? list.length : at, 0, photo);
	photos.value = list;
}
let stopWatching = () => {};
let refreshTimer: number;
watch(
	() => `${bucket.value}:${folders.value.join("\n")}`,
	() => {
		stopWatching();
		stopWatching = watchUploads(
			bucket.value,
			folders.value,
			(target, photo) => {
				if (target !== bucket.value) return;
				addPhoto(photo);
				// Uploads finish one by one, don't reload for each
				window.clearTimeout(refreshTimer);
				refreshTimer = window.setTimeout(
					() => loadLibrary().catch(() => {}),
					400,
				);
			},
		);
	},
);

// ---------- Scan

const scanning = ref<{ found: number; folder: string } | null>(null);
async function scan(list = folders.value) {
	if (scanning.value) return;
	const target = bucket.value;
	const writable = list.filter((folder) => main.canWrite(target, folder));
	scanning.value = { found: 0, folder: writable[0] ?? "" };
	try {
		for (const folder of writable) {
			scanning.value.folder = folder;
			let next: string | null | undefined;
			let cycle: string | undefined;
			do {
				const { data } = await api.post(`${photosUrl(target)}/scan`, {
					folder,
					cursor: next,
					cycle,
				});
				next = data.cursor;
				cycle = data.cycle;
				scanning.value.found += data.found;
				if (target !== bucket.value) return;
			} while (next);
		}
		await Promise.all([loadLibrary(), loadPhotos(), loadAlbums()]);
	} catch (error) {
		problem(error, "The scan stopped, try again");
	} finally {
		scanning.value = null;
	}
}
async function addFolder() {
	try {
		const { data } = await api.post(`${photosUrl(bucket.value)}/folders`, {
			folder: newFolder.value,
		});
		newFolder.value = "";
		await loadLibrary();
		await scan([data.folder]);
	} catch (error) {
		problem(error, "Unable to add the folder");
	}
}
function removeFolder(folder: string) {
	feedback
		.dialog({
			title: "Remove folder",
			message: `"${folder}" leaves the library and its photos leave the albums. The files stay in the bucket.`,
		})
		.onOk(async () => {
			try {
				await api.delete(`${photosUrl(bucket.value)}/folders`, {
					params: { folder },
				});
				await refresh();
			} catch (error) {
				problem(error, "Unable to remove the folder");
			}
		});
}

// ---------- Create every missing thumbnail

const creating = ref<{ done: number; total: number } | null>(null);
let stopCreating = false;
async function createAll() {
	const target = bucket.value;
	stopCreating = false;
	creating.value = { done: 0, total: library.value?.missing ?? 0 };
	let next: string | null | undefined;
	let problems = 0;
	try {
		do {
			const { data } = await api.get<{
				photos: Photo[];
				cursor: string | null;
			}>(photosUrl(target), { params: { missing: 1, cursor: next } });
			next = data.cursor;
			const queue = [...data.photos];
			const work = async () => {
				for (;;) {
					const photo = queue.shift();
					if (!photo || stopCreating || target !== bucket.value) return;
					if (main.canWrite(target, photo.key) && canDecode(photo))
						await addThumbnail(target, photo, true).catch(() => problems++);
					const shown = photos.value.find((p) => p.id === photo.id);
					if (shown) shown.thumb = photo.thumb;
					if (creating.value) creating.value.done++;
				}
			};
			await Promise.all([work(), work(), work()]);
		} while (next && !stopCreating && target === bucket.value);
		if (problems)
			feedback.notify({
				type: "negative",
				message: `${problems} thumbnails failed, try again`,
			});
	} catch (error) {
		problem(error, "Unable to create the thumbnails");
	} finally {
		creating.value = null;
		loadLibrary().catch(() => {});
	}
}

// ---------- Upload

const checking = ref<{ done: number; total: number } | null>(null);
let planning: Promise<unknown> = Promise.resolve();
/** One at a time, each batch has to know the names used by the previous one. */
function upload(files: File[]) {
	// The user can open another bucket while this waits
	const target = bucket.value;
	const folder = uploadFolder.value;
	if (folder)
		planning = planning.then(() => startUpload(files, target, folder));
}
async function startUpload(files: File[], target: string, folder: string) {
	const valid = files.filter((file) => isPhotoName(file.name));
	if (valid.length < files.length)
		feedback.notify({
			type: "negative",
			message: `${files.length - valid.length} files aren't photos or videos and were ignored`,
		});
	if (!valid.length) return;
	try {
		checking.value = { done: 0, total: valid.length };
		const { uploads, skipped } = await planUploads(
			target,
			folder,
			valid,
			(done) => {
				if (checking.value) checking.value.done = done;
			},
		);
		if (skipped)
			feedback.notify({
				message: `${skipped} ${skipped === 1 ? "photo is" : "photos are"} already in the library`,
			});
		await enqueue(uploads, target);
	} catch (error) {
		problem(error, "Unable to upload the photos");
	} finally {
		checking.value = null;
	}
}
function pick(event: Event) {
	const element = event.target as HTMLInputElement;
	const files = [...(element.files ?? [])];
	element.value = "";
	upload(files);
}
function drop(event: DragEvent) {
	dragging.value = false;
	upload([...(event.dataTransfer?.files ?? [])]);
}
function dragOver(event: DragEvent) {
	if (uploadFolder.value && event.dataTransfer?.types.includes("Files"))
		dragging.value = true;
}

// ---------- Selection and actions

function toggle(event: MouseEvent, photo: Photo) {
	const next = new Set(selection.value);
	const from = photos.value.findIndex((p) => p.id === anchor);
	if (event.shiftKey && from >= 0) {
		const to = photos.value.indexOf(photo);
		for (const item of photos.value.slice(
			Math.min(from, to),
			Math.max(from, to) + 1,
		))
			next.add(item.id);
	} else if (!next.delete(photo.id)) next.add(photo.id);
	anchor = photo.id;
	selection.value = next;
}
async function setFavorite(list: Photo[], favorite: boolean) {
	try {
		for (const photo of list) {
			await api.post(`${photosUrl(bucket.value)}/${photo.id}/favorite`, {
				favorite,
			});
			photo.favorite = favorite ? 1 : 0;
		}
	} catch (error) {
		problem(error, "Unable to change the favorites");
	}
	if (view.value === "favorites" && !opened.value)
		photos.value = photos.value.filter((p) => p.favorite);
}
function remove(list: Photo[]) {
	const target = bucket.value;
	feedback
		.dialog({
			title:
				list.length === 1 ? "Delete photo" : `Delete ${list.length} photos`,
			message: main.config.recycleBin
				? "The original files go to the recycle bin."
				: "The original files are deleted forever.",
		})
		.onOk(async () => {
			working.value = true;
			const trash: string[] = [];
			try {
				for (const photo of list) {
					const { data } = await apiHandler.deleteObject(photo.key, target);
					if (data?.trash) trash.push(data.trash);
					if (target !== bucket.value) continue;
					const index = photos.value.findIndex((p) => p.id === photo.id);
					// Keep the viewer open on the next one
					if (opened.value === photo.id)
						opened.value =
							(photos.value[index + 1] ?? photos.value[index - 1])?.id ?? "";
					photos.value = photos.value.filter((p) => p.id !== photo.id);
					selection.value.delete(photo.id);
				}
			} catch (error) {
				problem(error, "Unable to delete");
			} finally {
				working.value = false;
				if (trash.length)
					feedback.notify({
						message:
							trash.length === 1
								? "Photo deleted"
								: `${trash.length} photos deleted`,
						timeout: 10_000,
						actions: [
							{
								label: "Undo",
								handler: async () => {
									await restoreFiles(target, trash);
									bus?.emit("fetchFiles");
								},
							},
						],
					});
				selection.value = new Set(selection.value);
				Promise.all([loadLibrary(), loadAlbums()]).catch(() => {});
			}
		});
}

// ---------- Albums

const cover = (item: Album) => {
	if (!item.cover) return null;
	const [id, etag, thumb, orientation] = item.cover.split(":");
	return {
		id,
		etag,
		thumb: Number(thumb),
		orientation: Number(orientation),
		key: "",
		size: Number.POSITIVE_INFINITY,
	} as Photo;
};
async function createAlbum() {
	const { data } = await api.post<Album>(albumsUrl.value, {
		name: newAlbum.value,
	});
	newAlbum.value = "";
	return data.id;
}
async function addToAlbum(id?: string) {
	working.value = true;
	try {
		const target = id ?? (await createAlbum());
		const add = [...selection.value];
		if (add.length) await api.post(`${albumsUrl.value}/${target}`, { add });
		pickerOpen.value = false;
		selection.value = new Set();
		await loadAlbums();
		const name = albums.value.find((a) => a.id === target)?.name;
		if (add.length) feedback.notify({ message: `Added to ${name}` });
		else router.push({ query: { album: target } });
	} catch (error) {
		problem(error, "Unable to change the album");
	} finally {
		working.value = false;
	}
}
async function removeFromAlbum() {
	const ids = [...selection.value];
	try {
		await api.post(`${albumsUrl.value}/${albumId.value}`, { remove: ids });
		photos.value = photos.value.filter((p) => !ids.includes(p.id));
		selection.value = new Set();
		await loadAlbums();
	} catch (error) {
		problem(error, "Unable to change the album");
	}
}
function renameAlbum() {
	const id = albumId.value;
	feedback
		.dialog({
			title: "Rename album",
			message: "Name",
			prompt: { model: album.value?.name ?? "" },
		})
		.onOk(async (name) => {
			try {
				await api.post(`${albumsUrl.value}/${id}`, { name });
				await loadAlbums();
			} catch (error) {
				problem(error, "Unable to rename the album");
			}
		});
}
function deleteAlbum() {
	const id = albumId.value;
	feedback
		.dialog({
			title: "Delete album",
			message: "Only the album is deleted, its photos stay in the library.",
		})
		.onOk(async () => {
			try {
				await api.delete(`${albumsUrl.value}/${id}`);
				await loadAlbums();
				router.push({ query: { view: "albums" } });
			} catch (error) {
				problem(error, "Unable to delete the album");
			}
		});
}

let observer: IntersectionObserver | undefined;
onMounted(async () => {
	bus?.on("uploadPhotos", openPicker);
	// Restored from the recycle bin
	bus?.on("fetchFiles", refresh);
	observer = new IntersectionObserver(
		([entry]) => {
			if (entry.isIntersecting) loadMore();
		},
		{ root: page.value, rootMargin: "800px" },
	);
	await refresh();
	// First visit, look for photos that are already there
	if (library.value?.total === 0 && uploadFolder.value) scan();
});
watch(end, (element, old) => {
	if (old) observer?.unobserve(old);
	if (element) observer?.observe(element);
});
onBeforeUnmount(() => {
	bus?.off("uploadPhotos", openPicker);
	bus?.off("fetchFiles", refresh);
	observer?.disconnect();
	stopWatching();
	stopCreating = true;
	window.clearTimeout(refreshTimer);
});
watch(() => [bucket.value, view.value, albumId.value].join("\n"), refresh);
</script>
<template>
  <div ref="page" class="browser photos" :class="{selecting:selection.size}" @dragover.prevent="dragOver" @dragleave.self="dragging=false" @drop.prevent="drop">
    <header class="page-title" :class="{'in-album':albumId}">
      <div class="title-area flex items-center gap-2">
        <button v-if="albumId" class="icon-btn" aria-label="Back to albums" @click="router.push({query:{view:'albums'}})"><ArrowLeft/></button>
        <h1 class="truncate">{{albumId?album?.name??'Album':'Photos'}}</h1>
        <template v-if="album && canWriteSome"><button class="icon-btn" aria-label="Rename album" @click="renameAlbum"><Pencil/></button><button class="icon-btn" aria-label="Delete album" @click="deleteAlbum"><Trash2/></button></template>
      </div>
      <div class="flex gap-2">
        <Button v-if="!albumId && folders.length" variant="outline" aria-label="Library folders" @click="libraryOpen=true"><FolderCog/><span class="desktop-only">Library</span></Button>
        <Button v-if="!albumId && uploadFolder" @click="input?.click()"><Upload/>Upload</Button>
        <input ref="input" type="file" class="hidden" multiple :accept="photoTypes" data-testid="photo-input" @change="pick"/>
      </div>
    </header>
    <nav v-if="!albumId" class="photo-tabs" aria-label="Photo views">
      <button v-for="(label,name) in {timeline:'Timeline',favorites:'Favorites',albums:'Albums'}" :key="name" :class="{current:view===name}" :aria-current="view===name?'page':undefined" @click="router.push({query:name==='timeline'?{}:{view:name}})">{{label}}</button>
    </nav>

    <p v-if="scanning" class="banner" role="status"><span class="spinner"/>Looking for photos in {{scanning.folder}} · {{scanning.found}} found</p>
    <p v-if="checking && checking.total>8" class="banner" role="status"><span class="spinner"/>Preparing the upload · {{checking.done}} of {{checking.total}}</p>
    <div v-if="creating" class="banner" role="status"><span class="spinner"/><span class="grow">Creating thumbnails · {{Math.min(creating.done,creating.total)}} of {{creating.total}}<progress :value="creating.done" :max="creating.total||1"/></span><Button variant="outline" @click="stopCreating=true">Pause</Button></div>
    <div v-else-if="view==='timeline' && !scanning && library && library.missing>=20 && canWriteSome" class="banner"><span class="grow">{{library.missing}} photos don't have a thumbnail yet. They are created as you scroll, or all at once by downloading {{bytesToSize(library.missingSize)}}.</span><Button variant="outline" @click="createAll">Create all</Button></div>

    <div v-if="selection.size" class="batch" role="toolbar" aria-label="Selected photos"><strong>{{selection.size}} selected</strong>
      <Button v-if="canWriteSome" variant="ghost" @click="pickerOpen=true"><Plus/>Album</Button>
      <Button v-if="albumId && canWriteSome" variant="ghost" @click="removeFromAlbum">Remove from album</Button>
      <Button v-if="canFavorite" variant="ghost" @click="setFavorite(selected,selected.some(p=>!p.favorite))"><Heart/>Favorite</Button>
      <Button v-if="selected.every(canWritePhoto)" variant="destructive" :disabled="working" @click="remove(selected)">Delete</Button>
      <button class="icon-btn ml-auto" aria-label="Clear selection" @click="selection=new Set()"><X/></button></div>

    <div v-if="failed" class="empty"><Images/><h2>{{failed}}</h2><Button variant="outline" @click="refresh">Try again</Button></div>
    <div v-else-if="loading" class="photo-grid"><div v-for="i in 12" :key="i" class="skeleton photo-skeleton"/></div>
    <template v-else-if="view==='albums'">
      <div class="album-grid">
        <button v-if="canWriteSome" class="album" @click="selection=new Set();pickerOpen=true"><span class="album-cover add"><Plus/></span><b>New album</b></button>
        <button v-for="item in albums" :key="item.id" class="album" @click="router.push({query:{album:item.id}})">
          <span class="album-cover"><PhotoTile v-if="cover(item)" :key="item.cover??''" plain :bucket="bucket" :photo="cover(item)!"/><Images v-else/></span>
          <b class="truncate">{{item.name}}</b><small>{{item.count}} {{item.count===1?'item':'items'}}</small></button>
      </div>
      <div v-if="!albums.length && !canWriteSome" class="empty"><Images/><h2>No albums yet</h2></div>
    </template>
    <template v-else>
      <section v-for="group in groups" :key="group.month" class="photo-month"><h2>{{group.title}}</h2>
        <div class="photo-grid"><PhotoTile v-for="photo in group.items" :key="photo.id" :bucket="bucket" :photo="photo" :writable="canWritePhoto(photo)" :selected="selection.has(photo.id)" :selecting="selection.size>0" @open="opened=photo.id" @select="toggle($event,photo)"/></div>
      </section>
      <div v-if="!photos.length && !scanning" class="empty"><Images/>
        <h2>{{view==='favorites'?'No favorites yet':albumId?'This album is empty':'No photos yet'}}</h2>
        <p>{{view==='favorites'?'Open a photo and select the heart.':albumId?'Select photos in the timeline to add them here.':uploadFolder?`Upload photos, or add the folders where you already keep them.`:'Photos added to the library appear here.'}}</p>
      </div>
      <div ref="end"/><div v-if="loadingMore" class="skeleton"/>
    </template>

    <div v-if="dragging" class="photo-drop"><h2>Drop to upload</h2></div>
    <PhotoViewer v-if="opened" v-model="opened" :bucket="bucket" :photos="photos" :writable="photos.some(p=>p.id===opened&&canWritePhoto(p))" :can-favorite="canFavorite" @favorite="p=>setFavorite([p],!p.favorite)" @delete="p=>remove([p])" @more="loadMore"/>

    <Modal v-model="libraryOpen" title="Library folders"><article class="card library">
      <section class="section"><h2>Library folders</h2><p class="muted">Only photos in these folders are shown. The files are never moved.</p></section>
      <div class="list-item" v-for="{folder,fixed} in library?.folders" :key="folder"><span>{{folder}}</span>
        <span><Button v-if="main.canWrite(bucket,folder)" variant="ghost" :disabled="!!scanning" :aria-label="`Scan ${folder}`" @click="scan([folder])">Scan</Button><Button v-if="!fixed && main.isAdmin(bucket) && !main.apiReadonly" variant="ghost" :aria-label="`Remove ${folder}`" @click="removeFolder(folder)">Remove</Button></span></div>
      <form v-if="main.isAdmin(bucket) && !main.apiReadonly" class="section flex gap-2" @submit.prevent="addFolder"><input v-model="newFolder" required placeholder="Pictures/Holidays/" aria-label="Folder to add"/><Button type="submit" :disabled="!!scanning">Add</Button></form>
      <p v-if="scanning" class="section muted" role="status">{{scanning.found}} found in {{scanning.folder}}</p>
      <footer class="actions"><span class="muted mr-auto">{{library?.total}} items</span><Button variant="outline" data-dismiss>Close</Button></footer>
    </article></Modal>
    <Modal v-model="pickerOpen" title="Add to album"><article class="card library">
      <section class="section"><h2>{{selection.size?`Add ${selection.size} to an album`:'New album'}}</h2></section>
      <div v-if="selection.size" class="album-list"><button v-for="item in albums" :key="item.id" class="list-item" :disabled="working" @click="addToAlbum(item.id)"><span>{{item.name}}</span><small>{{item.count}}</small></button></div>
      <form class="section flex gap-2" @submit.prevent="addToAlbum()"><input v-model="newAlbum" required maxlength="200" placeholder="New album" aria-label="Album name"/><Button type="submit" :disabled="working">Create</Button></form>
    </article></Modal>
  </div>
</template>
<style>
.photo-tabs { display: flex; gap: 4px; margin: 18px 0 20px; }
.photo-tabs button { padding: 7px 14px; border-radius: 9px; color: var(--sub); font-weight: 540; }
.photo-tabs button:hover { background: var(--muted); }
.photo-grid { display: grid; gap: 6px; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); }
.photo-month { margin-bottom: 30px; }
.photo-month h2 { margin-bottom: 12px; }
.photo-month h2::first-letter { text-transform: uppercase; }
.in-album { margin-bottom: 24px; }
.photos .title-area.flex { flex-shrink: 1; }
.in-album .icon-btn { flex-shrink: 0; }
.photo-skeleton { height: auto; aspect-ratio: 1; margin: 0; }
.photos .batch { position: sticky; top: 0; z-index: 5; }
.photo-drop { position: fixed; inset: 12px; z-index: 70; display: grid; place-items: center; pointer-events: none; border: 2px dashed var(--accent); border-radius: 16px; color: var(--accent); background: color-mix(in srgb, var(--tint) 88%, transparent); }
.album-grid { display: grid; gap: 20px; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
.album { display: grid; text-align: left; min-width: 0; }
.album-cover { display: grid; place-items: center; aspect-ratio: 1; border-radius: 14px; overflow: hidden; background: var(--muted); color: var(--sub); margin-bottom: 9px; }
.album-cover > .photo-tile { width: 100%; border-radius: 0; }
.album-cover.add { border: 2px dashed var(--border); background: none; }
.album:hover .album-cover { filter: brightness(.95); }
.library { width: 480px; }
.library .list-item { padding: 6px 20px; border-radius: 0; }
.library .list-item > span:first-child { overflow-wrap: anywhere; }
.album-list { max-height: 45dvh; overflow: auto; }
.album-list button:hover { background: var(--muted); }
@media (max-width: 799px) {
	.photo-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; }
	.album-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
}
</style>
