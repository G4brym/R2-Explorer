import { expect, test } from "@playwright/test";
import { BUCKET } from "./helpers";

test("creates a token, uses it and revokes it", async ({ page, request }) => {
	await page.setExtraHTTPHeaders({ "x-test-login": "on" });
	await page.goto("/");
	await page.getByLabel("Username").fill("member");
	await page.getByLabel("Password").fill("test-only");
	await page.getByRole("button", { name: "Sign in" }).click();
	await page.getByRole("button", { name: "Access tokens" }).click();
	const name = `Backup ${Date.now()}`;
	await page.getByLabel("Name", { exact: true }).fill(name);
	await page.getByRole("combobox", { name: "Access" }).selectOption("editor");
	await page.getByRole("combobox", { name: "Bucket" }).selectOption(BUCKET);
	await page.getByLabel("Folder (optional)").fill("token-test/");
	await page.getByRole("button", { name: "Create token" }).click();
	const token = await page.getByLabel("New token").inputValue();
	const row = page.locator(".token-list .list-item").filter({ hasText: name });
	await expect(row).toContainText("Read and write");
	await expect(row).toContainText("token-test/");

	const headers = {
		"x-test-login": "on",
		Authorization: `Bearer ${token}`,
	};
	const url = `/api/v2/buckets/${BUCKET}/objects`;
	const file = `${url}/token-test/a%20b.txt`;
	const put = await request.put(file, { headers, data: Buffer.from("hi") });
	expect(put.status()).toBe(201);
	expect(await (await request.get(file, { headers })).text()).toBe("hi");
	expect((await request.get(url, { headers })).status()).toBe(200);
	expect(
		(
			await request.put(`${url}/other.txt`, {
				headers,
				data: Buffer.from("x"),
			})
		).status(),
	).toBe(403);
	expect((await request.delete(file, { headers })).status()).toBe(204);

	await row.getByRole("button", { name: `Revoke ${name}` }).click();
	await page.getByRole("button", { name: "OK" }).click();
	await expect(row).toHaveCount(0);
	expect((await request.get(url, { headers })).status()).toBe(401);
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Access tokens" }).click();
	await expect(page.getByLabel("New token")).toHaveCount(0);
});
