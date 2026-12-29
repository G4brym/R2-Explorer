import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import { migrate } from "../../src/foundation/database";
import { indexBucket } from "../../src/modules/buckets/search";
import { createTestApp, createTestRequest } from "./setup";
it("refreshes the D1 index and removes stale entries", async () => {
	const bucket = env.MY_TEST_BUCKET_1;
	const db = env.DB;
	await migrate(db);
	const app = createTestApp({ searchIndex: true });
	const key = "nested/Café.jpg";
	await bucket.put(key, "test");
	const list = async () => {
		await indexBucket(db, bucket, "MY_TEST_BUCKET_1");
		const response = await app.fetch(
			createTestRequest(
				"/api/buckets/MY_TEST_BUCKET_1/search/files?recursive=true&q=FÉ&extension=jpg",
			),
			env,
			createExecutionContext(),
		);
		expect(response.status).toBe(200);
		return (await response.json<{ objects: { key: string }[] }>()).objects.map(
			(o) => o.key,
		);
	};
	expect(await list()).toEqual([key]);
	await bucket.delete(key);
	expect(await list()).toEqual([]);
});
