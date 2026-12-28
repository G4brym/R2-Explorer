import { expect, test } from "@playwright/test";
import { BUCKET, cleanupPrefix, deleteObject, uploadFile } from "./helpers";

test.describe("Share links", () => {
	test.beforeAll(async ({ request }) => {
		await uploadFile(request, "e2e-share-file.txt", "shareable content");
	});

	test.afterAll(async ({ request }) => {
		await deleteObject(request, "e2e-share-file.txt");
		await cleanupPrefix(request, ".r2-explorer/sharable-links/");
	});

	test("opens create share link dialog from context menu", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-share-file.txt")).toBeVisible({
			timeout: 10_000,
		});

		await page.locator("text=e2e-share-file.txt").click({ button: "right" });
		await page.locator(".menu").getByText("Create Share Link").click();

		// Share link dialog should open
		await expect(page.locator("text=Share File")).toBeVisible({
			timeout: 5_000,
		});
		await expect(page.locator("text=Expires in")).toBeVisible();
	});

	test("creates a share link and shows the URL", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-share-file.txt")).toBeVisible({
			timeout: 10_000,
		});

		await page.locator("text=e2e-share-file.txt").click({ button: "right" });
		await page.locator(".menu").getByText("Create Share Link").click();
		await expect(page.locator("text=Share File")).toBeVisible({
			timeout: 5_000,
		});

		await page.getByRole("button", { name: "Create Link" }).click();

		await expect(
			page.locator(".dialog").locator("text=Share Link Created!"),
		).toBeVisible({ timeout: 5_000 });
	});

	test("creates a share link with expiration and password", async ({
		page,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-share-file.txt")).toBeVisible({
			timeout: 10_000,
		});

		await page.locator("text=e2e-share-file.txt").click({ button: "right" });
		await page.locator(".menu").getByText("Create Share Link").click();
		await expect(page.locator("text=Share File")).toBeVisible({
			timeout: 5_000,
		});

		// Set expiration to 24 hours
		const expirationInput = page
			.locator('.dialog input[type="number"]')
			.first();
		await expirationInput.fill("24");

		// Set password
		const passwordInput = page.locator('.dialog input[type="password"]');
		await passwordInput.fill("e2e-secret");

		// Set max downloads
		const maxDownloadsInput = page
			.locator('.dialog input[type="number"]')
			.last();
		await maxDownloadsInput.fill("5");

		await page.getByRole("button", { name: "Create Link" }).click();

		// Share link should be created with URL shown
		await expect(
			page.locator(".dialog").locator("text=Share Link Created!"),
		).toBeVisible({ timeout: 5_000 });
	});

	test("opens manage shares dialog", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator(".file-table")).toBeVisible({ timeout: 10_000 });

		await page.getByRole("button", { name: "Manage Shares" }).click();

		await expect(page.locator("text=Manage Share Links")).toBeVisible({
			timeout: 5_000,
		});
	});

	test("shows created share links in manage dialog", async ({ page }) => {
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-share-file.txt")).toBeVisible({
			timeout: 10_000,
		});

		// Create a share link first so there's something to show
		await page.locator("text=e2e-share-file.txt").click({ button: "right" });
		await page.locator(".menu").getByText("Create Share Link").click();
		await expect(page.locator("text=Share File")).toBeVisible({
			timeout: 5_000,
		});
		await page.getByRole("button", { name: "Create Link" }).click();
		await expect(
			page.locator(".dialog").locator("text=Share Link Created!"),
		).toBeVisible({ timeout: 5_000 });

		// Close the create dialog
		await page.getByRole("button", { name: "Close" }).click();
		await expect(page.locator(".dialog")).not.toBeVisible({
			timeout: 3_000,
		});

		// Open manage shares
		await page.getByRole("button", { name: "Manage Shares" }).click();
		await expect(page.locator("text=Manage Share Links")).toBeVisible({
			timeout: 5_000,
		});

		// The share link we just created should appear with file name
		await expect(
			page.locator(".dialog").locator("text=e2e-share-file.txt").first(),
		).toBeVisible({ timeout: 5_000 });

		// Should show Active status
		await expect(
			page.locator(".dialog").locator("text=Active").first(),
		).toBeVisible();
	});

	test("revokes a share link from manage dialog", async ({ page }) => {
		// First create a share link to revoke
		await page.goto(`/${BUCKET}/files`);
		await expect(page.locator("text=e2e-share-file.txt")).toBeVisible({
			timeout: 10_000,
		});

		await page.locator("text=e2e-share-file.txt").click({ button: "right" });
		await page.locator(".menu").getByText("Create Share Link").click();
		await expect(page.locator("text=Share File")).toBeVisible({
			timeout: 5_000,
		});
		await page.getByRole("button", { name: "Create Link" }).click();
		await expect(
			page.locator(".dialog").locator("text=Share Link Created!"),
		).toBeVisible({ timeout: 5_000 });

		// Close the create dialog
		await page.getByRole("button", { name: "Close" }).click();
		await expect(page.locator("text=Share File")).not.toBeVisible({
			timeout: 3_000,
		});

		// Open manage shares
		await page.getByRole("button", { name: "Manage Shares" }).click();
		await expect(page.locator("text=Manage Share Links")).toBeVisible({
			timeout: 5_000,
		});

		const revoke = page.getByRole("button", { name: "Revoke share" });
		await expect(revoke.first()).toBeVisible();
		const count = await revoke.count();
		await revoke.first().click();
		await page.getByRole("button", { name: "OK" }).click();
		await expect(revoke).toHaveCount(count - 1);
	});

	test("keeps the expiry when the field is cleared", async ({
		page,
		request,
	}) => {
		const shares = `/api/v2/buckets/${BUCKET}/shares`;
		await uploadFile(request, "expiry.txt", "x");
		const created = await (
			await request.post(shares, {
				data: { key: "expiry.txt", expiresIn: 3600 },
			})
		).json();
		await page.goto(`/${BUCKET}/files`);
		await page.getByRole("button", { name: "Manage Shares" }).click();
		await page.getByRole("button", { name: /edit/i }).first().click();
		const field = page.getByLabel(/Expires in/);
		await field.fill("5");
		await field.fill("");
		const sent = page.waitForResponse(
			(r) => r.request().method() === "POST" && r.url().endsWith("/share"),
		);
		await page.getByRole("button", { name: "Save changes" }).click();
		await sent;
		const list = (await (await request.get(shares)).json()).shares;
		const share = list.find((s: { id: string }) => s.id === created.id);
		expect(share.expiresAt).toBe(created.expiresAt);
		await request.delete(`${shares}/${created.id}`);
		await deleteObject(request, "expiry.txt");
	});
});
