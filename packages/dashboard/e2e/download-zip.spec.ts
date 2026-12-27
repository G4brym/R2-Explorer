import { readFile } from "node:fs/promises";
import { type Page, expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { BUCKET, createFolder, deleteObject, uploadFile } from "./helpers";

const FOLDER = "e2e-zip-folder";
const FILES: Record<string, string> = {
	[`${FOLDER}/root.txt`]: "root file",
	[`${FOLDER}/nested/deep/olá.txt`]: "conteúdo aninhado",
	// Its base64 key contains a "/"
	[`${FOLDER}/João.pdf`]: "not the dashboard",
	[`${FOLDER}/nested/large.txt`]: "0123456789".repeat(50_000),
};

function expectArchive(bytes: Uint8Array) {
	const files = unzipSync(bytes);
	expect(Object.keys(files).sort()).toEqual(
		[...Object.keys(FILES), `${FOLDER}/empty/`].sort(),
	);
	for (const [path, content] of Object.entries(FILES)) {
		expect(strFromU8(files[path]) === content, `content of ${path}`).toBe(true);
	}
}

async function clickDownloadZip(page: Page) {
	await page.goto(`/${BUCKET}/files`);
	const row = page.getByText(`${FOLDER}/`);
	await expect(row).toBeVisible({ timeout: 10_000 });
	await row.click({ button: "right" });
	await page
		.locator(".menu")
		.getByText("Download ZIP", { exact: true })
		.click();
}

/** Browsers without the File System Access API (Firefox, Safari). */
async function disablePicker(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
	});
}

test.describe("Download ZIP", () => {
	test.beforeAll(async ({ request }) => {
		for (const [key, content] of Object.entries(FILES)) {
			await uploadFile(request, key, content);
		}
		await createFolder(request, `${FOLDER}/empty`);
	});

	test.afterAll(async ({ request }) => {
		for (const key of [...Object.keys(FILES), `${FOLDER}/empty/`]) {
			await deleteObject(request, key);
		}
	});

	test("downloads a folder recursively with the Blob fallback", async ({
		page,
	}) => {
		await disablePicker(page);
		const downloadPromise = page.waitForEvent("download");
		await clickDownloadZip(page);
		const download = await downloadPromise;

		expect(download.suggestedFilename()).toBe(`${FOLDER}.zip`);
		expectArchive(await readFile(await download.path()));
		await expect(page.getByText(`${FOLDER}.zip downloaded`)).toBeVisible();
	});

	test("streams a folder to disk with the File System Access API", async ({
		page,
	}) => {
		// The native picker can't be automated: return a real file handle from the
		// origin private file system instead.
		await page.addInitScript(() => {
			Object.defineProperty(window, "showSaveFilePicker", {
				value: async (options: { suggestedName: string }) => {
					const root = await navigator.storage.getDirectory();
					return root.getFileHandle(options.suggestedName, { create: true });
				},
			});
		});
		await clickDownloadZip(page);
		await expect(page.getByText(`${FOLDER}.zip downloaded`)).toBeVisible({
			timeout: 10_000,
		});

		const base64 = await page.evaluate(async (name) => {
			const root = await navigator.storage.getDirectory();
			const file = await (await root.getFileHandle(name)).getFile();
			const bytes = new Uint8Array(await file.arrayBuffer());
			let binary = "";
			for (const byte of bytes) binary += String.fromCharCode(byte);
			return btoa(binary);
		}, `${FOLDER}.zip`);
		expectArchive(Buffer.from(base64, "base64"));
	});

	test("does nothing when the save picker is dismissed", async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, "showSaveFilePicker", {
				value: async () => {
					(window as any).pickerCalled = true;
					throw new DOMException("dismissed", "AbortError");
				},
			});
		});
		await clickDownloadZip(page);
		await page.waitForFunction(() => (window as any).pickerCalled);
		await expect(page.locator(".notice")).toHaveCount(0);
	});

	test("reports an error instead of saving a partial archive", async ({
		page,
	}) => {
		await disablePicker(page);
		const failing = encodeURIComponent(btoa(`${FOLDER}/root.txt`));
		await page.route(
			(url) => url.pathname.endsWith(`/${failing}`),
			(route) => route.fulfill({ status: 404, body: "{}" }),
		);
		let downloads = 0;
		page.on("download", () => downloads++);

		await clickDownloadZip(page);
		await expect(page.getByText(/ZIP download failed: .*404/)).toBeVisible({
			timeout: 10_000,
		});
		expect(downloads).toBe(0);
	});
});
