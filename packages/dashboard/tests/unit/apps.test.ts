import { api } from "boot/axios";
import { uploads as transfers } from "components/utils/uploadManager";
import { createPinia, setActivePinia } from "pinia";
import { feedback } from "src/lib/feedback";
import { renderNote, resolvePath } from "src/lib/markdown";
import { numbered, photoDestination, planUploads } from "src/lib/photos";
import { useMainStore } from "stores/main-store";
import { describe, expect, it, vi } from "vitest";

describe("Notes", () => {
	it("keeps local images for later and opens links in a new tab", () => {
		const html = renderNote(
			"![a](attachments/a.png)\n\n[x](https://x.com)\n\n- [x] done",
		);
		expect(html).toContain('data-src="attachments/a.png"');
		expect(html).not.toContain(" src=");
		expect(html).toContain("noopener");
		expect(html).toContain("checkbox");
	});
	it("resolves paths inside the bucket", () => {
		expect(resolvePath("Notes/a/b.md", "c%20d.png")).toBe("Notes/a/c d.png");
		expect(resolvePath("Notes/a/b.md", "../../x.png")).toBe("x.png");
		expect(resolvePath("Notes/b.md", "/Photos/x.png")).toBe("Photos/x.png");
		expect(resolvePath("Notes/b.md", "../../../x.png")).toBeNull();
	});
});

describe("Photo uploads", () => {
	const photo = (name: string, content = "x") =>
		new File([content], name, { lastModified: Date.UTC(2023, 4, 6) });
	it("uses a folder per month", async () => {
		expect(await photoDestination(photo("a.jpg"), "Photos/")).toBe(
			"Photos/2023/05/a.jpg",
		);
		expect(
			await photoDestination(photo("IMG_20240102_030405.jpg"), "Photos/"),
		).toBe("Photos/2024/01/IMG_20240102_030405.jpg");
	});
	it("never replaces another photo and skips duplicates", async () => {
		expect(numbered("a/b.c/x.jpg", 2)).toBe("a/b.c/x (2).jpg");
		vi.spyOn(api, "get").mockImplementation(async (url) => {
			const key = atob(decodeURIComponent(url.split("/").at(-2) ?? ""));
			if (key === "Photos/2023/05/a.jpg") return { data: { size: 3 } };
			throw { response: { status: 404 } };
		});
		const { uploads, skipped } = await planUploads("b", "Photos/", [
			photo("a.jpg", "123"),
			photo("a.jpg", "other"),
			photo("a.jpg", "longer one"),
			photo("b.jpg"),
		]);
		expect(skipped).toBe(1);
		expect(uploads.map((u) => u.key)).toEqual([
			"Photos/2023/05/a (1).jpg",
			"Photos/2023/05/a (2).jpg",
			"Photos/2023/05/b.jpg",
		]);
	});
	it("knows about files that are still uploading", async () => {
		vi.spyOn(api, "get").mockRejectedValue({ response: { status: 404 } });
		const file = photo("c.jpg", "first");
		const item = {
			bucket: "b",
			key: "Photos/2023/05/c.jpg",
			size: 5,
			lastModified: file.lastModified,
		};
		transfers.items.push(item as never);
		const plan = async (f: File) =>
			(await planUploads("b", "Photos/", [f])).uploads.map((u) => u.key);
		expect(await plan(photo("c.jpg", "another"))).toEqual([
			"Photos/2023/05/c (1).jpg",
		]);
		// The same file continues its upload
		expect(await plan(file)).toEqual([item.key]);
		transfers.items.splice(0);
	});
});

it("keeps the message shown while the server isn't configured", async () => {
	setActivePinia(createPinia());
	vi.spyOn(api, "get").mockRejectedValue({
		response: {
			status: 503,
			data: { code: "setup_required", message: "Set `auth`" },
		},
	});
	const store = useMainStore();
	expect(await store.loadServerConfigs({} as never, feedback, true)).toBe(
		false,
	);
	expect(store.setupProblem).toBe("Set `auth`");
});
