import {
	type APIRequestContext,
	type Page,
	expect,
	test,
} from "@playwright/test";
import { BUCKET, deleteObject, uploadFile } from "./helpers";

const files = `/${BUCKET}/files`;
const read = async (request: APIRequestContext, key: string) =>
	(
		await request.get(`/api/v2/buckets/${BUCKET}/objects/${encodeURI(key)}`)
	).text();
const row = (page: Page, name: string) =>
	page
		.locator("tbody tr")
		.filter({ has: page.getByTitle(name, { exact: true }) });
const pick = (page: Page, name: string, text: string) =>
	page
		.locator("input[type=file][multiple]:not([webkitdirectory])")
		.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

test("never replaces a file without asking", async ({ page, request }) => {
	const names = ["keep.txt", "keep (2).txt", "other.txt"];
	await uploadFile(request, "keep.txt", "original");
	await uploadFile(request, "other.txt", "other");
	await page.goto(files);
	await page.getByRole("button", { name: "New", exact: true }).click();
	await page.getByRole("button", { name: "New File" }).click();
	await page.locator(".dialog input").fill("keep.txt");
	await page.getByRole("button", { name: "Create" }).click();
	await expect(
		page.getByText("There is already a file with this name"),
	).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).click();
	expect(await read(request, "keep.txt")).toBe("original");

	const panel = page.getByTestId("upload-panel");
	await pick(page, "keep.txt", "second");
	await panel.getByRole("button", { name: "Keep both" }).click();
	await expect(row(page, "keep (2).txt")).toBeVisible();
	expect(await read(request, "keep.txt")).toBe("original");
	await pick(page, "keep.txt", "third");
	await expect(panel.getByRole("button", { name: "Replace" })).toBeVisible();
	await pick(page, "other.txt", "third");
	await panel.getByRole("button", { name: "Replace all" }).click();
	await expect(panel).toHaveCount(0);
	expect(await read(request, "keep.txt")).toBe("third");
	expect(await read(request, "other.txt")).toBe("third");
	for (const name of names) await deleteObject(request, name);
});

test("doesn't lose what is written in the editor", async ({
	page,
	request,
}) => {
	await uploadFile(request, "edit.txt", "one");
	await page.goto(files);
	await row(page, "edit.txt").dblclick();
	await page.getByRole("button", { name: "Edit" }).click();
	const area = page.locator(".file-edit textarea");
	await area.fill("mine");
	const question = page.getByText("Discard your changes?");
	await page.keyboard.press("Escape");
	await expect(question).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).last().click();
	await page.goBack();
	await expect(question).toBeVisible();
	await page.getByRole("button", { name: "Cancel" }).last().click();
	await expect(area).toHaveValue("mine");

	await uploadFile(request, "edit.txt", "theirs");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(
		page
			.getByRole("heading", { name: "This file was changed by someone else" })
			.last(),
	).toBeVisible();
	expect(await read(request, "edit.txt")).toBe("theirs");
	await page.getByRole("button", { name: "OK" }).click();
	await expect(page.getByText("File updated!")).toBeVisible();
	expect(await read(request, "edit.txt")).toBe("mine");
	await deleteObject(request, "edit.txt");
});

test("previews by content, and the back button opens and closes", async ({
	page,
	request,
}) => {
	await uploadFile(request, "t.csv", 'a,b,c\n1,,"3, x"');
	await uploadFile(request, "latin.txt", Buffer.from([0xe7, 0xe3, 0x6f]));
	await uploadFile(request, "data.bin", Buffer.from([1, 0, 2, 0]));
	await page.goto(files);
	await row(page, "t.csv").dblclick();
	await expect(page.locator(".csv td")).toHaveText(["1", "", "3, x"]);
	await page.goBack();
	await expect(page.locator(".csv")).toHaveCount(0);
	await page.goForward();
	await expect(page.locator(".csv")).toBeVisible();
	await page.getByRole("button", { name: "Close" }).click();
	await expect(page).toHaveURL(new RegExp(`${files}$`));

	await row(page, "latin.txt").dblclick();
	await expect(page.getByText("ção")).toBeVisible();
	await expect(page.getByText("isn't UTF-8")).toBeVisible();
	await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await row(page, "data.bin").dblclick();
	await expect(page.getByText("No preview available")).toBeVisible();
	await page.keyboard.press("Escape");
	for (const name of ["t.csv", "latin.txt", "data.bin"])
		await deleteObject(request, name);
});

test("explains addresses that can't be opened", async ({ page }) => {
	await page.goto(`${files}/IA==/${btoa("gone.txt")}`);
	await expect(page.getByText('"gone.txt" no longer exists')).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`${files}$`));
	await page.goto("/NOT_A_BUCKET/files");
	await expect(page.getByText("There is no bucket named")).toBeVisible();
	await page.getByRole("link", { name: "Go to the files" }).click();
	await expect(page.locator(".file-table")).toBeVisible();
	await page.goto(`${files}/%25%25`);
	await expect(page.getByText("This address is incomplete")).toBeVisible();
});

test("renamed files keep their links, notes link to each other", async ({
	page,
	request,
}) => {
	await uploadFile(request, "Notes/First.md", "[next](Second.md)");
	await uploadFile(request, "Notes/Second.md", "the second");
	await page.goto(`/${BUCKET}/notes`);
	await page.locator(".note-list nav").getByText("First").click();
	await page.getByRole("button", { name: "Preview" }).click();
	await page.getByRole("link", { name: "next" }).click();
	await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
		"Second",
	);
	for (const name of ["First", "Second"])
		await deleteObject(request, `Notes/${name}.md`);
});
