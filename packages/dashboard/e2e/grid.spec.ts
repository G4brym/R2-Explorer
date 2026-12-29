import { expect, test } from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";
test("grid loads a thumbnail and supports keyboard navigation", async ({
	page,
	request,
}) => {
	const key = "grid-test.png";
	await uploadFile(
		request,
		key,
		Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
			"base64",
		),
	);
	await uploadFile(request, "grid-text.txt", "keyboard preview");
	try {
		await page.goto(`/${BUCKET}/files`);
		await page.getByRole("button", { name: "Grid view" }).click();
		await page.reload();
		const tile = page.locator(".file-tile").filter({ hasText: key });
		await expect(tile.locator("img")).toHaveJSProperty("naturalWidth", 1);
		const tiles = await page.locator(".file-tile").allTextContents();
		await tile.press(
			tiles.findIndex((t) => t.includes(key)) <
				tiles.findIndex((t) => t.includes("grid-text.txt"))
				? "ArrowRight"
				: "ArrowLeft",
		);
		await expect(page.locator(".file-tile:focus")).toContainText(
			"grid-text.txt",
		);
		await page.keyboard.press("Enter");
		await expect(page.getByText("keyboard preview")).toBeVisible();
	} finally {
		await deleteObject(request, key);
		await deleteObject(request, "grid-text.txt");
	}
});
