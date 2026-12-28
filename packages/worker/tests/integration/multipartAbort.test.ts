import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createTestApp, createTestRequest } from "./setup";

const BUCKET_NAME = "MY_TEST_BUCKET_1";
// Same encoding as the dashboard, with characters outside of latin1
const KEY = "pasta/ficheiro ção ✓.bin";
const ENCODED_KEY = btoa(unescape(encodeURIComponent(KEY)));

function abort(
	body: object,
	bucket = BUCKET_NAME,
	app = createTestApp(),
): Promise<Response> | Response {
	return app.fetch(
		createTestRequest(`/api/buckets/${bucket}/multipart/abort`, "POST", body, {
			"Content-Type": "application/json",
		}),
		env,
		createExecutionContext(),
	);
}

describe("AbortUpload (POST /api/buckets/:bucket/multipart/abort)", () => {
	it("aborts an upload, making its parts unusable", async () => {
		const upload = await env.MY_TEST_BUCKET_1.createMultipartUpload(KEY);
		const part = await upload.uploadPart(1, "content");

		const response = await abort({
			key: ENCODED_KEY,
			uploadId: upload.uploadId,
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ success: true });
		await expect(upload.complete([part])).rejects.toThrow();
		expect(await env.MY_TEST_BUCKET_1.head(KEY)).toBeNull();
	});

	it("returns 400 when uploadId is missing", async () => {
		const response = await abort({ key: ENCODED_KEY });
		expect(response.status).toBe(400);
	});

	it("returns 500 for a non-existent bucket", async () => {
		const response = await abort(
			{ key: ENCODED_KEY, uploadId: "any" },
			"NON_EXISTENT_BUCKET",
		);
		expect(response.status).toBe(500);
		expect(await response.text()).toContain("Bucket binding not found");
	});

	it("is blocked in readonly mode", async () => {
		const upload = await env.MY_TEST_BUCKET_1.createMultipartUpload(KEY);
		const response = await abort(
			{ key: ENCODED_KEY, uploadId: upload.uploadId },
			BUCKET_NAME,
			createTestApp({ readonly: true }),
		);
		expect(response.status).toBe(401);
		await upload.abort();
	});
});
