import {
	type APIRequestContext,
	type Page,
	expect,
	test,
} from "@playwright/test";
import { BUCKET, uploadFile } from "./helpers";

const api = `/api/buckets/${BUCKET}`;
const encode = (key: string) => Buffer.from(key).toString("base64");

async function clean(request: APIRequestContext, prefix: string) {
	const list = await (
		await request.get(`${api}?prefix=${encodeURIComponent(encode(prefix))}`)
	).json();
	for (const { key } of list.objects)
		await request.post(`${api}/delete`, { data: { key: encode(key) } });
}
const object = (request: APIRequestContext, key: string) =>
	request.get(`${api}/${encodeURIComponent(encode(key))}`);

/** A real JPEG, red on the left and blue on the right, with a date. */
async function jpeg(page: Page, date: string, orientation = 1) {
	const data = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 900;
		canvas.height = 600;
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		context.fillStyle = "#d33";
		context.fillRect(0, 0, 450, 600);
		context.fillStyle = "#33d";
		context.fillRect(450, 0, 450, 600);
		return canvas.toDataURL("image/jpeg").split(",")[1];
	});
	const tiff = Buffer.alloc(80);
	const entry = (
		at: number,
		tag: number,
		type: number,
		n: number,
		v: number,
	) => {
		tiff.writeUInt16LE(tag, at);
		tiff.writeUInt16LE(type, at + 2);
		tiff.writeUInt32LE(n, at + 4);
		tiff.writeUInt32LE(v, at + 8);
	};
	tiff.write("II");
	tiff.writeUInt16LE(42, 2);
	tiff.writeUInt32LE(8, 4);
	tiff.writeUInt16LE(2, 8);
	entry(10, 0x0112, 3, 1, orientation);
	entry(22, 0x8769, 4, 1, 38);
	tiff.writeUInt16LE(1, 38);
	entry(40, 0x9003, 2, 20, 58);
	tiff.write(date, 58);
	return Buffer.concat([
		Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, tiff.length + 8]),
		Buffer.from("Exif\0\0"),
		tiff,
		Buffer.from(data, "base64").subarray(2),
	]);
}

test("shows what is missing when access isn't configured", async ({ page }) => {
	await page.setExtraHTTPHeaders({ "x-test-setup": "on" });
	await page.goto(`/${BUCKET}/files`);
	await expect(page.getByText("Finish the setup")).toBeVisible();
	await expect(page.getByText("public: true")).toBeVisible();
	await expect(page.getByText("Workspace")).toHaveCount(0);
});

test.describe("Notes", () => {
	test.beforeEach(({ request }) => clean(request, "Notes/"));
	test.afterEach(({ request }) => clean(request, "Notes/"));
	const list = (page: Page) => page.locator(".note-list nav");
	const area = (page: Page) => page.getByLabel("Note", { exact: true });
	const status = (page: Page) => page.locator(".save-status");

	test("writes, renames, tags, finds and deletes a note", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		await page.locator(".sidebar").getByText("Notes").click();
		await page
			.locator(".note-list")
			.getByRole("button", { name: "New note" })
			.click();
		await expect(page.getByLabel("Title")).toHaveValue("Untitled");
		await page.getByLabel("Title").fill("Plan");
		await page.getByLabel("Title").press("Enter");
		await expect(list(page).getByText("Plan")).toBeVisible();
		await area(page).fill("# Hello\n\n#work **bold**");
		await expect(status(page)).toHaveText("Editing");
		await expect(status(page)).toHaveText("Saved");
		expect(await (await object(request, "Notes/Plan.md")).text()).toContain(
			"**bold**",
		);
		expect((await object(request, "Notes/Untitled.md")).status()).toBe(404);

		await page.getByRole("button", { name: "Preview" }).click();
		await expect(page.locator(".note-body h1")).toHaveText("Hello");
		await page.reload();
		await expect(page.getByLabel("Title")).toHaveValue("Plan");

		await page.getByRole("button", { name: "#work", exact: true }).click();
		await expect(list(page).getByRole("button")).toHaveCount(1);
		await page.getByLabel("Search notes").fill("nothing like this");
		await expect(page.getByText("No matches")).toBeVisible();
		await page.getByLabel("Clear search").click();

		await page.getByRole("button", { name: "Delete note" }).click();
		await page.getByRole("button", { name: "OK" }).click();
		await expect(page.getByLabel("Title")).toHaveCount(0);
		expect((await object(request, "Notes/Plan.md")).status()).toBe(404);
	});

	test("saves before leaving and with the keyboard", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/A.md", "first");
		await uploadFile(request, "Notes/B.md", "second");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("A", { exact: true }).click();
		await expect(area(page)).toHaveValue("first");
		await area(page).fill("changed A");
		await list(page).getByText("B", { exact: true }).click();
		await expect(area(page)).toHaveValue("second");
		expect(await (await object(request, "Notes/A.md")).text()).toBe(
			"changed A",
		);
		await area(page).fill("changed B");
		await area(page).press("Control+s");
		await expect(status(page)).toHaveText("Saved", { timeout: 1200 });
		await area(page).fill("leaving");
		await page.locator(".sidebar").getByText("Files").click();
		await expect(page.getByText("All files")).toBeVisible();
		expect(await (await object(request, "Notes/B.md")).text()).toBe("leaving");
	});

	test("keeps both versions when a note changes elsewhere", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/Shared.md", "original");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("Shared").click();
		await expect(area(page)).toHaveValue("original");
		await uploadFile(request, "Notes/Shared.md", "from another device");
		await area(page).fill("my text");
		await expect(page.getByText("changed somewhere else")).toBeVisible();
		await page.getByRole("button", { name: "Keep both" }).click();
		await expect(page.getByLabel("Title")).toHaveValue("Shared (my version)");
		await expect(area(page)).toHaveValue("my text");
		expect(await (await object(request, "Notes/Shared.md")).text()).toBe(
			"from another device",
		);
		expect(
			await (await object(request, "Notes/Shared (my version).md")).text(),
		).toBe("my text");
	});

	/** Slows down some requests, to write while they run. */
	const slow = (page: Page, url: RegExp, method: string) =>
		page.route(url, async (route) => {
			if (route.request().method() === method)
				await new Promise((r) => setTimeout(r, 900));
			await route.continue();
		});
	const text = async (request: APIRequestContext, key: string) =>
		(await object(request, key)).text();

	test("keeps what is written while another note opens", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/A.md", "first");
		await uploadFile(request, "Notes/B.md", "second");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("A", { exact: true }).click();
		await expect(area(page)).toHaveValue("first");
		await slow(page, /notes\/file/, "GET");
		await list(page).getByText("B", { exact: true }).click();
		await area(page).fill("late text");
		await expect(area(page)).toHaveValue("second");
		expect(await text(request, "Notes/A.md")).toBe("late text");
	});

	test("keeps the text when the next note doesn't open", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/A.md", "first");
		await uploadFile(request, "Notes/B.md", "second");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("A", { exact: true }).click();
		await expect(area(page)).toHaveValue("first");
		const next = /notes\/file\?key=.*B\.md/;
		await page.route(next, async (route) => {
			await new Promise((r) => setTimeout(r, 900));
			await route.abort();
		});
		await list(page).getByText("B", { exact: true }).click();
		await area(page).fill("late text");
		await expect(page.getByText("Unable to open the note")).toBeVisible();
		expect(await text(request, "Notes/A.md")).toBe("late text");
		await page.unroute(next);
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(area(page)).toHaveValue("second");
	});

	test("renames slowly while writing, opening or leaving", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/A.md", "first");
		await uploadFile(request, "Notes/B.md", "second");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("A", { exact: true }).click();
		await expect(area(page)).toHaveValue("first");
		await slow(page, /\/move$/, "POST");
		await page.getByLabel("Title").fill("A2");
		await page.getByLabel("Title").press("Enter");
		await area(page).fill("while renaming");
		await area(page).press("Control+s");
		await expect(list(page).getByText("A2")).toBeVisible();
		await expect(status(page)).toHaveText("Saved");
		await expect(page.getByText("changed somewhere else")).toHaveCount(0);
		expect(await text(request, "Notes/A2.md")).toBe("while renaming");
		expect((await object(request, "Notes/A.md")).status()).toBe(404);

		await page.getByLabel("Title").fill("A3");
		await list(page).getByText("B", { exact: true }).click();
		await expect(area(page)).toHaveValue("second");
		await expect(list(page).getByText("A3")).toBeVisible();
		await expect(page.getByLabel("Title")).toHaveValue("B");
		await expect(area(page)).toHaveValue("second");

		await page.getByLabel("Title").fill("B2");
		await page.locator(".sidebar").getByText("Files").click();
		await expect
			.poll(async () => (await object(request, "Notes/B2.md")).status())
			.toBe(200);
		await page.waitForTimeout(300);
		expect(page.url()).toContain("/files");
	});

	test("keeps writing in the copy after a conflict", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/C.md", "original");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("C", { exact: true }).click();
		await expect(area(page)).toHaveValue("original");
		await uploadFile(request, "Notes/C.md", "other device");
		await area(page).fill("mine");
		await expect(page.getByText("changed somewhere else")).toBeVisible();
		await slow(page, /notes\/file/, "PUT");
		await page.getByRole("button", { name: "Keep both" }).click();
		await area(page).fill("mine and more");
		await expect(page.getByLabel("Title")).toHaveValue("C (my version)");
		await expect(status(page)).toHaveText("Saved");
		await expect(area(page)).toHaveValue("mine and more");
		expect(await text(request, "Notes/C (my version).md")).toBe(
			"mine and more",
		);
		expect(await text(request, "Notes/C.md")).toBe("other device");
	});

	test("pastes images and shows them in the preview", async ({
		page,
		request,
	}) => {
		await uploadFile(request, "Notes/Image.md", "Look: ");
		await page.goto(`/${BUCKET}/notes`);
		await list(page).getByText("Image").click();
		await expect(area(page)).toHaveValue("Look: ");
		await area(page).evaluate(async (element) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 20;
			const blob = (await new Promise((r) => canvas.toBlob(r))) as Blob;
			const clipboardData = new DataTransfer();
			clipboardData.items.add(new File([blob], "a.png", { type: "image/png" }));
			element.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await expect(area(page)).toHaveValue(/!\[\]\(attachments\/.+\.png\)/);
		await page.getByRole("button", { name: "Preview" }).click();
		await expect
			.poll(() =>
				page
					.locator(".note-body img")
					.evaluate((img: HTMLImageElement) => img.naturalWidth),
			)
			.toBe(20);
		await page.getByRole("button", { name: "Edit", exact: true }).click();
		await area(page).fill(
			`<img src=x onerror="document.title='bad'"><script>document.title="bad"</script><a href="javascript:document.title='bad'">link</a><form action="//x"><input name=a></form><style>*{display:none}</style>`,
		);
		await page.getByRole("button", { name: "Preview" }).click();
		await page.locator(".note-body").getByText("link").click();
		expect(await page.locator(".note-body").innerHTML()).not.toMatch(
			/onerror|<script|javascript:|<form|<style|name=/,
		);
		expect(await page.title()).not.toBe("bad");
	});
});

test.describe("Photos", () => {
	const reset = async (request: APIRequestContext) => {
		for (const prefix of ["Photos/", "Trip/"]) await clean(request, prefix);
		await request.delete(`${api}/photos/folders?folder=Trip/`);
		const { albums } = await (await request.get(`${api}/albums`)).json();
		for (const { id } of albums) await request.delete(`${api}/albums/${id}`);
	};
	test.beforeEach(({ request }) => reset(request));
	test.afterEach(({ request }) => reset(request));
	const tile = (page: Page, name: string) =>
		page.locator(".photo-tile").filter({
			has: page.getByRole("button", { name: `Open ${name}`, exact: true }),
		});
	const loaded = (page: Page, name: string) =>
		expect
			.poll(() =>
				tile(page, name)
					.locator("img")
					.evaluate((i: HTMLImageElement) => i.naturalWidth, null, {
						timeout: 500,
					})
					.catch(() => 0),
			)
			.toBeGreaterThan(0);

	test("finds existing photos and creates their thumbnails once", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		const recent = await jpeg(page, "2024:06:01 10:00:00");
		await uploadFile(request, "Photos/new.jpg", recent);
		await uploadFile(
			request,
			"Photos/old.jpg",
			await jpeg(page, "2021:02:01 10:00:00", 6),
		);
		await uploadFile(request, "Photos/broken.jpg", "not an image");
		await uploadFile(request, "outside.jpg", recent);
		await page.locator(".sidebar").getByText("Photos").click();
		await expect(page.locator(".photo-tile")).toHaveCount(3);
		for (const year of ["2024", "2021"])
			await expect(
				page.locator(".photo-month h2").filter({ hasText: year }),
			).toBeVisible();
		await loaded(page, "new.jpg");
		await loaded(page, "old.jpg");
		// Rotated by its orientation, so it's taller than wide
		expect(
			await tile(page, "old.jpg")
				.locator("img")
				.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight]),
		).toEqual([480, 720]);
		const broken = tile(page, "broken.jpg").getByText("broken.jpg");
		await expect(broken).toBeVisible();

		const originals: string[] = [];
		page.on("request", (r) => {
			if (/\/buckets\/[^/]+\/[^/]+$/.test(new URL(r.url()).pathname))
				if (!/\/(photos|albums)$/.test(new URL(r.url()).pathname))
					originals.push(r.url());
		});
		await page.reload();
		await loaded(page, "new.jpg");
		await expect(broken).toBeVisible();
		expect(originals).toEqual([]);
		await clean(request, "outside.jpg");
	});

	test("uploads by date without replacing or duplicating", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/photos`);
		await expect(page.getByText("No photos yet")).toBeVisible();
		const buffer = await jpeg(page, "2024:06:01 10:00:00");
		const first = { name: "a.jpg", mimeType: "image/jpeg", buffer };
		await page.getByTestId("photo-input").setInputFiles([first]);
		await loaded(page, "a.jpg");
		expect((await object(request, "Photos/2024/06/a.jpg")).status()).toBe(200);
		await page
			.getByTestId("photo-input")
			.setInputFiles([
				first,
				{ ...first, buffer: Buffer.concat([buffer, Buffer.from("different")]) },
				{ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
			]);
		await expect(
			page.getByText("1 photo is already in the library"),
		).toBeVisible();
		await loaded(page, "a (1).jpg");
		await expect(page.locator(".photo-tile")).toHaveCount(2);
	});

	test("keeps both photos with the same name from two batches", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/photos`);
		await expect(page.getByText("No photos yet")).toBeVisible();
		await page.route(/\/upload\?/, async (route) => {
			await new Promise((r) => setTimeout(r, 800));
			await route.continue();
		});
		const buffer = await jpeg(page, "2024:06:01 10:00:00");
		const first = { name: "a.jpg", mimeType: "image/jpeg", buffer };
		const input = page.getByTestId("photo-input");
		await input.setInputFiles([first]);
		await input.setInputFiles([
			{ ...first, buffer: Buffer.concat([buffer, Buffer.from("other")]) },
		]);
		await expect(page.locator(".photo-tile")).toHaveCount(2);
		for (const name of ["a", "a (1)"])
			expect(
				(await object(request, `Photos/2024/06/${name}.jpg`)).status(),
			).toBe(200);
	});

	test("keeps the loaded photos and the viewer open after an upload", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		const photo = await jpeg(page, "2024:06:01 10:00:00");
		await uploadFile(request, "Photos/one.jpg", photo);
		await page.goto(`/${BUCKET}/photos`);
		await page.getByRole("button", { name: "Open one.jpg" }).click();
		await page.getByTestId("photo-input").setInputFiles([
			{
				name: "new.jpg",
				mimeType: "image/jpeg",
				buffer: await jpeg(page, "2025:06:01 10:00:00"),
			},
		]);
		await expect(page.locator(".photo-tile")).toHaveCount(2);
		await expect(page.locator(".viewer").getByRole("heading")).toHaveText(
			"one.jpg",
		);
	});

	test("explains a file that didn't load and tries again", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		await uploadFile(
			request,
			"Photos/one.jpg",
			await jpeg(page, "2024:06:01 10:00:00"),
		);
		await page.goto(`/${BUCKET}/photos`);
		await loaded(page, "one.jpg");
		const original = `**${api}/${encodeURIComponent(encode("Photos/one.jpg"))}`;
		await page.route(original, (route) => route.abort());
		await page.getByRole("button", { name: "Open one.jpg" }).click();
		await expect(page.getByText("Unable to load this file")).toBeVisible();
		await page.unroute(original);
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();
	});

	test("browses, favorites, deletes and restores", async ({
		page,
		request,
	}) => {
		await page.setExtraHTTPHeaders({ "x-test-bin": "on" });
		await page.goto(`/${BUCKET}/files`);
		for (const [name, day] of [
			["one", 3],
			["two", 2],
			["three", 1],
		])
			await uploadFile(
				request,
				`Photos/${name}.jpg`,
				await jpeg(page, `2024:06:0${day} 10:00:00`),
			);
		await page.goto(`/${BUCKET}/photos`);
		await page.getByRole("button", { name: "Open one.jpg" }).click();
		const viewer = page.locator(".viewer");
		const title = viewer.getByRole("heading");
		await expect(title).toHaveText("one.jpg");
		await page.keyboard.press("ArrowRight");
		await expect(title).toHaveText("two.jpg");
		await viewer.getByRole("button", { name: "Add to favorites" }).click();
		await expect(
			viewer.getByRole("button", { name: "Remove from favorites" }),
		).toBeVisible();
		await viewer.getByRole("button", { name: "Details" }).click();
		await expect(viewer.getByText("900 × 600")).toBeVisible();
		await viewer.getByRole("button", { name: "Delete" }).click();
		await page.getByRole("button", { name: "OK" }).click();
		await expect(title).toHaveText("three.jpg");
		await page.keyboard.press("Escape");
		await expect(page.locator(".photo-tile")).toHaveCount(2);
		await page.getByRole("button", { name: "Recycle bin" }).click();
		await page
			.locator(".list-item")
			.filter({ hasText: "two.jpg" })
			.getByRole("button", { name: "Restore" })
			.first()
			.click();
		await page.getByRole("button", { name: "Close" }).click();
		await page.locator(".photo-tabs").getByText("Favorites").click();
		await expect(tile(page, "two.jpg")).toBeVisible();
		await expect(page.locator(".photo-tile")).toHaveCount(1);
	});

	test("organizes albums", async ({ page, request }) => {
		await page.goto(`/${BUCKET}/files`);
		const photo = await jpeg(page, "2024:06:01 10:00:00");
		for (const name of ["a", "b", "c"])
			await uploadFile(request, `Photos/${name}.jpg`, photo);
		await page.goto(`/${BUCKET}/photos`);
		await tile(page, "a.jpg").hover();
		await page.getByRole("checkbox", { name: "Select a.jpg" }).click();
		await page.getByRole("button", { name: "Open b.jpg" }).click();
		await expect(page.getByText("2 selected")).toBeVisible();
		await page.getByRole("button", { name: "Album", exact: true }).click();
		await page.getByLabel("Album name").fill("Summer");
		await page.getByRole("button", { name: "Create", exact: true }).click();
		await expect(page.getByText("Added to Summer")).toBeVisible();
		await page.locator(".photo-tabs").getByText("Albums").click();
		await expect(page.getByText("2 items")).toBeVisible();
		await page.locator(".album").getByText("Summer").click();
		await expect(page.locator(".photo-tile")).toHaveCount(2);
		await tile(page, "a.jpg").hover();
		await page.getByRole("checkbox", { name: "Select a.jpg" }).click();
		await page.getByRole("button", { name: "Remove from album" }).click();
		await expect(page.locator(".photo-tile")).toHaveCount(1);
		await page.getByRole("button", { name: "Rename album" }).click();
		await page.getByRole("dialog").getByRole("textbox").fill("Winter");
		await page.getByRole("button", { name: "OK" }).click();
		await expect(page.getByRole("heading", { name: "Winter" })).toBeVisible();
		await page.getByRole("button", { name: "Delete album" }).click();
		await page.getByRole("button", { name: "OK" }).click();
		await expect(page.getByText("New album")).toBeVisible();
		expect((await object(request, "Photos/a.jpg")).status()).toBe(200);
	});

	test("adds another folder and creates every thumbnail", async ({
		page,
		request,
	}) => {
		await page.goto(`/${BUCKET}/files`);
		const photo = await jpeg(page, "2024:06:01 10:00:00");
		for (let i = 0; i < 45; i++)
			await uploadFile(request, `Trip/${i}.jpg`, photo);
		await page.setViewportSize({ width: 900, height: 420 });
		await page.goto(`/${BUCKET}/photos`);
		await page.getByRole("button", { name: "Library folders" }).click();
		await page.getByLabel("Folder to add").fill("Trip");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await expect(page.getByText("45 items")).toBeVisible();
		await page.getByRole("button", { name: "Close" }).click();
		await page.getByRole("button", { name: "Create all" }).click();
		const missing = async () =>
			(await (await request.get(`${api}/photos/library`)).json()).missing;
		await expect.poll(missing, { timeout: 20_000 }).toBe(0);
		await page.getByRole("button", { name: "Library folders" }).click();
		await page.getByRole("button", { name: "Remove Trip/" }).click();
		await page.getByRole("button", { name: "OK" }).click();
		await expect(page.locator(".photo-tile")).toHaveCount(0);
		expect((await object(request, "Trip/1.jpg")).status()).toBe(200);
	});
});
