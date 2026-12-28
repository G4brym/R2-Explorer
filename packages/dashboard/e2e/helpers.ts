import type { APIRequestContext } from "@playwright/test";

const BASE = "http://localhost:8787";
const BUCKET = "MY_BUCKET";

/** Base64-encode a key the same way the dashboard does. */
function encodeKey(key: string): string {
	return btoa(unescape(encodeURIComponent(key)));
}

/**
 * Upload a file to the test bucket via the worker API.
 * The upload endpoint expects raw binary body (application/octet-stream).
 */
export async function uploadFile(
	request: APIRequestContext,
	key: string,
	content: string | Buffer,
	contentType = "text/plain",
) {
	const encoded = encodeKey(key);
	const body =
		typeof content === "string" ? Buffer.from(content, "utf-8") : content;

	const resp = await request.post(
		`${BASE}/api/buckets/${BUCKET}/upload?key=${encoded}`,
		{
			data: body,
			headers: {
				"Content-Type": "application/octet-stream",
			},
		},
	);
	if (!resp.ok()) {
		throw new Error(
			`Upload failed for ${key}: ${resp.status()} ${await resp.text()}`,
		);
	}
}

/**
 * Create a folder in the test bucket.
 */
export async function createFolder(
	request: APIRequestContext,
	folderKey: string,
) {
	const encoded = encodeKey(
		folderKey.endsWith("/") ? folderKey : `${folderKey}/`,
	);
	const resp = await request.post(`${BASE}/api/buckets/${BUCKET}/folder`, {
		data: { key: encoded },
	});
	if (!resp.ok()) {
		throw new Error(
			`Create folder failed for ${folderKey}: ${resp.status()} ${await resp.text()}`,
		);
	}
}

/**
 * Delete an object from the test bucket.
 */
export async function deleteObject(request: APIRequestContext, key: string) {
	const encoded = encodeKey(key);
	await request.post(`${BASE}/api/buckets/${BUCKET}/delete`, {
		data: { key: encoded },
	});
}

/**
 * Clean up all objects with a given prefix.
 */
export async function cleanupPrefix(
	request: APIRequestContext,
	prefix: string,
) {
	const resp = await request.get(
		`${BASE}/api/buckets/${BUCKET}?prefix=${encodeKey(prefix)}&delimiter=/`,
	);
	if (resp.ok()) {
		const data = await resp.json();
		for (const obj of data.objects ?? []) {
			await deleteObject(request, obj.key);
		}
	}
}

export { BUCKET };
