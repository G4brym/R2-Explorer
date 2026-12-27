import { expect, test } from "@playwright/test";
import { BUCKET, uploadFile, deleteObject } from "./helpers";
test("copies safe public links in three formats", async ({
	page,
	context,
	request,
}) => {
	const key = "café #1 & 2.txt";
	const href = "https://cdn.example.com/assets/caf%C3%A9%20%231%20%26%202.txt";
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await uploadFile(request, key, "text");
	try {
		await page.goto(`/${BUCKET}/files`);
		for (const [name, value] of [
			["Copy Public URL", href],
			["Copy as Markdown", `[café #1 \\& 2.txt](<${href}>)`],
			["Copy as HTML", `<a href="${href}">café #1 &amp; 2.txt</a>`],
		]) {
			await page
				.locator(".file-table")
				.getByText(key)
				.click({ button: "right" });
			await page.locator(".menu").getByText(name).click();
			await expect
				.poll(() => page.evaluate(() => navigator.clipboard.readText()))
				.toBe(value);
		}
	} finally {
		await deleteObject(request, key);
	}
});
