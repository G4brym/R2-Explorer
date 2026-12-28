import { type Page, expect, test } from "@playwright/test";
import { BUCKET, createFolder, deleteObject, uploadFile } from "./helpers";
const file = "workspace-example.txt";
const dest = "workspace-target/";
const root = `/${BUCKET}/files`;
const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const row = (page: Page, key: string) =>
	page.locator("tbody tr").filter({ hasText: key });
test.beforeEach(async ({ request }) => {
	await uploadFile(request, file, "Explorer workspace");
	await createFolder(request, dest);
});
test.afterEach(async ({ request }) => {
	for (const key of [file, dest + file, dest]) await deleteObject(request, key);
});
test("login lands directly on files and signs out", async ({ page }) => {
	await page.setExtraHTTPHeaders({ "x-test-login": "on" });
	await page.goto("/");
	await page.getByLabel("Username").fill("member");
	await page.getByLabel("Password").fill("test-only");
	await button(page, "Sign in").click();
	await expect(row(page, file)).toBeVisible();
	await page.reload();
	await expect(row(page, file)).toBeVisible();
	await button(page, "Sign out").click();
	await expect(page.getByLabel("Username")).toBeVisible();
});
test("favorites and recent survive reload; preview preserves the current view", async ({
	page,
}) => {
	await page.goto(root);
	await button(page, `Favorite ${file}`).click();
	await button(page, "Favorites").click();
	await page.reload();
	await expect(row(page, file)).toBeVisible();
	await expect(row(page, dest)).toHaveCount(0);
	await row(page, file).press("Space");
	await expect(page.locator(".sheet")).toContainText("Explorer workspace");
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "Favorites" })).toBeVisible();
	await button(page, "Recent").click();
	await expect(row(page, file)).toBeVisible();
	await page.reload();
	await expect(row(page, file)).toBeVisible();
});
test("command palette keyboard navigation opens storage, search and file actions", async ({
	page,
}) => {
	await page.goto(root);
	await expect(row(page, file)).toBeVisible();
	await page.keyboard.press("Control+k");
	const search = page.getByLabel("Find a command");
	await search.fill("storage");
	await search.press("ArrowDown");
	await search.press("Enter");
	await expect(page.getByText("Largest files")).toBeVisible();
	await expect(
		page.locator(".storage-item").filter({ hasText: file }),
	).toBeVisible();
	await button(page, "Files").click();
	await page.keyboard.press("/");
	await expect(page.getByLabel("Search files", { exact: true })).toBeFocused();
	await row(page, file).click();
	await page.keyboard.press("F2");
	await expect(page.getByLabel("File name")).toHaveValue(file);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Control+k");
	await page.getByRole("option", { name: "New folder" }).click();
	await expect(page.getByText("New Folder Name")).toBeVisible();
});
test("resizes and hides columns persistently", async ({ page }) => {
	await page.goto(root);
	const divider = page.getByTitle("Resize Last Modified");
	const cell = page.getByRole("columnheader", { name: "Last Modified" });
	const box = await divider.boundingBox();
	expect(box).not.toBeNull();
	const before = await cell.evaluate((e) => e.clientWidth);
	await page.mouse.move(box!.x + 4, box!.y + 6);
	await page.mouse.down();
	await page.mouse.move(box!.x - 35, box!.y + 6);
	await page.mouse.up();
	await expect
		.poll(() => cell.evaluate((e) => e.clientWidth))
		.toBeGreaterThan(before);
	await button(page, "Manage columns").click();
	await page.getByLabel("Size", { exact: true }).uncheck();
	await button(page, "Done").click();
	await page.reload();
	await expect(cell).toBeVisible();
	expect(await cell.evaluate((e) => e.clientWidth)).toBeGreaterThan(before);
	await expect(page.getByRole("columnheader", { name: "Size" })).toHaveCount(0);
});
test("dragging a file into a folder moves its bytes, not a local upload", async ({
	page,
	request,
}) => {
	await page.goto(root);
	await row(page, file).dragTo(row(page, dest));
	await expect(row(page, file)).toHaveCount(0);
	await expect(page.getByTestId("upload-panel")).toHaveCount(0);
	const get = (key: string) =>
		request.get(`/api/buckets/${BUCKET}/${btoa(key)}`);
	expect((await get(file)).status()).toBe(404);
	expect(await (await get(dest + file)).text()).toBe("Explorer workspace");
});
test("selection keyboard shortcuts require confirmation before deleting", async ({
	page,
}) => {
	await page.goto(root);
	await expect(row(page, file)).toBeVisible();
	await page.keyboard.press("Control+a");
	await expect(page.getByRole("toolbar")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("toolbar")).toHaveCount(0);
	await page.getByLabel(`Select ${file}`).check();
	await page.keyboard.press("Delete");
	await expect(
		page.getByText("Includes nested and hidden files."),
	).toBeVisible();
	await button(page, "Cancel").click();
	await expect(row(page, file)).toBeVisible();
});
test("shows skeleton until list resolves; handles an invalid PDF", async ({
	page,
	request,
}) => {
	let release!: () => void;
	const gate = new Promise<void>((r) => (release = r));
	const pdf = "broken.pdf";
	await uploadFile(request, pdf, "not a PDF");
	try {
		await page.route("**/api/buckets/MY_BUCKET?*", async (route) => {
			await gate;
			await route.continue();
		});
		await page.goto(root, { waitUntil: "domcontentloaded" });
		await expect(page.locator(".rows-shell .skeleton").first()).toBeVisible();
		release();
		await row(page, pdf).dblclick();
		await expect(page.getByRole("alert")).toContainText("Cannot preview");
	} finally {
		release();
		await deleteObject(request, pdf);
	}
});
for (const width of [320, 390, 768, 1024, 1440])
	test(`layout ${width}px handles selection and sharing without clipping`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 820 });
		await page.goto(root);
		const item = row(page, file);
		await expect(item).toBeVisible();
		const checkbox = item.getByRole("checkbox");
		const icon = item.locator(".file-icon");
		const a = await checkbox.boundingBox(),
			b = await icon.boundingBox();
		expect(a!.x + a!.width).toBeLessThan(b!.x);
		await checkbox.check();
		await expect(page.getByRole("toolbar")).toBeVisible();
		await button(page, `Actions for ${file}`).click();
		await page.getByText("Create Share Link").click();
		await expect(page.locator(".dialog")).toBeVisible();
		expect(
			await page.evaluate(() =>
				[
					...document.querySelectorAll(
						"body,.browser,.rows-shell,.dialog,.topbar,.bottom-nav",
					),
				].every((e) => e.scrollWidth <= e.clientWidth + 1),
			),
		).toBe(true);
		await page.keyboard.press("Escape");
		if (width < 800) {
			await button(page, "Menu").click();
			await page.locator(".sidebar").getByText("Storage").click();
			await expect(page.getByText("Largest files")).toBeVisible();
		}
	});

test("loads the real PDF worker and changes pages without page errors", async ({
	page,
	request,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.text().includes("fake worker")) errors.push(message.text());
	});
	await page.setContent(
		"<style>@page{size:A4;margin:0}body{margin:0}section{break-after:page;height:100vh;background:#113355}article{height:100vh;background:#bb1133}</style><section>First</section><article>Second</article>",
	);
	const pdf = await page.pdf({
		printBackground: true,
		preferCSSPageSize: true,
	});
	const name = "qa-two-pages.pdf";
	await uploadFile(request, name, pdf);
	try {
		await page.goto(root);
		await row(page, name).dblclick();
		const canvas = page.getByLabel("PDF preview");
		const red = () =>
			canvas.evaluate(
				(el: HTMLCanvasElement) =>
					el.getContext("2d")!.getImageData(80, 100, 1, 1).data[0],
			);
		await expect(canvas).toBeVisible();
		await expect.poll(red).toBe(17);
		await button(page, "Next page").click();
		await expect.poll(red).toBe(187);
		await button(page, "Previous page").click();
		await expect.poll(red).toBe(17);
		expect(errors).toEqual([]);
	} finally {
		await deleteObject(request, name);
	}
});
test("collapses an in-flight transfer without interrupting upload", async ({
	page,
	request,
}) => {
	let release!: () => void;
	const gate = new Promise<void>((r) => (release = r));
	const name = "qa-transfer.txt";
	try {
		await page.route("**/upload?*", async (route) => {
			await gate;
			await route.continue();
		});
		await page.goto(root);
		await page
			.locator("input[type=file]:not([webkitdirectory])")
			.setInputFiles({
				name,
				mimeType: "text/plain",
				buffer: Buffer.from("test"),
			});
		await page.getByText("Minimize", { exact: true }).click();
		await expect(page.getByTestId("upload-item")).toBeHidden();
		await page.getByText("Expand", { exact: true }).click();
		await expect(page.getByTestId("upload-item")).toBeVisible();
		release();
		await expect(row(page, name)).toBeVisible();
	} finally {
		release();
		await deleteObject(request, name);
	}
});
test.describe("Touch", () => {
	test.use({
		hasTouch: true,
		isMobile: true,
		viewport: { width: 375, height: 760 },
	});
	test("tap opens a preview and the mobile menu switches views", async ({
		page,
	}) => {
		await page.goto(root);
		await row(page, file).locator(".name-cell").tap();
		await expect(page.locator(".sheet")).toContainText("Explorer workspace");
		await page.locator(".sheet button[aria-label=Close]").tap();
		await button(page, "Menu").tap();
		await page.locator(".sidebar").getByText("Recent").tap();
		await expect(row(page, file)).toBeVisible();
		await button(page, "Menu").tap();
		await expect(page.locator(".sidebar")).toBeVisible();
	});
});
