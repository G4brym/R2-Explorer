import { api } from "boot/axios";
import { encode, messageOf, savedAs, statusOf } from "src/appUtils";
import { reactive } from "vue";

// Cloudflare limits request bodies to 100MB, anything bigger must be multipart
export const PART_SIZE = 8 * 1024 * 1024;
const STORAGE_PREFIX = "r2_explorer_upload:";
const MAX_ATTEMPTS = 5;
const SPEED_WINDOW_MS = 10_000;
const SAMPLE_SIZE = 64 * 1024;
const PERSISTED_FIELDS = [
	"id",
	"user",
	"bucket",
	"key",
	"name",
	"size",
	"lastModified",
	"fingerprint",
	"partSize",
	"uploadId",
	"parts",
	"completion",
	"createOnly",
	"rename",
] as const;

type Part = { partNumber: number; etag: string };
type Status =
	| "queued"
	| "uploading"
	| "completing"
	| "paused"
	| "conflict"
	| "error"
	| "needs-file"
	| "cancelling";
/** What survives a refresh. */
type Saved = {
	id: string;
	user: string | null;
	bucket: string;
	key: string;
	name: string;
	size: number;
	lastModified: number;
	fingerprint?: string;
	partSize: number;
	uploadId: string | null;
	parts: Part[];
	completion: { previous: string | null } | null;
	createOnly?: boolean;
	/** Looks for a free name instead of asking again. */
	rename?: boolean;
};
export type UploadItem = Saved & {
	file: File | null;
	status: Status;
	error: string;
	persisted: boolean;
	loaded: number;
	speed: number;
	samples: { now: number; loaded: number }[];
	controller: AbortController | null;
	task: Promise<boolean> | null;
};
export type Uploaded = { bucket: string; key: string; file: File };
type NewUpload = { file: File; key: string; createOnly?: boolean };

/**
 * Module level state, so uploads keep running while navigating between pages.
 *
 * Item status: queued | uploading | completing | paused | error | needs-file |
 * cancelling | conflict. Finished uploads are removed from the list.
 */
export const uploads = reactive({ items: [] as UploadItem[] });

// Pending uploads are only shown to the user that started them
let currentUser: string | null = null;

let onIdle: (finished: number) => void = () => {};
export function setOnIdle(callback: typeof onIdle) {
	onIdle = callback;
}

const listeners = new Set<(upload: Uploaded) => unknown>();
/** Called with { bucket, key, file } after each file. Returns the way to stop. */
export function onUploaded(callback: (upload: Uploaded) => unknown) {
	listeners.add(callback);
	return () => listeners.delete(callback);
}

// ---------- Persistence: one localStorage entry per upload, so that tabs don't
// overwrite each other. Only metadata is stored, never file contents.

function save(item: UploadItem) {
	const record = Object.fromEntries(
		PERSISTED_FIELDS.map((field) => [field, item[field]]),
	);
	try {
		localStorage.setItem(STORAGE_PREFIX + item.id, JSON.stringify(record));
		item.persisted = true;
	} catch (e) {
		// Storage full or blocked: upload still works, but can't survive a refresh
		console.warn(`Unable to persist upload ${item.name}: ${messageOf(e)}`);
	}
}

function load(id: string): Saved | null {
	try {
		const record = JSON.parse(
			localStorage.getItem(STORAGE_PREFIX + id) ?? "null",
		);
		return record?.uploadId &&
			record.id === id &&
			record.partSize > 0 &&
			Array.isArray(record.parts)
			? record
			: null;
	} catch {
		return null;
	}
}

function forget(item: UploadItem) {
	try {
		localStorage.removeItem(STORAGE_PREFIX + item.id);
	} catch {}
	item.persisted = false;
}

function resetSession(item: UploadItem) {
	forget(item);
	item.uploadId = null;
	item.parts = [];
	item.completion = null;
	item.loaded = 0;
}

function removeItem(item: UploadItem) {
	const index = uploads.items.findIndex(({ id }) => id === item.id);
	if (index !== -1) uploads.items.splice(index, 1);
}

function addItem(
	data: Partial<UploadItem> & Omit<Saved, "uploadId" | "parts" | "completion">,
) {
	uploads.items.push({
		file: null,
		status: "queued",
		error: "",
		uploadId: null,
		parts: [],
		completion: null,
		persisted: false,
		loaded: 0,
		speed: 0,
		samples: [],
		controller: null,
		task: null,
		...data,
	});
	// Return the reactive proxy, not the raw object
	return uploads.items[uploads.items.length - 1];
}

function restore() {
	let ids: string[] = [];
	try {
		ids = Object.keys(localStorage)
			.filter((name) => name.startsWith(STORAGE_PREFIX))
			.map((name) => name.slice(STORAGE_PREFIX.length));
	} catch {}

	for (const record of ids.map(load)) {
		if (!record || (record.user ?? null) !== currentUser) continue;
		addItem({
			...record,
			status: "needs-file",
			persisted: true,
			loaded: completedBytes(record),
		});
	}
}

// ---------- Helpers

function partBytes(item: Saved, partNumber: number) {
	return Math.min(item.partSize, item.size - (partNumber - 1) * item.partSize);
}

function completedBytes(item: Saved) {
	return item.parts.reduce(
		(total, part) => total + partBytes(item, part.partNumber),
		0,
	);
}

/** Hash of samples from the start, middle and end (cyrb53, not for security). */
async function getFingerprint(file: File) {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (const position of [0, file.size / 2, file.size - SAMPLE_SIZE]) {
		const start = Math.max(0, Math.floor(position));
		const buffer = await file.slice(start, start + SAMPLE_SIZE).arrayBuffer();
		for (const byte of new Uint8Array(buffer)) {
			h1 = Math.imul(h1 ^ byte, 2654435761);
			h2 = Math.imul(h2 ^ byte, 1597334677);
		}
	}
	return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

async function matches(item: UploadItem, file: File) {
	return (
		file.name === item.name &&
		file.size === item.size &&
		file.lastModified === item.lastModified &&
		(!item.fingerprint || (await getFingerprint(file)) === item.fingerprint)
	);
}

function setLoaded(item: UploadItem, loaded: number) {
	const now = Date.now();
	// Progress goes back when a part is retried, start measuring again
	if (loaded < item.loaded) item.samples = [];
	item.loaded = Math.min(loaded, item.size);
	item.samples.push({ now, loaded: item.loaded });
	while (now - item.samples[0].now > SPEED_WINDOW_MS) item.samples.shift();

	const first = item.samples[0];
	const elapsed = now - first.now;
	item.speed =
		elapsed >= 500 ? ((item.loaded - first.loaded) * 1000) / elapsed : 0;
}

function throwIfAborted(signal?: AbortSignal) {
	if (signal?.aborted) throw new Error("Upload interrupted");
}

function wait(ms: number, signal?: AbortSignal) {
	return new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			resolve();
		});
	});
}

/** Retries network errors, timeouts, rate limits and server errors. */
async function withRetry<T>(
	operation: () => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		throwIfAborted(signal);
		try {
			return await operation();
		} catch (e) {
			throwIfAborted(signal);
			const status = statusOf(e);
			const retriable =
				!status || status === 408 || status === 429 || status >= 500;
			if (!retriable || attempt === MAX_ATTEMPTS) throw e;
			await wait(Math.min(1000 * 2 ** (attempt - 1), 10_000), signal);
		}
	}
}

const taken = "Destination already exists";
class Conflict extends Error {
	response = { status: 409, data: taken };
}
const isConflict = (e: unknown) =>
	statusOf(e) === 409 && messageOf(e) === taken;

/** "a.txt", "a (2).txt", "a (3).txt"… */
export function nextName(key: string) {
	const [, base, count, extension = ""] =
		/^(.*?)(?: \((\d+)\))?(\.[^./]+)?$/s.exec(key) ?? [];
	// Hidden files start with a dot, it isn't an extension
	if (!base || base.endsWith("/")) return `${key} (2)`;
	return `${base} (${count ? Number(count) + 1 : 2})${extension}`;
}

/** Prevents two tabs from working on the same upload. */
async function withLock<T>(
	item: UploadItem,
	operation: () => Promise<T>,
): Promise<T> {
	if (!navigator.locks) return operation();
	return navigator.locks.request(
		STORAGE_PREFIX + item.id,
		{ ifAvailable: true },
		(lock) => {
			if (!lock) throw new Error("This upload is active in another tab");
			return operation();
		},
	);
}

// ---------- Transfer

function httpMetadata(file: File) {
	return encode(JSON.stringify({ contentType: file.type }));
}

function postBlob(
	path: string,
	blob: Blob,
	params: object,
	signal: AbortSignal,
	onProgress: (loaded: number) => void,
) {
	return api.post(path, blob, {
		params,
		signal,
		headers: { "Content-Type": "application/octet-stream" },
		onUploadProgress: (event) => onProgress(event.loaded),
	});
}

/** Current version of the target object, null when it doesn't exist. */
async function statTarget(item: UploadItem) {
	try {
		const { data } = await withRetry(() =>
			api.get(
				`/buckets/${item.bucket}/${encodeURIComponent(encode(item.key))}/head`,
			),
		);
		return data?.uploaded ? { uploaded: data.uploaded, size: data.size } : null;
	} catch (e) {
		if (statusOf(e) === 404) return null;
		throw e;
	}
}

async function complete(item: UploadItem) {
	item.status = "completing";
	if (!item.completion) {
		item.completion = { previous: (await statTarget(item))?.uploaded ?? null };
		save(item);
	}

	try {
		await withRetry(() =>
			api.post(`/buckets/${item.bucket}/multipart/complete`, {
				key: encode(item.key),
				uploadId: item.uploadId,
				parts: [...item.parts].sort((a, b) => a.partNumber - b.partNumber),
				...(item.createOnly ? { createOnly: true } : {}),
			}),
		);
	} catch (e) {
		// If the response of a successful complete was lost, retrying is rejected
		// even though the object is already there
		if ([400, 409].includes(statusOf(e) ?? 0)) {
			const target = await statTarget(item);
			if (
				target?.size === item.size &&
				target.uploaded !== item.completion?.previous
			) {
				return;
			}
		}
		throw e;
	}
}

async function transferMultipart(
	item: UploadItem,
	file: File,
	signal: AbortSignal,
) {
	const { bucket } = item;
	if (!item.fingerprint) item.fingerprint = await getFingerprint(file);

	if (item.persisted) {
		// Another tab may have advanced, finished or cancelled this upload
		const record = load(item.id);
		if (!record) {
			resetSession(item);
			throw new Error(
				"Upload was finished or cancelled in another tab. Retry to upload it again",
			);
		}
		item.parts = record.parts;
		item.completion = record.completion;
	}

	if (!item.uploadId) {
		// Ask before sending a large file
		if (item.createOnly && (await statTarget(item))) throw new Conflict(taken);
		// Not abortable: the id is needed to clean up the upload on cancel
		const { data } = await withRetry(
			() =>
				api.post(`/buckets/${bucket}/multipart/create`, null, {
					params: { key: encode(item.key), httpMetadata: httpMetadata(file) },
				}),
			signal,
		);
		item.uploadId = data.uploadId;
		save(item);
	}

	const partCount = Math.ceil(item.size / item.partSize);
	try {
		for (let partNumber = 1; partNumber <= partCount; partNumber++) {
			throwIfAborted(signal);
			if (item.parts.some((part) => part.partNumber === partNumber)) continue;

			const base = completedBytes(item);
			const start = (partNumber - 1) * item.partSize;
			const chunk = file.slice(start, start + partBytes(item, partNumber));
			await chunk
				.slice(0, 1)
				.arrayBuffer()
				.catch(() => {
					throw new Error("File was moved or changed since it was selected");
				});

			const { data } = await withRetry(() => {
				setLoaded(item, base);
				return postBlob(
					`/buckets/${bucket}/multipart/upload`,
					chunk,
					{ key: encode(item.key), uploadId: item.uploadId, partNumber },
					signal,
					(loaded) =>
						!signal.aborted &&
						setLoaded(item, base + Math.min(loaded, chunk.size)),
				);
			}, signal);

			item.parts.push({ partNumber, etag: data.etag });
			save(item);
			setLoaded(item, completedBytes(item));
		}

		throwIfAborted(signal);
		await complete(item);
	} catch (e) {
		if (/upload does not exist|NoSuchUpload/i.test(messageOf(e))) {
			resetSession(item);
			throw new Error("Upload expired. Retry to start from the beginning");
		}
		throw e;
	}
	forget(item);
}

async function transferSingle(
	item: UploadItem,
	file: File,
	signal: AbortSignal,
) {
	let attempts = 0;
	const send = () => {
		attempts++;
		setLoaded(item, 0);
		return postBlob(
			`/buckets/${item.bucket}/upload`,
			file,
			{
				key: encode(item.key),
				httpMetadata: httpMetadata(file),
				...(item.createOnly ? { createOnly: true } : {}),
			},
			signal,
			(loaded) => !signal.aborted && setLoaded(item, loaded),
		);
	};
	try {
		await withRetry(send, signal);
	} catch (e) {
		// The first attempt may have worked, with its response lost
		if (statusOf(e) !== 409 || attempts < 2) throw e;
		if ((await savedAs(item.bucket, item.key, file)) === null) throw e;
	}
}

async function useNextName(item: UploadItem) {
	const { uploadId, key } = item;
	if (uploadId) {
		// An upload can't change its name, start again
		resetSession(item);
		await api
			.post(`/buckets/${item.bucket}/multipart/abort`, {
				key: encode(key),
				uploadId,
			})
			.catch(() => {});
	}
	item.key = nextName(key);
	item.status = "queued";
}

/** Returns true when the upload finished. */
async function run(item: UploadItem) {
	const { file } = item;
	if (!file) return false;
	const controller = new AbortController();
	item.controller = controller;
	item.status = "uploading";
	item.error = "";
	item.samples = [];
	item.speed = 0;

	try {
		await withLock(item, () =>
			item.size > item.partSize
				? transferMultipart(item, file, controller.signal)
				: transferSingle(item, file, controller.signal),
		);
		const { bucket, key } = item;
		removeItem(item);
		for (const listener of listeners) listener({ bucket, key, file });
		return true;
	} catch (e) {
		// Bytes of the interrupted part have to be sent again
		item.loaded = completedBytes(item);
		// When aborted, status was already set by pause/cancel (or by a resume)
		if (!controller.signal.aborted) {
			if (isConflict(e) && item.rename) await useNextName(item);
			else if (isConflict(e)) item.status = "conflict";
			else {
				console.error(`Unable to upload file ${item.name}: ${messageOf(e)}`);
				item.status = "error";
				item.error = messageOf(e);
			}
		}
		return false;
	} finally {
		item.speed = 0;
		item.controller = null;
	}
}

let pumping = false;
async function pump() {
	if (pumping) return;
	pumping = true;
	let finished = 0;
	try {
		for (;;) {
			const item = uploads.items.find(({ status }) => status === "queued");
			if (!item) break;
			item.task = run(item);
			if (await item.task) finished += 1;
		}
	} finally {
		pumping = false;
	}
	if (finished > 0) onIdle(finished);
}

// ---------- Actions

/** files: [{ file, key, createOnly }]. With `createOnly` nothing is replaced. */
export async function enqueue(files: NewUpload[], bucket: string) {
	for (const { file, key, createOnly } of files) {
		// Selecting the same file again continues the existing upload
		let existing: UploadItem | null = null;
		for (const item of uploads.items) {
			if (
				item.bucket === bucket &&
				item.key === key &&
				item.status !== "cancelling" &&
				(await matches(item, file).catch(() => false))
			) {
				existing = item;
				break;
			}
		}

		if (existing) {
			if (["needs-file", "paused", "error"].includes(existing.status)) {
				existing.file = file;
				existing.status = "queued";
			}
			continue;
		}

		addItem({
			id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
			user: currentUser,
			bucket,
			key,
			name: file.name,
			size: file.size,
			lastModified: file.lastModified,
			createOnly,
			partSize: Math.min(
				95 * 1024 * 1024,
				Math.max(PART_SIZE, Math.ceil(file.size / 10000)),
			),
			file,
		});
	}
	pump();
}

/** Continue an upload from before a refresh, only with the exact same file. */
export async function attachFile(item: UploadItem, file: File) {
	const valid = await matches(item, file).catch(() => false);
	if (item.status !== "needs-file") return;
	if (!valid) {
		item.error = `"${file.name}" is not the same file, or it was modified. Select the original "${item.name}"`;
		return;
	}
	item.file = file;
	item.error = "";
	item.status = "queued";
	pump();
}

export function pause(item: UploadItem) {
	if (!["queued", "uploading"].includes(item.status)) return;
	item.status = "paused";
	item.controller?.abort();
}

/** Also used to retry after an error. */
export function resume(item: UploadItem) {
	if (!["paused", "error"].includes(item.status)) return;
	item.error = "";
	item.status = item.file ? "queued" : "needs-file";
	pump();
}

/** What to do with files whose name is already in use. */
export async function solve(items: UploadItem[], choice: "replace" | "keep") {
	for (const item of items) {
		if (item.status !== "conflict") continue;
		if (choice === "keep") {
			item.rename = true;
			await useNextName(item);
			continue;
		}
		item.createOnly = false;
		if (item.persisted) save(item);
		item.status = "queued";
	}
	pump();
}

export async function cancel(item: UploadItem) {
	if (["completing", "cancelling"].includes(item.status)) return;
	item.status = "cancelling";
	item.error = "";
	item.controller?.abort();
	await item.task;

	try {
		await withLock(item, async () => {
			if (!item.uploadId) return;
			// Already finished or cancelled in another tab
			if (item.persisted && !load(item.id)) return;
			try {
				await withRetry(() =>
					api.post(`/buckets/${item.bucket}/multipart/abort`, {
						key: encode(item.key),
						uploadId: item.uploadId,
					}),
				);
			} catch (e) {
				// 400: R2 doesn't know this upload anymore, nothing left to clean up
				if (statusOf(e) !== 400) throw e;
			}
			forget(item);
		});
		removeItem(item);
	} catch (e) {
		item.status = "error";
		item.error = `Unable to cancel: ${messageOf(e)}`;
	}
}

/** Call on sign in and sign out. Interrupted uploads can be resumed later. */
export function setUploadUser(username?: string | null) {
	const user = username ?? null;
	if (user === currentUser) return;
	for (const item of uploads.items) pause(item);
	uploads.items.splice(0);
	currentUser = user;
	restore();
}

restore();

// Only large files can continue later, and only from the last part
window.addEventListener("beforeunload", (event) => {
	const active = ["queued", "uploading", "completing", "paused", "conflict"];
	if (uploads.items.some(({ status }) => active.includes(status)))
		event.preventDefault();
});

// Drop restored uploads that were finished or cancelled in another tab
window.addEventListener("storage", (event) => {
	if (event.newValue !== null || !event.key?.startsWith(STORAGE_PREFIX)) return;
	const id = event.key.slice(STORAGE_PREFIX.length);
	const item = uploads.items.find((upload) => upload.id === id);
	if (item?.status === "needs-file") removeItem(item);
});
