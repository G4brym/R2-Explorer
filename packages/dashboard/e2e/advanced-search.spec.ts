import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";
test("search nested files by fragment, extension, size and date", async ({
	page,
	request,
}) => {
	const keys = [
		"sub/abFragment.txt",
		"sub/abFragment.csv",
		"sub/smallfragment.txt",
	];
	for (const key of keys)
		await uploadFile(request, key, key.includes("small") ? "a" : "abcdef");
	try {
		await page.goto(`/${BUCKET}/files`);
		await page.getByLabel("Search filters").click();
		await page.getByPlaceholder("Search anywhere...").fill("frag");
		await page.getByLabel("Extension").fill("txt");
		await page.getByLabel("Min bytes").fill("4");
		await page.getByLabel("From", { exact: true }).fill("2020-01-01");
		await page.getByText("Apply filters").click();
		await expect(page.getByText(keys[0])).toBeVisible();
		await expect(page.locator(".file-table tbody tr")).toHaveCount(1);
	} finally {
		for (const key of keys) await deleteObject(request, key);
	}
});
