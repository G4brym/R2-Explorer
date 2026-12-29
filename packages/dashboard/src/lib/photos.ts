import { api } from "boot/axios";
import {
	onUploaded,
	uploads as transfers,
} from "components/utils/uploadManager";
import { encode } from "src/appUtils";
import {
	dateFromName,
	readPhoto,
} from "../../../worker/src/modules/photos/metadata";

export type Photo = {
	id: string;
	key: string;
	etag: string;
	size: number;
	video: number;
	taken: number;
	width: number | null;
	height: number | null;
	orientation: number;
	/** 0 none, 1 embedded preview, 2 ready, 3 failed, 4 failed with a preview */
	thumb: number;
	favorite: number;
};

const SIDE = 480;
const heic = /\.hei[cf]$/i;
const agent = navigator.userAgent;
const safari = /Safari\//.test(agent) && !/Chrom(e|ium)\/|Android/.test(agent);
const mimeTypes: Record<string, string> = {
	avif: "image/avif",
	gif: "image/gif",
	heic: "image/heic",
	heif: "image/heif",
	jpeg: "image/jpeg",
	jpg: "image/jpeg",
	m4v: "video/mp4",
	mov: "video/quicktime",
	mp4: "video/mp4",
	png: "image/png",
	webm: "video/webm",
	webp: "image/webp",
};

export const photoTypes = Object.keys(mimeTypes)
	.map((extension) => `.${extension}`)
	.join(",");
export const isPhotoName = (name: string) =>
	(name.split(".").pop() ?? "").toLowerCase() in mimeTypes;
export const photoName = (photo: { key: string }) =>
	photo.key.split("/").pop() ?? "";

/** Most browsers can't open these, another one may add the thumbnail later. */
export const canDecode = (photo: {
	key: string;
	video: number;
	size: number;
}) =>
	photo.size <= (photo.video ? 100 : 80) * 1024 ** 2 &&
	(safari || !heic.test(photo.key));

export const photosUrl = (bucket: string) =>
	`/buckets/${encodeURIComponent(bucket)}/photos`;
const thumbnailUrl = (bucket: string, photo: Photo) =>
	`${photosUrl(bucket)}/${photo.id}/thumbnail`;

export async function loadThumbnail(
	bucket: string,
	photo: Photo,
	signal?: AbortSignal,
) {
	const { data } = await api.get<Blob>(thumbnailUrl(bucket, photo), {
		params: { v: `${photo.etag}-${photo.thumb}` },
		responseType: "blob",
		signal,
	});
	return data;
}

export async function loadOriginal(
	bucket: string,
	photo: Pick<Photo, "key">,
	signal?: AbortSignal,
) {
	const { data } = await api.get<Blob>(
		`/buckets/${encodeURIComponent(bucket)}/${encodeURIComponent(encode(photo.key))}`,
		{ responseType: "blob", signal },
	);
	const extension = (photo.key.split(".").pop() ?? "").toLowerCase();
	// Files uploaded by other tools often have no type, never trust a wrong one
	return data.slice(0, data.size, mimeTypes[extension] ?? "");
}

function drawVideo<T>(blob: Blob, draw: (video: HTMLVideoElement) => T) {
	const url = URL.createObjectURL(blob);
	const video = document.createElement("video");
	let timer: number;
	return new Promise<T>((resolve, reject) => {
		timer = window.setTimeout(() => reject(new Error("Timeout")), 15_000);
		video.muted = true;
		video.playsInline = true;
		video.preload = "auto";
		video.onerror = () => reject(new Error("Unsupported video"));
		video.onloadeddata = () => {
			video.currentTime = Math.min(1, (video.duration || 0) / 2);
		};
		video.onseeked = () => {
			try {
				resolve(draw(video));
			} catch (error) {
				reject(error);
			}
		};
		video.src = url;
	}).finally(() => {
		window.clearTimeout(timer);
		video.removeAttribute("src");
		video.load();
		URL.revokeObjectURL(url);
	});
}

function shrink(
	source: CanvasImageSource,
	width: number,
	height: number,
): HTMLCanvasElement {
	if (!width || !height) throw new Error("Empty image");
	const scale = Math.min(1, SIDE / Math.min(width, height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width * scale));
	// Panoramas would be huge otherwise
	canvas.height = Math.max(1, Math.round(height * scale));
	const limit = 1600 / Math.max(canvas.width, canvas.height);
	if (limit < 1) {
		canvas.width = Math.max(1, Math.round(canvas.width * limit));
		canvas.height = Math.max(1, Math.round(canvas.height * limit));
	}
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Canvas unavailable");
	context.fillStyle = "#fff";
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.imageSmoothingQuality = "high";
	context.drawImage(source, 0, 0, canvas.width, canvas.height);
	return canvas;
}

export async function createThumbnail(blob: Blob, isVideo: boolean) {
	let canvas: HTMLCanvasElement;
	if (isVideo)
		canvas = await drawVideo(blob, (video) =>
			shrink(video, video.videoWidth, video.videoHeight),
		);
	else {
		const bitmap = await createImageBitmap(blob, {
			imageOrientation: "from-image",
		});
		canvas = shrink(bitmap, bitmap.width, bitmap.height);
		bitmap.close();
	}
	const encodeAs = (type: string) =>
		new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.8));
	let result = await encodeAs("image/webp");
	// Browsers without WebP support answer with a PNG
	if (result?.type !== "image/webp") result = await encodeAs("image/jpeg");
	if (!result) throw new Error("Unable to create the thumbnail");
	return result;
}

/** Saves the thumbnail and returns the updated state. */
export async function saveThumbnail(
	bucket: string,
	photo: Photo,
	thumbnail: Blob | null,
) {
	const { data } = await api.put<{ thumb: number }>(
		thumbnailUrl(bucket, photo),
		thumbnail,
		{
			params: { etag: photo.etag, ...(thumbnail ? {} : { failed: 1 }) },
			headers: { "Content-Type": "application/octet-stream" },
		},
	);
	return data.thumb;
}

// Originals are large, only download a few at the same time
const waiting: (() => void)[] = [];
let active = 0;
async function slot() {
	if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
	else active++;
}
function release() {
	const next = waiting.shift();
	if (next) next();
	else active--;
}

/**
 * Creates a missing thumbnail from the original. `save` is false for people that
 * can only read, they still see it. Returns null when it's not possible.
 */
export async function addThumbnail(
	bucket: string,
	photo: Photo,
	save: boolean,
	signal?: AbortSignal,
) {
	if (!canDecode(photo)) return null;
	await slot();
	try {
		if (signal?.aborted) return null;
		const original = await loadOriginal(bucket, photo, signal);
		let thumbnail: Blob | null = null;
		try {
			thumbnail = await createThumbnail(original, !!photo.video);
		} catch {
			// Damaged, don't download it again on every visit
		}
		if (save) photo.thumb = await saveThumbnail(bucket, photo, thumbnail);
		return thumbnail;
	} finally {
		release();
	}
}

/** Where a new photo goes: a folder per month, from the date it was taken. */
export async function photoDestination(file: File, folder: string) {
	const header = new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer());
	const taken =
		readPhoto(header).taken ?? dateFromName(file.name) ?? file.lastModified;
	const [year, month] = new Date(taken).toISOString().split("-");
	return `${folder}${year}/${month}/${file.name}`;
}

/** Name for another file with the same name: "a.jpg" becomes "a (1).jpg". */
export function numbered(key: string, index: number) {
	const dot = key.lastIndexOf(".");
	return index ? `${key.slice(0, dot)} (${index})${key.slice(dot)}` : key;
}

/** Object keys that exist, or that this batch is going to create. */
async function exists(bucket: string, key: string) {
	return api
		.get<{ size: number }>(
			`/buckets/${encodeURIComponent(bucket)}/${encodeURIComponent(encode(key))}/head`,
		)
		.then(({ data }) => data)
		.catch((error) => {
			if (error.response?.status === 404) return null;
			throw error;
		});
}

/** Picks a key for each file. Never replaces a photo, skips the ones already there. */
export async function planUploads(
	bucket: string,
	folder: string,
	files: File[],
	onProgress?: (done: number) => void,
) {
	const uploads: { file: File; key: string; createOnly: true }[] = [];
	const taken = new Map<string, { size: number }>();
	const find = async (key: string) =>
		taken.get(key) ??
		// Still being uploaded, so it isn't in the bucket yet
		transfers.items.find((t) => t.bucket === bucket && t.key === key) ??
		(await exists(bucket, key));
	let skipped = 0;
	for (let i = 0; i < files.length; i += 8) {
		onProgress?.(i);
		// The first name is almost always free, check a few at the same time
		const batch = await Promise.all(
			files.slice(i, i + 8).map(async (file) => {
				const wanted = await photoDestination(file, folder);
				return { file, wanted, first: await find(wanted) };
			}),
		);
		for (const { file, wanted, first } of batch) {
			for (let index = 0; ; index++) {
				const key = numbered(wanted, index);
				const other = taken.get(key) ?? (index ? await find(key) : first);
				const pending = transfers.items.find((t) => t === other);
				// The same file again continues an upload that stopped
				const resumes =
					pending?.size === file.size &&
					pending.lastModified === file.lastModified;
				if (!other || resumes) {
					taken.set(key, file);
					uploads.push({ file, key, createOnly: true });
					break;
				}
				if (other.size === file.size) {
					skipped++;
					break;
				}
			}
		}
	}
	return { uploads, skipped };
}

// Uploads can finish after leaving the page, keep adding them to the library
const folders = new Map<string, string[]>();
let onIndexed: (bucket: string, photo: Photo) => void = () => {};
export function watchUploads(
	bucket: string,
	library: string[],
	callback: typeof onIndexed,
) {
	folders.set(bucket, library);
	onIndexed = callback;
	return () => {
		if (onIndexed === callback) onIndexed = () => {};
	};
}

onUploaded(
	async ({
		bucket,
		key,
		file,
	}: { bucket: string; key: string; file: File }) => {
		if (
			!isPhotoName(key) ||
			!folders.get(bucket)?.some((folder) => key.startsWith(folder))
		)
			return;
		try {
			const { data } = await api.post<Photo>(`${photosUrl(bucket)}/index`, {
				key,
			});
			if (canDecode(data)) {
				const thumbnail = await createThumbnail(file, !!data.video).catch(
					() => null,
				);
				data.thumb = await saveThumbnail(bucket, data, thumbnail);
			}
			onIndexed(bucket, data);
		} catch (error) {
			// The file is safe, the next scan adds it
			console.error("Unable to add the photo to the library", error);
		}
	},
);
