import { flushPromises } from "@vue/test-utils";
import { api } from "boot/axios";
import ShareFile from "components/files/ShareFile.vue";
import { expect, it, vi } from "vitest";
import { mountWithContext } from "../helpers";

it("never shows the link of another file", async () => {
	const { vm } = (await mountWithContext(ShareFile, {
		initialRoute: "/A/files",
	})) as any;
	let release = () => {};
	vi.mocked(api.post).mockReturnValueOnce(
		new Promise((resolve) => {
			release = () =>
				resolve({ data: { shareUrl: "https://x/share/a", shareId: "a" } });
		}),
	);
	vm.openCreateShare({ key: "a.txt", name: "a.txt", type: "file" });
	const creating = vm.createShare();
	vm.resetCreate();
	vm.openCreateShare({ key: "b.txt", name: "b.txt", type: "file" });
	release();
	await creating;
	await flushPromises();
	expect(vm.row.key).toBe("b.txt");
	expect(vm.shareUrl).toBe("");
});
