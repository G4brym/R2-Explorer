import { test, expect } from "@playwright/test";
test("mobile theme persists and follows system preference", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 720 });
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("/");
	const body = page.locator("body");
	await expect(body).toHaveClass(/body--dark/);
	for (const name of ["Light", "Dark", "System"]) {
		await page.getByRole("button", { name: "Appearance" }).click();
		await page.locator(".q-menu").getByText(name).click();
		await page.reload();
		await expect(body).toHaveClass(
			name === "Light" ? /body--light/ : /body--dark/,
		);
	}
	await page.emulateMedia({ colorScheme: "light" });
	await expect(body).toHaveClass(/body--light/);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(375);
});
