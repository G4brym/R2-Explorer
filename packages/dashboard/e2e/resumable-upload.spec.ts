import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Page, type Route, expect, test } from "@playwright/test";
import { BUCKET, deleteObject } from "./helpers";

const MB = 1024 * 1024;
const NAME = "e2e-resumable.bin";
const MODIFIED = new Date("2026-01-01T00:00:00Z");

/**
 * Multipart endpoints are mocked, to control exactly when each part finishes.
 * Part 2 stays pending until `state.holdPart2` is false.
 */
async function mockMultipart(page: Page) {
	const state = {
		holdPart2: true,
		failPart2: 0,
		created: 0,
		parts: [] as number[],
		completed: [] as any[],
		aborted: [] as any[],
	};
	await page.route("**/multipart/create?*", (route: Route) => {
		state.created += 1;
		return route.fulfill({ json: { key: NAME, uploadId: "e2e-upload" } });
	});
	await page.route("**/multipart/upload?*", async (route: Route) => {
		const partNumber = Number(
			new URL(route.request().url()).searchParams.get("partNumber"),
		);
		state.parts.push(partNumber);
		if (partNumber === 2 && state.failPart2 > 0) {
			state.failPart2 -= 1;
			return route.fulfill({ status: 503, body: "unavailable" });
		}
		// Never answered, the page aborts it on pause, cancel or refresh
		if (partNumber === 2 && state.holdPart2) return;
		return route.fulfill({ json: { partNumber, etag: `etag-${partNumber}` } });
	});
	await page.route("**/multipart/complete", (route: Route) => {
		state.completed.push(route.request().postDataJSON());
		return route.fulfill({ json: { success: true } });
	});
	await page.route("**/multipart/abort", (route: Route) => {
		state.aborted.push(route.request().postDataJSON());
		return route.fulfill({ json: { success: true } });
	});
	return state;
}

test.describe("Resumable uploads", () => {
	let dir: string;
	let file: string;

	test.beforeAll(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-resumable-"));
		file = path.join(dir, NAME);
		// Sparse file: two parts (8MB + 2MB) without using disk space
		fs.writeFileSync(file, "original");
		fs.truncateSync(file, 10 * MB);
		fs.utimesSync(file, MODIFIED, MODIFIED);
	});

	test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

	test("completes multipart against local R2", async ({ page, request }) => {
		try {
			await page.goto(`/${BUCKET}/files`);
			await page
				.locator(`input[type="file"]:not([webkitdirectory])`)
				.setInputFiles(file);
			await expect(page.locator(".file-table").getByText(NAME)).toBeVisible({
				timeout: 15000,
			});
			const response = await request.get(
				`/api/buckets/${BUCKET}/${btoa(NAME)}`,
			);
			expect((await response.body()).equals(fs.readFileSync(file))).toBe(true);
		} finally {
			await deleteObject(request, NAME);
		}
	});

	async function startUpload(page: Page) {
		const state = await mockMultipart(page);
		await page.goto(`/${BUCKET}/files`);
		await page
			.locator('input[type="file"]:not([webkitdirectory])')
			.setInputFiles(file);
		await expect.poll(() => state.parts, { timeout: 20_000 }).toEqual([1, 2]);
		return state;
	}

	async function reselect(page: Page, target: string) {
		const chooser = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "Select file to resume" }).click();
		await (await chooser).setFiles(target);
	}

	test("resumes after a refresh, only with the same file", async ({ page }) => {
		const state = await startUpload(page);
		await page.reload();

		const item = page.getByTestId("upload-item");
		await expect(item.getByTestId("upload-status")).toHaveText(
			"Select the same file to resume · 80%",
		);

		// Same name, size and date, but different contents
		const otherDir = path.join(dir, "other");
		fs.mkdirSync(otherDir);
		const other = path.join(otherDir, NAME);
		fs.writeFileSync(other, "modified");
		fs.truncateSync(other, 10 * MB);
		fs.utimesSync(other, MODIFIED, MODIFIED);
		await reselect(page, other);
		await expect(item.getByRole("alert")).toContainText("is not the same file");
		expect(state.parts).toEqual([1, 2]);

		state.holdPart2 = false;
		await reselect(page, file);
		await expect(page.getByText("File uploaded!")).toBeVisible();
		await expect(item).toHaveCount(0);

		expect(state.created).toBe(1);
		expect(state.parts).toEqual([1, 2, 2]);
		expect(state.completed[0].parts).toEqual([
			{ partNumber: 1, etag: "etag-1" },
			{ partNumber: 2, etag: "etag-2" },
		]);

		await page.reload();
		await expect(page.locator(".file-table")).toBeVisible();
		await expect(item).toHaveCount(0);
	});

	test("pauses, resumes and retries failed parts", async ({ page }) => {
		const state = await startUpload(page);

		await page.getByRole("button", { name: "Pause upload" }).click();
		await expect(page.getByTestId("upload-status")).toHaveText("Paused · 80%");

		state.holdPart2 = false;
		state.failPart2 = 1;
		await page.getByRole("button", { name: "Resume upload" }).click();
		await expect(page.getByText("File uploaded!")).toBeVisible({
			timeout: 15_000,
		});
		expect(state.parts).toEqual([1, 2, 2, 2]);
	});

	test("cancels and cleans up the upload", async ({ page }) => {
		const state = await startUpload(page);

		await page.getByRole("button", { name: "Cancel upload" }).click();
		await expect(page.getByTestId("upload-item")).toHaveCount(0);
		expect(state.aborted).toEqual([
			{ key: btoa(NAME), uploadId: "e2e-upload" },
		]);
		expect(state.completed).toEqual([]);

		await page.reload();
		await expect(page.locator(".file-table")).toBeVisible();
		await expect(page.getByTestId("upload-item")).toHaveCount(0);
	});
});
