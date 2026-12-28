import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";
test("protects conflicting names and restores deleted files", async ({
	page,
	request,
}) => {
	const key = "recover.txt",
		other = "target.txt";
	await uploadFile(request, key, "original");
	await uploadFile(request, other, "destination");
	try {
		await page.setExtraHTTPHeaders({ "x-test-bin": "on" });
		await page.goto(`/${BUCKET}/files`);
		const row = page.locator(".file-table").getByText(key);
		await row.click({ button: "right" });
		await page.getByText("Rename").click();
		await page.locator(".dialog input").fill(other);
		await page.getByRole("button", { name: "Rename" }).click();
		await expect(page.getByText("Name conflict")).toBeVisible({
			timeout: 3000,
		});
		await page.getByRole("button", { name: "OK" }).click();
		await row.click({ button: "right" });
		await page.getByText("Delete", { exact: true }).click();
		await page.getByRole("button", { name: "Delete" }).click();
		await expect(row).toHaveCount(0);
		await page.getByRole("button", { name: "Recycle bin" }).click();
		await page
			.locator(".list-item")
			.filter({ hasText: key })
			.getByRole("button", { name: "Restore" })
			.first()
			.click();
		await expect(row).toBeVisible();
		for (const [name, value] of [
			[key, "original"],
			[other, "destination"],
		])
			expect(
				await (
					await request.get(`/api/buckets/${BUCKET}/${btoa(name)}`)
				).text(),
			).toBe(value);
	} finally {
		await deleteObject(request, key);
		await deleteObject(request, other);
	}
});
