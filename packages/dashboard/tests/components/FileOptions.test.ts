import { flushPromises } from "@vue/test-utils";
import { api } from "boot/axios";
import FileOptions from "components/files/FileOptions.vue";
import { decode } from "src/appUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountWithContext } from "../helpers";

const page = (...keys: string[]) => ({
	data: { objects: keys.map((key) => ({ key })), truncated: false },
});
const folder = (key: string) => ({ key, name: key, type: "folder" });

function deleted() {
	return vi
		.mocked(api.post)
		.mock.calls.filter(([url]) => String(url).endsWith("/delete"))
		.map(([url, body]) => [
			String(url).split("/")[2],
			decode((body as { key: string }).key),
		]);
}

describe("FileOptions folder deletion", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(api.post).mockResolvedValue({ data: {} });
	});

	async function mountOptions() {
		const wrapper = await mountWithContext(FileOptions, {
			initialRoute: "/A/files",
		});
		return { wrapper, vm: wrapper.vm as any };
	}

	it("keeps deleting in the original bucket after navigating", async () => {
		const { wrapper, vm } = await mountOptions();
		vi.mocked(api.get).mockResolvedValue(page("p/1", "p/.env", "p/2"));
		await vm.deleteObject(folder("p/"));

		let release = () => {};
		vi.mocked(api.post).mockReturnValueOnce(
			new Promise((resolve) => {
				release = () => resolve({ data: {} });
			}),
		);
		const running = vm.deleteConfirm();
		await wrapper.vm.$router.push("/B/files");
		release();
		await running;
		expect(deleted()).toEqual([
			["A", "p/1"],
			["A", "p/.env"],
			["A", "p/2"],
			["A", "p/"],
		]);
	});

	it("ignores the listing of a folder that was cancelled", async () => {
		const { vm } = await mountOptions();
		let release = () => {};
		vi.mocked(api.get)
			.mockReturnValueOnce(
				new Promise((resolve) => {
					release = () => resolve(page("keep/x"));
				}),
			)
			.mockResolvedValueOnce(page("trash/y"));
		const first = vm.deleteObject(folder("keep/"));
		vm.reset();
		const second = vm.deleteObject(folder("trash/"));
		await second;
		release();
		await first;
		await vm.deleteConfirm();
		await flushPromises();
		expect(deleted()).toEqual([
			["A", "trash/y"],
			["A", "trash/"],
		]);
	});

	it("refuses a listing with files outside the folder", async () => {
		const { vm } = await mountOptions();
		vi.mocked(api.get).mockResolvedValue(page("important.doc"));
		await vm.deleteObject(folder("/"));
		expect(vm.deleteModal).toBe(false);
		expect(vi.mocked(api.get).mock.calls[0][1]).toMatchObject({
			params: { prefix: btoa("/") },
		});
		expect(deleted()).toEqual([]);
	});

	it("closes the popup when the bucket changes", async () => {
		const { wrapper, vm } = await mountOptions();
		vi.mocked(api.get).mockResolvedValue(page("p/1"));
		await vm.deleteObject(folder("p/"));
		expect(vm.deleteModal).toBe(true);
		await wrapper.vm.$router.push("/B/files");
		await flushPromises();
		expect(vm.deleteModal).toBe(false);
		expect(deleted()).toEqual([]);
	});

	it("renames only the last part of the key", async () => {
		const { vm } = await mountOptions();
		// Search results use the path as name
		await vm.renameObject({ key: "x/n/a.txt", name: "n/a.txt", type: "file" });
		expect(vm.renameInput).toBe("a.txt");
	});

	it("loads the current metadata before editing", async () => {
		const { vm } = await mountOptions();
		vi.mocked(api.get).mockResolvedValue({
			status: 200,
			data: {
				key: "a.md",
				size: 1,
				uploaded: new Date().toISOString(),
				httpMetadata: { contentType: "text/markdown" },
				customMetadata: { owner: "me" },
			},
		});
		await vm.updateMetadataObject({ key: "a.md", name: "a.md", type: "file" });
		expect(vm.updateHttpMetadata).toEqual([
			{ key: "contentType", value: "text/markdown" },
		]);
		expect(vm.updateCustomMetadata).toEqual([{ key: "owner", value: "me" }]);
		expect(vm.loading).toBe(false);
	});
});
