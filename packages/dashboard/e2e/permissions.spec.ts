import { test, expect } from "@playwright/test";
import { uploadFile, deleteObject } from "./helpers";
test("public reader signs in and can write only inside the granted folder", async ({
	page,
	request,
}) => {
	await uploadFile(request, "shared/hello.txt", "visible");
	await uploadFile(request, "secret.txt", "private");
	try {
		await page.setExtraHTTPHeaders({ "x-test-roles": "on" });
		await page.goto("/");
		await expect(page.getByText("shared/")).toBeVisible();
		await expect(page.getByText("secret.txt")).toHaveCount(0);
		await expect(page.getByText("Manage Shares")).toHaveCount(0);
		await page.getByRole("link", { name: "Sign in" }).click();
		await page.getByLabel("Username").fill("writer");
		await page.getByLabel("Password").fill("test-only");
		await page.getByRole("button", { name: "Sign in" }).click();
		await expect(page.getByText("Read only")).toBeVisible();
		await page.getByText("shared/").dblclick();
		await expect(page.getByRole("button", { name: "New" })).toBeVisible();
		await page.getByText("hello.txt").click({ button: "right" });
		await expect(page.getByText("Rename")).toBeVisible();
		await expect(page.getByText("Create Share Link")).toHaveCount(0);
	} finally {
		await deleteObject(request, "shared/hello.txt");
		await deleteObject(request, "secret.txt");
	}
});
