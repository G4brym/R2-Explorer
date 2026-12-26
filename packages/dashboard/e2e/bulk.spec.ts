import { expect, test } from "@playwright/test";
import { BUCKET, uploadFile, deleteObject } from "./helpers";
test("range selection, copy, move and delete", async ({ page, request }) => {
	const files = ["bulk-a.txt", "bulk-b.txt", "bulk-c.txt"];
	for (const key of files) await uploadFile(request, key, key);
	try {
		await page.goto(`/${BUCKET}/files`);
		const table = page.locator(".q-table");
		const toolbar = page.getByRole("toolbar", { name: "Selected items" });
		for (const action of ["Copy", "Move", "Delete"]) {
			await table.getByText(files[0]).click({ modifiers: ["Control"] });
			await table.getByText(files[2]).click({ modifiers: ["Shift"] });
			await expect(toolbar).toContainText("3 selected");
			await toolbar.getByRole("button", { name: action, exact: true }).click();
			if (action !== "Delete")
				await page.locator(".q-dialog input").fill(action);
			await page.getByRole("button", { name: "OK" }).click();
			await expect(toolbar).toHaveCount(0);
			if (action === "Move") await table.getByText("Move/").dblclick();
		}
		await expect(table.getByText(files[0])).toHaveCount(0);
		for (const key of files)
			expect(
				await (
					await request.get(`/api/buckets/${BUCKET}/${btoa(`Copy/${key}`)}`)
				).text(),
			).toBe(key);
	} finally {
		for (const prefix of ["", "Copy/", "Move/"])
			for (const key of files) await deleteObject(request, prefix + key);
	}
});
