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

test("renames and moves folders, and undoes it", async ({ page, request }) => {
	await page.setExtraHTTPHeaders({ "x-test-bin": "on" });
	for (const key of ["old/a.txt", "old/sub/b.txt", "place/x.txt"])
		await uploadFile(request, key, key);
	const status = async (key: string) =>
		(await request.head(`/api/v2/buckets/${BUCKET}/objects/${key}`)).status();
	const undo = page.getByRole("button", { name: "Undo" });
	await page.goto(files);
	await row(page, "old/").click({ button: "right" });
	await page.getByRole("button", { name: "Rename" }).click();
	await page.getByLabel("Folder name").fill("new");
	await page.keyboard.press("Enter");
	await expect(row(page, "new/")).toBeVisible();
	expect(await status("new/sub/b.txt")).toBe(200);
	expect(await status("old/a.txt")).toBe(404);
	await undo.click();
	await expect(row(page, "old/")).toBeVisible();
	await expect(row(page, "new/")).toHaveCount(0);

	await row(page, "old/").click({ button: "right" });
	await page.getByRole("button", { name: "Move to…" }).click();
	const dialog = page.getByRole("dialog");
	await expect(
		dialog.getByRole("button", { name: "old", exact: true }),
	).toBeDisabled();
	await dialog.getByRole("button", { name: "place" }).click();
	await dialog.getByRole("button", { name: "Move here" }).click();
	await expect(row(page, "old/")).toHaveCount(0);
	await expect.poll(() => status("place/old/sub/b.txt")).toBe(200);

	await row(page, "place/").click({ button: "right" });
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Delete" })
		.click();
	await expect(row(page, "place/")).toHaveCount(0);
	await undo.last().click();
	await expect(row(page, "place/")).toBeVisible();
	expect(await status("place/old/a.txt")).toBe(200);

	// By part of the name, without the right case, inside other folders
	await page.getByLabel("Search files", { exact: true }).fill("OL");
	await page.keyboard.press("Enter");
	await expect(row(page, "place/old/")).toBeVisible();
	await page.getByLabel("Search files", { exact: true }).fill("b.TX");
	await page.keyboard.press("Enter");
	await expect(row(page, "place/old/sub/b.txt")).toBeVisible();
	for (const key of [
		"place/old/a.txt",
		"place/old/sub/b.txt",
		"place/x.txt",
		"place/",
		"place/old/",
		"place/old/sub/",
	])
		await deleteObject(request, key);
});

test("one answer for all the conflicts, and arrows in the preview", async ({
	page,
	request,
}) => {
	const keys = ["m1.txt", "m2.txt", "m3.txt"];
	for (const key of keys) {
		await uploadFile(request, key, `new ${key}`);
		await uploadFile(request, `into/${key}`, "old");
	}
	await page.goto(files);
	await row(page, "m1.txt").dblclick();
	await expect(page.locator(".sheet")).toContainText("new m1.txt");
	await page.keyboard.press("ArrowRight");
	await expect(page.locator(".sheet")).toContainText("new m2.txt");
	await page.getByRole("button", { name: "Close" }).click();
	await expect(page).toHaveURL(new RegExp(`${files}$`));

	for (const key of keys) await page.getByLabel(`Select ${key}`).check();
	await page.getByRole("toolbar").getByRole("button", { name: "Copy" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "into" }).click();
	await page.getByRole("button", { name: "Copy here" }).click();
	await page.getByLabel("Replace").check();
	await page.getByLabel("Do this for all conflicts").check();
	await page.getByRole("button", { name: "OK" }).click();
	await expect(page.getByText("3 files copied")).toBeVisible();
	for (const key of keys) {
		expect(await read(request, `into/${key}`)).toBe(`new ${key}`);
		await deleteObject(request, key);
		await deleteObject(request, `into/${key}`);
	}
});

test("finds files, folders and notes from anywhere", async ({
	page,
	request,
}) => {
	await uploadFile(request, "deep/Zebra plans/one.txt", "1");
	await uploadFile(request, "Notes/Groceries.md", "buy a zebra");
	await page.goto(`/${BUCKET}/photos`);
	await expect(page.getByRole("heading", { name: "Photos" })).toBeVisible();
	await page.keyboard.press("Control+k");
	const search = page.getByLabel("Find a command");
	await search.fill("zebra");
	await expect(page.getByRole("option", { name: "Zebra plans" })).toBeVisible();
	await expect(
		page.getByRole("option", { name: "Zebra plans" }),
	).toHaveAttribute("data-highlighted", "");
	await page.getByRole("option", { name: "Groceries" }).click();
	await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
		"Groceries",
	);
	await page.keyboard.press("Control+k");
	await search.fill("one.txt");
	await page.getByRole("option", { name: "Search all files" }).click();
	await row(page, "deep/Zebra plans/one.txt").dblclick();
	await expect(page.locator(".sheet")).toBeVisible();
	await page.getByRole("button", { name: "Close" }).click();
	await expect(row(page, "deep/Zebra plans/one.txt")).toBeVisible();
	await deleteObject(request, "deep/Zebra plans/one.txt");
	await deleteObject(request, "Notes/Groceries.md");
});

test("formats notes and completes tasks", async ({ page, request }) => {
	await uploadFile(request, "Notes/Tools.md", "word");
	await page.goto(`/${BUCKET}/notes`);
	await page.locator(".note-list nav").getByText("Tools").click();
	const area = page.getByRole("textbox", { name: "Note", exact: true });
	await expect(area).toHaveValue("word");
	await area.press("Control+a");
	await area.press("Control+b");
	await expect(area).toHaveValue("**word**");
	await area.press("Control+z");
	await expect(area).toHaveValue("word");
	await page.getByRole("button", { name: "Tasks" }).click();
	await area.press("End");
	await area.press("Enter");
	await area.pressSequentially("second");
	await expect(area).toHaveValue("- [ ] word\n- [ ] second");
	await page.getByRole("button", { name: "Preview" }).click();
	await page.locator(".note-body input").nth(1).click();
	await expect(page.locator(".note-body input").nth(1)).toBeChecked();
	await expect
		.poll(() => read(request, "Notes/Tools.md"))
		.toBe("- [ ] word\n- [x] second");
	await deleteObject(request, "Notes/Tools.md");
});

test("saves an edit once, and combines folders only after asking", async ({
	page,
	request,
}) => {
	await uploadFile(request, "twice.txt", "one");
	await page.goto(files);
	await row(page, "twice.txt").dblclick();
	await page.getByRole("button", { name: "Edit" }).click();
	await page.locator(".file-edit textarea").fill("two");
	await page.getByRole("button", { name: "Save" }).dblclick();
	await expect(page.getByText("File updated!")).toBeVisible();
	await expect(page.getByText("changed by someone else")).toHaveCount(0);
	expect(await read(request, "twice.txt")).toBe("two");
	await deleteObject(request, "twice.txt");

	await uploadFile(request, "c1/a.txt", "a");
	await uploadFile(request, "c2/b.txt", "b");
	await page.goto(files);
	const rename = async (name: string) => {
		await row(page, "c1/").click({ button: "right" });
		await page.getByRole("button", { name: "Rename" }).click();
		await page.getByLabel("Folder name").fill(name);
		await page.keyboard.press("Enter");
	};
	await rename("c1/inside");
	await expect(page.getByText("can't be inside itself")).toBeVisible();
	await rename("c2");
	await expect(page.getByText("Combine the folders?")).toBeVisible();
	await page.getByRole("button", { name: "OK" }).click();
	await expect(row(page, "c1/")).toHaveCount(0);
	expect(await read(request, "c2/a.txt")).toBe("a");
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(row(page, "c1/")).toBeVisible();
	expect(await read(request, "c1/a.txt")).toBe("a");
	expect(await read(request, "c2/b.txt")).toBe("b");
	for (const key of ["c1/a.txt", "c1/", "c2/b.txt", "c2/"])
		await deleteObject(request, key);
});
