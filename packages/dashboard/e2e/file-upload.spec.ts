import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";

test.describe("File upload", () => {
	let tmpFile: string;

	test.beforeAll(async () => {
		// Create a temporary file to upload
		tmpFile = path.join(os.tmpdir(), "e2e-upload-test.txt");
		fs.writeFileSync(tmpFile, "uploaded via E2E test");
	});

	test.afterAll(async ({ request }) => {
		await deleteObject(request, "e2e-upload-test.txt");
		if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
	});

	test("uploads a file via the Upload Files button", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator(".q-table")).toBeVisible({ timeout: 10_000 });

		// The hidden file input is inside DragAndDrop component
		// Playwright can set files on hidden inputs before they're clicked
		const fileInput = page.locator('input[type="file"]:not([webkitdirectory])');

		// Set the file on the input before triggering the click
		await fileInput.setInputFiles(tmpFile);

		// File should appear in the listing after upload completes
		await expect(page.locator("text=e2e-upload-test.txt")).toBeVisible({
			timeout: 15_000,
		});
	});
});

test.describe("File download", () => {
	test.beforeAll(async ({ request }) => {
		await uploadFile(request, "e2e-download-me.txt", "download this content");
	});

	test.afterAll(async ({ request }) => {
		await deleteObject(request, "e2e-download-me.txt");
	});

	test("initiates file download via context menu", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-download-me.txt")).toBeVisible({
			timeout: 10_000,
		});

		// Listen for download event
		const downloadPromise = page.waitForEvent("download");

		await page.locator("text=e2e-download-me.txt").click({ button: "right" });
		await page.locator(".q-menu").getByText("Download").click();

		// Verify download was triggered
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toBe("e2e-download-me.txt");
	});

	test("downloads the original bytes when the base64 key contains a slash", async ({
		page,
		request,
	}) => {
		const folder = "testfolder";
		const filename = "사과.png";
		const key = `${folder}/${filename}`;
		// A 1×1 PNG with an object key whose Base64 representation contains "/".
		const contents = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAt8AAAAASUVORK5CYII=",
			"base64",
		);
		await uploadFile(request, key, contents, "image/png");

		try {
			await page.goto(`/${BUCKET}/files`);
			await page
				.getByRole("cell", { name: `${folder}/`, exact: true })
				.dblclick();
			const file = page.getByRole("cell", { name: filename, exact: true });
			await expect(file).toBeVisible();

			await file.click({ button: "right" });
			const downloadPromise = page.waitForEvent("download");
			await page.locator(".q-menu").getByText("Download").click();
			const download = await downloadPromise;

			expect(download.suggestedFilename()).toBe(filename);
			expect(await fs.promises.readFile(await download.path())).toEqual(
				contents,
			);
		} finally {
			await deleteObject(request, key);
		}
	});
});
