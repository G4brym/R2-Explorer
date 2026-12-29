<script setup lang="ts">
import { api } from "boot/axios";
import { Button } from "components/ui/button";
import {
	ArrowLeft,
	Bold,
	Code,
	Eye,
	Heading,
	Italic,
	Link,
	List,
	ListTodo,
	NotebookPen,
	Pencil,
	Plus,
	Quote,
	Search,
	Trash2,
	X,
} from "lucide-vue-next";
import type { Emitter } from "mitt";
import {
	ROOT_FOLDER,
	apiHandler,
	decode,
	encode,
	messageOf,
	timeSince,
} from "src/appUtils";
import { restoreFiles } from "src/lib/bulk";
import {
	type Edit,
	type Format,
	continueList,
	format,
	taskMarks,
} from "src/lib/editor";
import { feedback } from "src/lib/feedback";
import { isNotePath, renderNote, resolvePath } from "src/lib/markdown";
import { loadOriginal } from "src/lib/photos";
import { useMainStore } from "stores/main-store";
import {
	computed,
	inject,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	watch,
} from "vue";
import { useRoute, useRouter } from "vue-router";

type Note = {
	key: string;
	title: string;
	excerpt: string;
	tags: string[];
	updated: number;
};
type Open = { bucket: string; key: string; etag: string; saved: string };

const route = useRoute();
const router = useRouter();
const bus = inject<Emitter<Record<string, unknown>>>("bus");
const main = useMainStore();
const bucket = computed(() => String(route.params.bucket));
const base = (name = bucket.value) =>
	`/buckets/${encodeURIComponent(name)}/notes`;
const folder = computed(() => {
	const { notes } = main.config.apps ?? {};
	return (notes || undefined)?.folder || "Notes/";
});
const noteKey = computed(() => {
	try {
		return route.params.note ? decode(String(route.params.note)) : "";
	} catch {
		return "";
	}
});

const notes = ref<Note[]>([]);
const tags = ref<string[]>([]);
const query = ref("");
const tag = ref("");
const loading = ref(true);
const failed = ref("");
const opened = ref<Open | null>(null);
const missing = ref<"" | "missing" | "offline">("");
const text = ref("");
const title = ref("");
const preview = ref(false);
const status = ref<"" | "saving" | "error" | "conflict">("");
const reason = ref("");
const area = ref<HTMLTextAreaElement>();
const rendered = ref<HTMLElement>();

const ago = (time: number) => {
	const age = Date.now() - time;
	if (age < 60_000) return "Just now";
	const text = timeSince(new Date(time));
	return age < 864e5 ? `${text} ago` : text;
};
const titleOf = (key: string) =>
	(key.split("/").pop() ?? "").replace(/\.md$/i, "");
/** First words of a note, without the Markdown syntax or a repeated title. */
function plain({ excerpt, title }: Note) {
	const words = excerpt
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s*(#{1,6}\s|>|[-*+]\s(\[[ x]\]\s)?|\|)/gim, "")
		.replace(/[*`|]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return words.startsWith(title) ? words.slice(title.length).trim() : words;
}
const dirty = computed(
	() => !!opened.value && text.value !== opened.value.saved,
);
const canCreate = computed(() => main.canWrite(bucket.value, folder.value));
const writable = computed(
	() => !!opened.value && main.canWrite(opened.value.bucket, opened.value.key),
);
const statusOf = (error: unknown) =>
	(error as { response?: { status?: number } }).response?.status;

// ---------- List

let listing = 0;
async function loadNotes() {
	const request = ++listing;
	try {
		let pending = true;
		while (pending) {
			const { data } = await api.get<{ notes: Note[]; pending: boolean }>(
				base(),
				{ params: { q: query.value, tag: tag.value } },
			);
			if (request !== listing) return;
			notes.value = data.notes;
			pending = data.pending;
			if (!query.value && !tag.value)
				tags.value = [...new Set(data.notes.flatMap((n) => n.tags))].sort();
		}
		failed.value = "";
	} catch (error) {
		if (request !== listing) return;
		failed.value =
			statusOf(error) === 403
				? "You don't have access to notes in this bucket."
				: "Unable to load the notes.";
	} finally {
		if (request === listing) loading.value = false;
	}
}
let searchTimer: number;
watch([query, tag], () => {
	window.clearTimeout(searchTimer);
	searchTimer = window.setTimeout(loadNotes, 250);
});

// ---------- Save

let saveTimer: number;
let saving: Promise<boolean> | null = null;
let renaming: Promise<void> | null = null;
/** Saves until there is nothing new. Returns false when it wasn't possible. */
async function save(): Promise<boolean> {
	window.clearTimeout(saveTimer);
	// While it's renamed the note has no stable name to save to
	if (saving || renaming) {
		await (saving ?? renaming);
		return save();
	}
	const note = opened.value;
	if (!note || !dirty.value || !writable.value) return true;
	if (status.value === "conflict") return false;
	const content = text.value;
	status.value = "saving";
	saving = (async () => {
		try {
			const { data } = await api.put(`${base(note.bucket)}/file`, {
				key: note.key,
				content,
				etag: note.etag,
			});
			note.etag = data.etag;
			note.saved = content;
			if (opened.value === note) status.value = "";
			return true;
		} catch (error) {
			if (opened.value === note)
				status.value = statusOf(error) === 409 ? "conflict" : "error";
			reason.value = statusOf(error) ? messageOf(error) : "";
			return false;
		} finally {
			saving = null;
		}
	})();
	const done = await saving;
	if (done) loadNotes();
	return done && opened.value === note ? save() : done;
}
watch(text, () => {
	window.clearTimeout(saveTimer);
	if (dirty.value) saveTimer = window.setTimeout(save, 1500);
});

/** Someone else saved this note. Nothing is lost, both versions are kept. */
async function keepBoth() {
	const note = opened.value;
	if (!note) return;
	const { bucket: name } = note;
	const content = text.value;
	const copy = await create(`${titleOf(note.key)} (my version)`, content);
	if (!copy || opened.value !== note) return;
	// Continue in the copy, including what was written in the meantime
	opened.value = { bucket: name, ...copy, saved: content };
	title.value = titleOf(copy.key);
	status.value = "";
	await go(copy.key);
	save();
	loadNotes();
}
async function discard() {
	if (!opened.value) return;
	opened.value.saved = text.value;
	status.value = "";
	await openNote();
}

// ---------- Open

const go = (key: string) =>
	router.push(
		key
			? {
					name: "notes-file",
					params: { bucket: bucket.value, note: encode(key) },
				}
			: { name: "notes-home", params: { bucket: bucket.value } },
	);
/** The address of the note on screen, after a rename or a failed change. */
function showOpened() {
	const note = opened.value;
	if (note && !leaving && !closed && noteKey.value !== note.key)
		router.replace({
			name: "notes-file",
			params: { bucket: note.bucket, note: encode(note.key) },
		});
}
const notSaved = () =>
	feedback.notify({ type: "negative", message: "This note isn't saved yet" });
let leaving = false;
let closed = false;
let opening = 0;
async function openNote() {
	const request = ++opening;
	const key = noteKey.value;
	const name = bucket.value;
	missing.value = "";
	let problem = "" as "" | "missing" | "offline";
	if (!key) {
		opened.value = null;
		return;
	}
	if (opened.value?.key === key && opened.value.bucket === name && dirty.value)
		return;
	const response = await api
		.get(`${base(name)}/file`, { params: { key } })
		.catch((error) => {
			problem = statusOf(error) === 404 ? "missing" : "offline";
			return null;
		});
	if (request !== opening) return;
	// The previous note can be edited until this one arrives
	if (opened.value && dirty.value) {
		const saved = await save();
		if (request !== opening) return;
		if (!saved) {
			notSaved();
			showOpened();
			return;
		}
	}
	missing.value = problem;
	if (!response) {
		opened.value = null;
		return;
	}
	const { etag, content } = response.data;
	opened.value = { bucket: name, key, etag, saved: content };
	text.value = content;
	title.value = titleOf(key);
	status.value = "";
	if (!writable.value) preview.value = true;
}
async function create(name: string, content = "") {
	const url = `${base()}/file`;
	const clean = name.replaceAll("/", "-").trim() || "Untitled";
	for (let i = 0; i < 100; i++) {
		const key = `${folder.value}${clean}${i ? ` ${i + 1}` : ""}.md`;
		try {
			const { data } = await api.put(url, { key, content });
			return { key, etag: String(data.etag) };
		} catch (error) {
			if (statusOf(error) === 409) continue;
			feedback.notify({
				type: "negative",
				message: "Unable to create the note",
			});
			return null;
		}
	}
	return null;
}
async function newNote() {
	// Leaving the open note wouldn't be possible
	if (!(await save())) {
		notSaved();
		return;
	}
	const created = await create("Untitled");
	if (!created) return;
	query.value = "";
	tag.value = "";
	preview.value = false;
	await go(created.key);
	await loadNotes();
	await nextTick();
	titleInput.value?.select();
}
const titleInput = ref<HTMLInputElement>();

async function rename() {
	const note = opened.value;
	const name = title.value.replaceAll("/", "-").trim();
	if (!note || !name || name === titleOf(note.key)) {
		if (note) title.value = titleOf(note.key);
		return;
	}
	if (!(await save())) {
		if (opened.value === note) title.value = titleOf(note.key);
		notSaved();
		return;
	}
	if (opened.value !== note || renaming) return;
	const from = note.key;
	const target = `${from.slice(0, from.lastIndexOf("/") + 1)}${name}.md`;
	renaming = (async () => {
		try {
			const { data } = await apiHandler.renameObject(note.bucket, from, target);
			// Keep the text being written, it's the same note
			note.key = target;
			note.etag = data.etag;
		} catch (error) {
			feedback.notify({
				type: "negative",
				message:
					statusOf(error) === 409
						? "There is already a note with this name"
						: "Unable to rename the note",
			});
		} finally {
			renaming = null;
		}
	})();
	await renaming;
	// Another note can be open by now
	if (opened.value === note) {
		title.value = titleOf(note.key);
		if (noteKey.value === from) showOpened();
		if (dirty.value) save();
	}
	if (note.key === target) loadNotes();
}
const deleteAnyway = () =>
	new Promise<boolean>((resolve) =>
		feedback
			.dialog({
				title: "Delete without saving?",
				message: "Your last changes could not be saved, they will be lost.",
			})
			.onOk(() => resolve(true))
			.onDismiss(() => resolve(false)),
	);
function remove() {
	const note = opened.value;
	if (!note) return;
	feedback
		.dialog({
			title: "Delete note",
			message: main.config.recycleBin
				? `"${titleOf(note.key)}" goes to the recycle bin.`
				: `"${titleOf(note.key)}" is deleted forever.`,
		})
		.onOk(async () => {
			// So that restoring it brings back everything
			if (!(await save()) && !(await deleteAnyway())) return;
			window.clearTimeout(saveTimer);
			await saving;
			await renaming;
			try {
				const { data } = await apiHandler.deleteObject(note.key, note.bucket);
				note.saved = text.value;
				const { bucket: name, key } = note;
				const trash = data?.trash;
				feedback.notify({
					message: "Note deleted",
					timeout: 10_000,
					actions: trash
						? [
								{
									label: "Undo",
									handler: async () => {
										await restoreFiles(name, [trash]);
										bus?.emit("fetchFiles");
										if (bucket.value === name && !noteKey.value && !closed)
											go(key);
									},
								},
							]
						: undefined,
				});
				await go("");
				await loadNotes();
			} catch {
				feedback.notify({ type: "negative", message: "Unable to delete" });
			}
		});
}

// ---------- Formatting

const tools = [
	{ what: "bold", label: "Bold", keys: "Ctrl+B", icon: Bold },
	{ what: "italic", label: "Italic", keys: "Ctrl+I", icon: Italic },
	{ what: "heading", label: "Heading", icon: Heading },
	{ what: "list", label: "List", icon: List },
	{ what: "tasks", label: "Tasks", icon: ListTodo },
	{ what: "quote", label: "Quote", icon: Quote },
	{ what: "code", label: "Code", icon: Code },
	{ what: "link", label: "Link", keys: "Ctrl+K", icon: Link },
] as const;
function change({ from, to, insert, start, end }: Edit) {
	const element = area.value;
	if (!element) return;
	element.focus();
	element.setSelectionRange(from, to);
	// The only way that keeps Ctrl+Z working
	const done = insert
		? document.execCommand("insertText", false, insert)
		: from === to || document.execCommand("delete");
	if (!done) {
		element.setRangeText(insert, from, to);
		text.value = element.value;
	}
	element.setSelectionRange(start, end);
}
function apply(what: Format) {
	const element = area.value;
	if (element && writable.value)
		change(
			format(element.value, element.selectionStart, element.selectionEnd, what),
		);
}
function writing(event: KeyboardEvent) {
	const element = area.value;
	if (!element || event.isComposing) return;
	const { selectionStart: start, selectionEnd: end } = element;
	if (event.key === "Enter" && !event.shiftKey && start === end) {
		const edit = continueList(element.value, start);
		if (edit) {
			event.preventDefault();
			change(edit);
		}
	}
	if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey)
		return;
	const what = ({ b: "bold", i: "italic", k: "link" } as const)[
		event.key.toLowerCase()
	];
	if (!what) return;
	event.preventDefault();
	// Ctrl+K also opens the search
	event.stopPropagation();
	apply(what);
}

// ---------- Images

async function paste(event: ClipboardEvent) {
	const image = [...(event.clipboardData?.files ?? [])].find((file) =>
		/^image\/(png|jpeg|gif|webp|avif)$/.test(file.type),
	);
	const note = opened.value;
	if (!image || !note || !area.value) return;
	event.preventDefault();
	const path = `attachments/${crypto.randomUUID()}.${image.type.slice(6)}`;
	const notice = feedback.notify({ message: "Adding the image…", timeout: 0 });
	try {
		await apiHandler.uploadObjects(
			image,
			note.key.slice(0, note.key.lastIndexOf("/") + 1) + path,
			note.bucket,
		);
		notice({ message: "Image added", timeout: 1500 });
		if (opened.value !== note) return;
		const at = area.value?.selectionStart ?? text.value.length;
		const insert = `![](${path})`;
		const cursor = at + insert.length;
		if (area.value)
			change({ from: at, to: at, insert, start: cursor, end: cursor });
		else text.value = `${text.value}\n${insert}`;
	} catch {
		notice({
			type: "negative",
			message: "Unable to add the image",
			timeout: 3500,
		});
	}
}
/** Where a link to another file of the bucket goes. */
function linked(from: string, link: HTMLElement) {
	const key = resolvePath(from, link.dataset.path ?? "") ?? "";
	const params = { bucket: bucket.value };
	if (key.startsWith(folder.value) && isNotePath(key))
		return { name: "notes-file", params: { ...params, note: encode(key) } };
	const slash = key.lastIndexOf("/") + 1;
	return {
		name: "files-file",
		params: {
			...params,
			folder: slash ? encode(key.slice(0, slash)) : ROOT_FOLDER,
			file: encode(key.slice(slash)),
		},
	};
}
/** Tasks can be done without editing the text. */
async function toggleTask(box: HTMLInputElement) {
	const boxes = [...(rendered.value?.querySelectorAll("input") ?? [])];
	const index = boxes.indexOf(box);
	const at = taskMarks(text.value)[index];
	if (at === undefined) return;
	const mark = text.value[at] === " " ? "x" : " ";
	text.value = text.value.slice(0, at) + mark + text.value.slice(at + 1);
	// It was drawn again. The keyboard continues in the same place
	await nextTick();
	await nextTick();
	rendered.value?.querySelectorAll("input")[index]?.focus();
}
function follow(event: MouseEvent) {
	if (event.target instanceof HTMLInputElement) {
		event.preventDefault();
		toggleTask(event.target);
		return;
	}
	const link = (event.target as Element).closest<HTMLElement>("a[data-path]");
	if (!link || !opened.value || event.ctrlKey || event.metaKey) return;
	event.preventDefault();
	router.push(linked(opened.value.key, link));
}
const html = computed(() => (preview.value ? renderNote(text.value) : ""));
let urls: string[] = [];
function releaseImages() {
	for (const url of urls) URL.revokeObjectURL(url);
	urls = [];
}
watch([html, () => opened.value?.key], async () => {
	await nextTick();
	releaseImages();
	const note = opened.value;
	if (!note) return;
	const boxes = rendered.value?.querySelectorAll("input") ?? [];
	// When they don't match the text, changing one could change another
	if (writable.value && taskMarks(text.value).length === boxes.length)
		for (const box of boxes) box.disabled = false;
	for (const link of rendered.value?.querySelectorAll<HTMLAnchorElement>(
		"a[data-path]",
	) ?? [])
		link.href = router.resolve(linked(note.key, link)).href;
	for (const image of rendered.value?.querySelectorAll<HTMLImageElement>(
		"img[data-src]",
	) ?? []) {
		const key = resolvePath(note.key, image.dataset.src ?? "");
		if (!key) continue;
		loadOriginal(note.bucket, { key })
			.then((blob) => {
				// Replaced by a newer preview
				if (!image.isConnected) return;
				const url = URL.createObjectURL(blob);
				urls.push(url);
				image.src = url;
			})
			.catch(() => {
				image.alt = image.alt || "Image not found";
			});
	}
});

// ---------- Page

function onKey(event: KeyboardEvent) {
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
		event.preventDefault();
		save();
	}
}
function beforeUnload(event: BeforeUnloadEvent) {
	if (dirty.value) event.preventDefault();
}
const stopGuard = router.beforeEach(async (to) => {
	if (!opened.value || !dirty.value) return true;
	if (
		to.params.note === encode(opened.value.key) &&
		to.params.bucket === opened.value.bucket
	)
		return true;
	leaving = true;
	const saved = await save();
	leaving = false;
	if (saved) return true;
	notSaved();
	// It can have a new name
	setTimeout(showOpened);
	return false;
});
watch(noteKey, () => {
	if (opened.value?.key !== noteKey.value) openNote();
});
watch(bucket, () => {
	notes.value = [];
	tags.value = [];
	query.value = "";
	tag.value = "";
	loading.value = true;
	loadNotes();
	openNote();
});
/** Something was restored from the recycle bin. */
function restored() {
	loadNotes();
	if (!opened.value) openNote();
}
onMounted(() => {
	bus?.on("newNote", newNote);
	bus?.on("fetchFiles", restored);
	document.addEventListener("keydown", onKey);
	window.addEventListener("beforeunload", beforeUnload);
	loadNotes();
	openNote();
});
onBeforeUnmount(() => {
	closed = true;
	// Written while the next page was loading
	save();
	bus?.off("newNote", newNote);
	bus?.off("fetchFiles", restored);
	stopGuard();
	window.clearTimeout(saveTimer);
	window.clearTimeout(searchTimer);
	releaseImages();
	document.removeEventListener("keydown", onKey);
	window.removeEventListener("beforeunload", beforeUnload);
});
</script>
<template>
  <div class="notes" :class="{editing:noteKey}">
    <aside class="note-list">
      <header><h1>Notes</h1><Button v-if="canCreate" aria-label="New note" @click="newNote"><Plus/>New</Button></header>
      <div class="search"><Search/><input v-model="query" type="text" placeholder="Search notes..." aria-label="Search notes"/><button v-if="query" aria-label="Clear search" @click="query=''"><X/></button></div>
      <div v-if="tags.length" class="tags"><button v-for="name in tags" :key="name" :class="{current:tag===name}" :aria-pressed="tag===name" @click="tag=tag===name?'':name">#{{name}}</button></div>
      <div v-if="loading" class="px-3"><div v-for="i in 4" :key="i" class="skeleton"/></div>
      <p v-else-if="failed" class="empty">{{failed}}</p>
      <p v-else-if="!notes.length" class="empty">{{query||tag?'No matches':'No notes yet'}}</p>
      <nav v-else aria-label="Notes"><button v-for="note in notes" :key="note.key" :class="{current:note.key===noteKey}" @click="go(note.key)"><b class="truncate">{{note.title}}</b><span class="truncate">{{plain(note)||'Empty note'}}</span><small>{{ago(note.updated)}}<template v-if="note.tags.length"> · {{note.tags.map(t=>`#${t}`).join(' ')}}</template></small></button></nav>
    </aside>
    <section class="note" v-if="opened">
      <header>
        <button class="icon-btn back" aria-label="Back to notes" @click="go('')"><ArrowLeft/></button>
        <input ref="titleInput" v-model="title" class="note-title" aria-label="Title" :readonly="!writable" @blur="rename" @keydown.enter="($event.target as HTMLElement).blur()"/>
        <small class="save-status" role="status">{{!writable?'Read only':status==='saving'?'Saving…':status==='error'?'Not saved':dirty?'Editing':'Saved'}}</small>
        <div v-if="writable" class="switcher"><button class="icon-btn" aria-label="Edit" :aria-pressed="!preview" @click="preview=false"><Pencil/></button><button class="icon-btn" aria-label="Preview" :aria-pressed="preview" @click="preview=true"><Eye/></button></div>
        <button v-if="writable" class="icon-btn" aria-label="Delete note" @click="remove"><Trash2/></button>
      </header>
      <div v-if="status==='conflict'" class="banner conflict" role="alert"><span class="grow">This note was changed somewhere else.</span><Button variant="outline" @click="discard">Use the other version</Button><Button @click="keepBoth">Keep both</Button></div>
      <div v-else-if="status==='error'" class="banner conflict" role="alert"><span class="grow">Unable to save{{reason?`: ${reason}`:''}}. Your text is still here.</span><Button variant="outline" @click="save">Try again</Button></div>
      <div v-if="writable&&!preview" class="note-tools" role="toolbar" aria-label="Formatting"><button v-for="tool in tools" :key="tool.what" class="icon-btn" :aria-label="tool.label" :title="tool.label+('keys' in tool?` (${tool.keys})`:'')" @mousedown.prevent @click="apply(tool.what)"><component :is="tool.icon"/></button></div>
      <article v-if="preview" ref="rendered" class="markdown note-body" @click="follow" v-html="html"/>
      <textarea v-else ref="area" v-model="text" class="note-body" aria-label="Note" placeholder="Write in Markdown. Add #tags to organize, or paste an image." :readonly="!writable" @paste="paste" @keydown="writing"/>
    </section>
    <section v-else class="note"><div class="empty"><NotebookPen/><h2>{{missing==='offline'?'Unable to open the note':missing?'Note not found':'Select a note'}}</h2><Button v-if="missing==='offline'" variant="outline" @click="openNote">Try again</Button><p v-else>{{missing?'It may have been moved or deleted.':`Notes are Markdown files in ${folder}`}}</p></div></section>
  </div>
</template>
<style>
.notes { display: grid; grid-template-columns: 290px minmax(0, 1fr); height: 100%; }
.note-list { border-right: 1px solid var(--border); overflow: auto; padding: 22px 12px; }
.note-list header { display: flex; justify-content: space-between; align-items: center; padding: 0 6px 16px; }
.note-list h1 { font-size: 22px; }
.note-list .search { width: 100%; display: flex; align-items: center; gap: 8px; }
.note-list nav { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; margin-top: 12px; }
.note-list nav button { display: grid; text-align: left; padding: 10px 12px; border-radius: 10px; }
.note-list nav button:hover { background: var(--muted); }
.note-list nav button.current { background: var(--tint); }
.note-list nav b { font-weight: 600; color: var(--fg); }
.note-list nav span { font-size: 13px; color: var(--sub); }
.note-list nav small { margin-top: 3px; }
.note-list .empty { padding: 50px 12px; }
.tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 10px; max-height: 92px; overflow: auto; }
.tags button { font-size: 12px; padding: 3px 9px; border-radius: 20px; background: var(--muted); color: var(--sub); }
.note { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.note > header { display: flex; align-items: center; gap: 8px; padding: 14px 22px; border-bottom: 1px solid var(--border); }
.note > header .switcher { display: flex; }
.note input.note-title { border: none; background: none; font-size: 19px; font-weight: 620; flex: 1; padding: 4px 6px; letter-spacing: -.03em; }
.note-tools { display: flex; gap: 2px; padding: 6px clamp(10px, 4vw, 56px); border-bottom: 1px solid var(--border); overflow-x: auto; }
.save-status { white-space: nowrap; }
.note .back { display: none; }
.note textarea.note-body, .note-body { flex: 1; min-height: 0; overflow: auto; padding: 26px clamp(16px, 5vw, 64px); }
.note textarea.note-body { border: none; border-radius: 0; resize: none; outline: none; font-size: 15px; line-height: 1.7; }
.note-body.markdown { overflow-wrap: anywhere; font-size: 15px; line-height: 1.7; }
.note-body.markdown img { max-width: 100%; border-radius: 10px; }
.note-body.markdown h1 { font-size: 25px; }
.note-body.markdown h2 { font-size: 20px; }
.note-body.markdown pre { background: var(--muted); border-radius: 10px; padding: 12px 14px; }
.note-body.markdown li:has(> input) { list-style: none; margin-left: -20px; }
.conflict { margin: 14px 22px 0; }
@media (max-width: 799px) {
	.notes { grid-template-columns: minmax(0, 1fr); }
	.note-list { border: none; }
	.notes.editing .note-list, .notes:not(.editing) .note { display: none; }
	.note .back { display: inline-grid; }
	.note > header { padding: 8px 10px; gap: 3px; }
	.note input.note-title { font-size: 16px; }
	.conflict { flex-wrap: wrap; margin: 10px; }
}
</style>
