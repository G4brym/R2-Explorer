import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";

test("edits JSON without changing what wasn't edited", async ({
	page,
	request,
}) => {
	const content = '{\n  "id": 12345678901234567890,\n  "price": 1.0\n}\n';
	await uploadFile(request, "exact.json", content);
	try {
		await page.goto(`/${BUCKET}/files`);
		await page.getByText("exact.json").dblclick();
		await expect(page.locator(".dialog pre")).toContainText(
			"12345678901234567890",
		);
		await page.getByRole("button", { name: "Edit" }).click();
		const editor = page.locator(".dialog textarea");
		await expect(editor).toHaveValue(content);
		await editor.fill(content.replace("1.0", "2.0"));
		await page.getByRole("button", { name: "Save" }).click();
		await expect(page.getByText("File updated!")).toBeVisible();
		const saved = await request.get(
			`/api/buckets/${BUCKET}/${btoa("exact.json")}`,
		);
		expect(await saved.text()).toBe(content.replace("1.0", "2.0"));
	} finally {
		await deleteObject(request, "exact.json");
	}
});

test("shows a text file that looks like JSON as it is", async ({
	page,
	request,
}) => {
	await uploadFile(request, "number.txt", "1.50");
	try {
		await page.goto(`/${BUCKET}/files`);
		await page.getByText("number.txt").dblclick();
		await expect(page.locator(".dialog").getByText("1.50")).toBeVisible();
	} finally {
		await deleteObject(request, "number.txt");
	}
});
