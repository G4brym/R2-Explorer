import { api } from "boot/axios";
import { encode } from "src/appUtils";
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
];

/**
 * Module level state, so uploads keep running while navigating between pages.
 *
 * Item status: queued | uploading | completing | paused | error | needs-file |
 * cancelling. Finished uploads are removed from the list.
 */
export const uploads = reactive({ items: /** @type {any[]} */ ([]) });

// Pending uploads are only shown to the user that started them
let currentUser = null;

let onIdle = () => {};
export function setOnIdle(callback) {
	onIdle = callback;
}

const listeners = new Set();
/** Called with { bucket, key, file } after each file. Returns the way to stop. */
export function onUploaded(callback) {
	listeners.add(callback);
	return () => listeners.delete(callback);
}

// ---------- Persistence: one localStorage entry per upload, so that tabs don't
// overwrite each other. Only metadata is stored, never file contents.

function save(item) {
	const record = Object.fromEntries(
		PERSISTED_FIELDS.map((field) => [field, item[field]]),
	);
	try {
		localStorage.setItem(STORAGE_PREFIX + item.id, JSON.stringify(record));
		item.persisted = true;
	} catch (e) {
		// Storage full or blocked: upload still works, but can't survive a refresh
		console.warn(`Unable to persist upload ${item.name}: ${e.message}`);
	}
}

function load(id) {
	try {
		const record = JSON.parse(localStorage.getItem(STORAGE_PREFIX + id));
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

function forget(item) {
	try {
		localStorage.removeItem(STORAGE_PREFIX + item.id);
	} catch {}
	item.persisted = false;
}

function resetSession(item) {
	forget(item);
	item.uploadId = null;
	item.parts = [];
	item.completion = null;
	item.loaded = 0;
}

function removeItem(item) {
	const index = uploads.items.findIndex(({ id }) => id === item.id);
	if (index !== -1) uploads.items.splice(index, 1);
}

function addItem(data) {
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
	let ids = [];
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

function partBytes(item, partNumber) {
	return Math.min(item.partSize, item.size - (partNumber - 1) * item.partSize);
}

function completedBytes(item) {
	return item.parts.reduce(
		(total, part) => total + partBytes(item, part.partNumber),
		0,
	);
}

/** Hash of samples from the start, middle and end (cyrb53, not for security). */
async function getFingerprint(file) {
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

async function matches(item, file) {
	return (
		file.name === item.name &&
		file.size === item.size &&
		file.lastModified === item.lastModified &&
		(!item.fingerprint || (await getFingerprint(file)) === item.fingerprint)
	);
}

function setLoaded(item, loaded) {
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

function throwIfAborted(signal) {
	if (signal?.aborted) throw new Error("Upload interrupted");
}

function wait(ms, signal) {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			resolve();
		});
	});
}

/** Retries network errors, timeouts, rate limits and server errors. */
async function withRetry(operation, signal) {
	for (let attempt = 1; ; attempt++) {
		throwIfAborted(signal);
		try {
			return await operation();
		} catch (e) {
			throwIfAborted(signal);
			const status = e.response?.status;
			const retriable =
				!status || status === 408 || status === 429 || status >= 500;
			if (!retriable || attempt === MAX_ATTEMPTS) throw e;
			await wait(Math.min(1000 * 2 ** (attempt - 1), 10_000), signal);
		}
	}
}

function errorMessage(e) {
	const data = e.response?.data;
	return (
		data?.msg ||
		data?.error ||
		data?.errors?.[0]?.message ||
		(typeof data === "string" && data.length < 300 && data) ||
		e.message
	);
}

/** Prevents two tabs from working on the same upload. */
function withLock(item, operation) {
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

function httpMetadata(file) {
	return encode(JSON.stringify({ contentType: file.type }));
}

function postBlob(path, blob, params, signal, onProgress) {
	return api.post(path, blob, {
		params,
		signal,
		headers: { "Content-Type": "application/octet-stream" },
		onUploadProgress: (event) => onProgress(event.loaded),
	});
}

/** Current version of the target object, null when it doesn't exist. */
async function statTarget(item) {
	try {
		const { data } = await withRetry(() =>
			api.get(
				`/buckets/${item.bucket}/${encodeURIComponent(encode(item.key))}/head`,
			),
		);
		return data?.uploaded ? { uploaded: data.uploaded, size: data.size } : null;
	} catch (e) {
		if (e.response?.status === 404) return null;
		throw e;
	}
}

async function complete(item) {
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
		if ([400, 409].includes(e.response?.status)) {
			const target = await statTarget(item);
			if (
				target?.size === item.size &&
				target.uploaded !== item.completion.previous
			) {
				return;
			}
		}
		throw e;
	}
}

async function transferMultipart(item, signal) {
	const { file, bucket } = item;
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
		if (/upload does not exist|NoSuchUpload/i.test(errorMessage(e))) {
			resetSession(item);
			throw new Error("Upload expired. Retry to start from the beginning");
		}
		throw e;
	}
	forget(item);
}

async function transferSingle(item, signal) {
	let attempts = 0;
	const send = () => {
		attempts++;
		setLoaded(item, 0);
		return postBlob(
			`/buckets/${item.bucket}/upload`,
			item.file,
			{
				key: encode(item.key),
				httpMetadata: httpMetadata(item.file),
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
		if (e.response?.status !== 409 || attempts < 2) throw e;
		if ((await statTarget(item))?.size !== item.size) throw e;
	}
}

/** Returns true when the upload finished. */
async function run(item) {
	const controller = new AbortController();
	item.controller = controller;
	item.status = "uploading";
	item.error = "";
	item.samples = [];
	item.speed = 0;

	try {
		await withLock(item, () =>
			item.size > item.partSize
				? transferMultipart(item, controller.signal)
				: transferSingle(item, controller.signal),
		);
		const { bucket, key, file } = item;
		removeItem(item);
		for (const listener of listeners) listener({ bucket, key, file });
		return true;
	} catch (e) {
		// Bytes of the interrupted part have to be sent again
		item.loaded = completedBytes(item);
		// When aborted, status was already set by pause/cancel (or by a resume)
		if (!controller.signal.aborted) {
			console.error(`Unable to upload file ${item.name}: ${e.message}`);
			item.status = "error";
			item.error = errorMessage(e);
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
export async function enqueue(files, bucket) {
	for (const { file, key, createOnly } of files) {
		// Selecting the same file again continues the existing upload
		let existing = null;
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
export async function attachFile(item, file) {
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

export function pause(item) {
	if (!["queued", "uploading"].includes(item.status)) return;
	item.status = "paused";
	item.controller?.abort();
}

/** Also used to retry after an error. */
export function resume(item) {
	if (!["paused", "error"].includes(item.status)) return;
	item.error = "";
	item.status = item.file ? "queued" : "needs-file";
	pump();
}

export async function cancel(item) {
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
				if (e.response?.status !== 400) throw e;
			}
			forget(item);
		});
		removeItem(item);
	} catch (e) {
		item.status = "error";
		item.error = `Unable to cancel: ${errorMessage(e)}`;
	}
}

/** Call on sign in and sign out. Interrupted uploads can be resumed later. */
export function setUploadUser(username) {
	const user = username ?? null;
	if (user === currentUser) return;
	for (const item of uploads.items) pause(item);
	uploads.items.splice(0);
	currentUser = user;
	restore();
}

restore();

// Drop restored uploads that were finished or cancelled in another tab
window.addEventListener("storage", (event) => {
	if (event.newValue !== null || !event.key?.startsWith(STORAGE_PREFIX)) return;
	const id = event.key.slice(STORAGE_PREFIX.length);
	const item = uploads.items.find((upload) => upload.id === id);
	if (item?.status === "needs-file") removeItem(item);
});
