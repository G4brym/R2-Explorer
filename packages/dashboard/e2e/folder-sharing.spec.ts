import { expect, test } from "@playwright/test";
import { BUCKET, cleanupPrefix, deleteObject, uploadFile } from "./helpers";
test("shares a virtual folder, edits its limit and counts downloads", async ({
	page,
	request,
}) => {
	const key = "ab?/nested/a&b.txt";
	await uploadFile(request, key, "shared");
	try {
		await page.goto(`/${BUCKET}/files`);
		await page
			.locator(".file-table")
			.getByText("ab?/")
			.click({ button: "right" });
		await page.getByText("Create Share Link").click();
		await page.getByRole("button", { name: "Create Link" }).click();
		await expect(
			page.getByText("Share Link Created!", { exact: true }),
		).toBeVisible();
		const url = await page.locator(".dialog input[readonly]").inputValue();
		await page.getByRole("button", { name: "Close" }).click();
		await page.getByRole("button", { name: "Manage Shares" }).click();
		await page.getByRole("button", { name: "Edit share" }).first().click();
		await page.locator(".dialog input[type=number]").last().fill("1");
		await page.getByRole("button", { name: "Save changes" }).click();
		await expect(page.getByText("/ 1", { exact: true })).toBeVisible();
		await page.goto(url);
		const link = page.getByRole("link", { name: "nested/a&b.txt" });
		await expect(link).toBeVisible();
		const download = page.waitForEvent("download");
		await link.click();
		expect((await download).suggestedFilename()).toBe("a&b.txt");
		expect((await request.get(url)).status()).toBe(403);
	} finally {
		await deleteObject(request, key);
		// Links are in the database, they would be there in the next run
		const shares = `/api/v2/buckets/${BUCKET}/shares`;
		const list = (await (await request.get(shares)).json()).shares;
		for (const share of list.filter((s: { key: string }) => s.key === "ab?/"))
			await request.delete(`${shares}/${share.id}`);
		await cleanupPrefix(request, ".r2-explorer/sharable-links/");
	}
});
