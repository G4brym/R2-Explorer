import type { AxiosProgressEvent, AxiosRequestConfig } from "axios";
import { api } from "boot/axios";
import { moveLocalMarks } from "src/lib/marks";
import type { Row, Share, StoredObject } from "src/types";
import { useMainStore } from "stores/main-store";

type OnProgress = (event: AxiosProgressEvent) => void;
type Metadata = Record<string, unknown>;
type ListPage = {
	objects?: StoredObject[];
	delimitedPrefixes?: string[];
	truncated: boolean;
	cursor?: string;
};

/** Message of anything that was thrown. */
export function messageOf(error: unknown): string {
	// The answer of the server says what is wrong, in one of these formats
	const { data } =
		(error as { response?: { data?: any } } | undefined)?.response ?? {};
	const text =
		typeof data === "string"
			? data
			: (data?.errors?.[0]?.message ??
				data?.error?.message ??
				data?.msg ??
				data?.error);
	if (typeof text === "string" && text && text.length < 300 && text[0] !== "<")
		return text;
	return error instanceof Error ? error.message : String(error);
}
export const statusOf = (error: unknown) =>
	(error as { response?: { status?: number } } | undefined)?.response?.status;

export const ROOT_FOLDER = "IA=="; // IA== is a space

export function mapFile(obj: StoredObject, prefix: string): Row {
	const date = new Date(obj.uploaded);

	return {
		...obj,
		hash: encode(obj.key),
		nameHash: encode(obj.key.replace(prefix, "")),
		name: obj.key.replace(prefix, ""),
		lastModified: timeSince(date),
		timestamp: date.getTime(),
		size: bytesToSize(obj.size),
		sizeRaw: obj.size,
		type: "file",
		icon: "article",
		color: "grey",
	};
}

export function folderRow(key: string, prefix: string): Row {
	return {
		name: key.slice(prefix.length),
		hash: encode(key),
		key,
		lastModified: "--",
		timestamp: 0,
		size: "--",
		sizeRaw: 0,
		type: "folder",
		icon: "folder",
		color: "orange",
	};
}

export function sleep(ms: number) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The etag of a file when it has exactly this content, otherwise null. */
export async function savedAs(bucket: string, key: string, file: Blob) {
	try {
		const { data, headers } = await api.get<ArrayBuffer>(
			`/buckets/${bucket}/${encodeURIComponent(encode(key))}`,
			{ responseType: "arraybuffer" },
		);
		if (data.byteLength !== file.size) return null;
		const saved = new Uint8Array(data);
		const wanted = new Uint8Array(await file.arrayBuffer());
		if (!wanted.every((byte, i) => byte === saved[i])) return null;
		return String(headers?.etag ?? "").replace(/^(W\/)?"|"$/g, "");
	} catch {
		return null;
	}
}

export async function retryWithBackoff<T>(
	operation: () => Promise<T>,
	maxAttempts = 3,
	initialDelay = 1000,
	maxDelay = 10000,
	backoffFactor = 2,
): Promise<T> {
	let lastError: Error | null = null;

	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		try {
			return await operation();
		} catch (error) {
			lastError = error instanceof Error ? error : new Error(String(error));

			// The same request would be refused again
			const status = statusOf(error) ?? 0;
			const refused =
				status >= 400 && status < 500 && ![408, 429].includes(status);
			if (attempt === maxAttempts || refused) {
				throw lastError;
			}

			// Calculate delay with exponential backoff
			const delay = Math.min(
				initialDelay * Math.pow(backoffFactor, attempt - 1),
				maxDelay,
			);

			// Wait before next attempt
			await new Promise((resolve) => setTimeout(resolve, delay));
		}
	}

	// This line should never be reached due to the throw above
	throw lastError || new Error("Unexpected error in retryWithBackoff");
}

export const timeSince = (date: Date) => {
	const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

	let interval = seconds / 31536000;
	let calc;

	if (interval > 1) {
		// calc = Math.floor(interval)
		// return calc + (calc === 1 ? ' year' : ' years')
		return date.toLocaleDateString();
	}
	interval = seconds / 2592000;
	if (interval > 1) {
		// calc = Math.floor(interval)
		// return calc + (calc === 1 ? ' month' : ' months')
		return date.toLocaleDateString();
	}
	interval = seconds / 86400;
	if (interval > 1) {
		// calc = Math.floor(interval)
		// return calc + (calc === 1 ? ' day' : ' days')
		return date.toLocaleDateString();
	}
	interval = seconds / 3600;
	if (interval > 1) {
		calc = Math.floor(interval);
		return calc + (calc === 1 ? " hour" : " hours");
	}
	interval = seconds / 60;
	if (interval > 1) {
		calc = Math.floor(interval);
		return calc + (calc === 1 ? " minute" : " minutes");
	}

	calc = Math.floor(interval);
	return calc + (calc === 1 ? " second" : " seconds");
};
export const bytesToSize = (bytes: number) => {
	const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
	if (bytes === 0) return "0 Byte";
	const i = Math.floor(Math.log(bytes) / Math.log(1024));
	return `${Math.round(bytes / 1024 ** i)} ${sizes[i]}`;
};

// Must stay exact: "/a.txt" and "a.txt" are different objects
export const encode = (key: string) => {
	return btoa(unescape(encodeURIComponent(key)));
};

export const decode = (key: string) => {
	return decodeURIComponent(escape(atob(key)));
};

/** Folder in the address, "" for the root. */
export function folderOf(params: Record<string, string | string[]>) {
	const folder = String(params.folder ?? "");
	if (!folder || folder === ROOT_FOLDER) return "";
	try {
		return decode(folder);
	} catch {
		// The layout shows that this address is invalid
		return "";
	}
}

export const apiHandler = {
	createFolder: (key: string, bucket: string) => {
		return api.post(`/buckets/${bucket}/folder`, {
			key: encode(key),
		});
	},
	deleteObject: (key: string, bucket: string) => {
		return api.post<{ trash?: string }>(`/buckets/${bucket}/delete`, {
			key: encode(key),
		});
	},
	downloadFile: (
		bucket: string,
		key: string,
		previewConfig: { downloadType: string },
		onDownloadProgress?: OnProgress,
		abortControl?: AbortController,
	) => {
		const extra: AxiosRequestConfig = {};
		if (
			previewConfig.downloadType === "objectUrl" ||
			previewConfig.downloadType === "blob"
		) {
			extra.responseType = "arraybuffer";
		} else {
			// Exactly as stored, axios would convert anything that looks like JSON
			extra.responseType = "text";
			extra.transformResponse = [(data) => data];
		}
		if (abortControl) {
			extra.signal = abortControl.signal;
		}
		if (onDownloadProgress) {
			extra.onDownloadProgress = onDownloadProgress;
		}

		return api.get(
			`/buckets/${bucket}/${encodeURIComponent(encode(key))}`,
			extra,
		);
	},
	headFile: async (bucket: string, key: string): Promise<Row> => {
		let prefix = "";
		if (key.includes("/")) {
			prefix = key.slice(0, key.lastIndexOf("/") + 1);
		}

		const { data } = await api.get<StoredObject>(
			`/buckets/${bucket}/${encodeURIComponent(encode(key))}/head`,
		);
		return mapFile(data, prefix);
	},
	renameObject: async (
		bucket: string,
		oldKey: string,
		newKey: string,
		replace = false,
		merged = false,
	) => {
		const response = await api.post(`/buckets/${bucket}/move`, {
			...(replace ? { replace } : {}),
			...(merged ? { merged } : {}),
			oldKey: encode(oldKey),
			newKey: encode(newKey),
		});
		moveLocalMarks(bucket, oldKey, newKey);
		return response;
	},
	copyObject: (
		bucket: string,
		sourceKey: string,
		destinationKey: string,
		replace = false,
	) => {
		return api.post(`/buckets/${bucket}/copy`, {
			...(replace ? { replace } : {}),
			sourceKey: encode(sourceKey),
			destinationKey: encode(destinationKey),
		});
	},
	updateMetadata: async (
		bucket: string,
		key: string,
		customMetadata: Metadata,
		httpMetadata: Metadata = {},
	) => {
		let prefix = "";
		if (key.includes("/")) {
			prefix = key.slice(0, key.lastIndexOf("/") + 1);
		}

		const resp = await api.post(
			`/buckets/${bucket}/${encodeURIComponent(encode(key))}`,
			{
				customMetadata: customMetadata,
				httpMetadata: httpMetadata,
			},
		);

		if (resp.status === 200) {
			return mapFile(resp.data, prefix);
		}
	},
	uploadObjects: async (
		file: Blob,
		key: string,
		bucket: string,
		callback?: OnProgress,
		metadata: {
			httpMetadata?: Metadata;
			customMetadata?: Metadata;
			/** Answers 409 instead of replacing a file. */
			createOnly?: boolean;
			/** Answers 409 when the file is no longer this version. */
			etag?: string;
		} = {},
	) => {
		let attempts = 0;
		return await retryWithBackoff(
			async () => {
				attempts++;
				return await api.post(`/buckets/${bucket}/upload`, file, {
					params: {
						key: encode(key),
						httpMetadata: encode(
							JSON.stringify({
								contentType: file.type,
								...metadata.httpMetadata,
							}),
						),
						customMetadata: metadata.customMetadata
							? encode(JSON.stringify(metadata.customMetadata))
							: undefined,
						createOnly: metadata.createOnly ? "true" : undefined,
						etag: metadata.etag,
					},
					headers: {
						"Content-Type": "multipart/form-data",
					},
					onUploadProgress: callback,
				});
			},
			5,
			1000,
			10000,
			2,
		).catch(async (error) => {
			// An earlier attempt may have worked, with its answer lost
			const etag =
				statusOf(error) === 409 && attempts > 1
					? await savedAs(bucket, key, file)
					: null;
			if (etag === null) throw error;
			return { data: { etag } };
		});
	},
	listObjects: async (
		bucket: string,
		prefix?: string,
		delimiter = "/",
		cursor: string | null = null,
	) => {
		return await api.get<ListPage>(
			`/buckets/${bucket}?include=customMetadata&include=httpMetadata`,
			{
				params: {
					delimiter: delimiter,
					prefix: prefix ? encode(prefix) : "",
					cursor: cursor,
				},
			},
		);
	},
	/** Everything under a folder, including hidden files and nested folders. */
	listFolder: async (bucket: string, folder: string) => {
		const contents: { key: string }[] = [];
		let cursor: string | null = null;
		do {
			const { data }: { data: ListPage } = await apiHandler.listObjects(
				bucket,
				folder,
				"",
				cursor,
			);
			for (const { key } of data.objects ?? []) {
				// Bulk operations rely on this list, never act outside the folder
				if (!folder || !key.startsWith(folder))
					throw new Error(`Unexpected file outside ${folder}: ${key}`);
				if (key !== folder) contents.push({ key });
			}
			cursor = data.truncated ? (data.cursor ?? null) : null;
		} while (cursor);
		return contents;
	},
	fetchFilePage: async (
		bucket: string,
		prefix: string,
		delimiter = "/",
		cursor: string | null = null,
		displayPrefix: string | null = null,
	) => {
		const mainStore = useMainStore();
		const contentFiles: Row[] = [];
		const contentFolders: Row[] = [];
		const namePrefix = displayPrefix !== null ? displayPrefix : prefix;

		const response = await apiHandler.listObjects(
			bucket,
			prefix,
			delimiter,
			cursor,
		);

		if (response.data.objects) {
			const files = response.data.objects
				.filter((obj) => {
					return (
						!(obj.key.endsWith("/") && delimiter !== "") && obj.key !== prefix
					); // Remove selected folder when delimiter is defined
				})
				.map((obj) => mapFile(obj, namePrefix))
				.filter((obj) => {
					// Remove hidden files
					return !(
						mainStore.showHiddenFiles !== true && obj.name.startsWith(".")
					);
				});

			for (const f of files) {
				contentFiles.push(f);
			}
		}

		if (response.data.delimitedPrefixes) {
			const folders = response.data.delimitedPrefixes
				.map((key) => folderRow(key, namePrefix))
				.filter((obj) => {
					// Remove hidden files
					return !(
						mainStore.showHiddenFiles !== true && obj.name.startsWith(".")
					);
				});

			for (const f of folders) {
				contentFolders.push(f);
			}
		}

		return {
			files: [...contentFolders, ...contentFiles],
			truncated: response.data.truncated,
			cursor: response.data.cursor,
		};
	},
	createShareLink: (bucket: string, key: string, options: object) => {
		return api.post<Pick<Share, "shareId" | "shareUrl" | "expiresAt">>(
			`/buckets/${bucket}/${btoa(unescape(encodeURIComponent(key)))
				.replaceAll("/", "_")
				.replaceAll("+", "-")}/share`,
			options,
		);
	},
	listShares: (bucket: string, cursor?: string | null) => {
		return api.get<{ shares: Share[]; cursor: string | null }>(
			`/buckets/${bucket}/shares`,
			{ params: { cursor } },
		);
	},
	deleteShareLink: (bucket: string, shareId: string) => {
		return api.delete(`/buckets/${bucket}/share/${shareId}`);
	},
};
