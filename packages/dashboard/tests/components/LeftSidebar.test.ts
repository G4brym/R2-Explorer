import LeftSidebar from "components/main/LeftSidebar.vue";
import { useMainStore } from "stores/main-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountWithContext } from "../helpers";

describe("LeftSidebar", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(globalThis, "fetch").mockResolvedValue({
			ok: false,
		} as Response);
	});

	it("shows 'Read only' label when apiReadonly is true", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});
		const store = useMainStore();
		store.apiReadonly = true;
		await wrapper.vm.$nextTick();

		expect(wrapper.text()).toContain("Read only");
	});

	it("shows 'New' label when not readonly", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});
		const store = useMainStore();
		store.apiReadonly = false;
		await wrapper.vm.$nextTick();

		expect(wrapper.text()).toContain("New");
	});

	it("hides 'New' when readonly", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});
		const store = useMainStore();
		store.apiReadonly = true;
		await wrapper.vm.$nextTick();

		const btns = wrapper.findAll("button");
		const newBtn = btns.find((b) => b.text() === "New");
		expect(newBtn).toBeUndefined();
	});

	it("shows Files button", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});

		expect(wrapper.text()).toContain("Files");
	});

	it("shows only the enabled apps", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});
		const store = useMainStore();
		expect(wrapper.text()).not.toContain("Notes");
		store.config = { apps: { notes: { folder: "Notes/" }, photos: false } };
		await wrapper.vm.$nextTick();
		expect(wrapper.text()).toContain("Notes");
		expect(wrapper.text()).not.toContain("Photos");
	});

	it("shows Info button", async () => {
		const wrapper = await mountWithContext(LeftSidebar, {
			initialRoute: "/my-bucket/files",
		});

		expect(wrapper.text()).toContain("Info");
	});

	describe("isUpdateAvailable", () => {
		it("returns true when latest is newer major", async () => {
			const w = await mountWithContext(LeftSidebar, {
				initialRoute: "/my-bucket/files",
			});
			expect(w.vm.isUpdateAvailable("1.0.0", "2.0.0")).toBe(true);
		});

		it("returns true when latest is newer minor", async () => {
			const w = await mountWithContext(LeftSidebar, {
				initialRoute: "/my-bucket/files",
			});
			expect(w.vm.isUpdateAvailable("1.0.0", "1.1.0")).toBe(true);
		});

		it("returns true when latest is newer patch", async () => {
			const w = await mountWithContext(LeftSidebar, {
				initialRoute: "/my-bucket/files",
			});
			expect(w.vm.isUpdateAvailable("1.0.0", "1.0.1")).toBe(true);
		});

		it("returns false when versions are equal", async () => {
			const w = await mountWithContext(LeftSidebar, {
				initialRoute: "/my-bucket/files",
			});
			expect(w.vm.isUpdateAvailable("1.0.0", "1.0.0")).toBe(false);
		});

		it("returns false when current is newer", async () => {
			const w = await mountWithContext(LeftSidebar, {
				initialRoute: "/my-bucket/files",
			});
			expect(w.vm.isUpdateAvailable("2.0.0", "1.0.0")).toBe(false);
			expect(w.vm.isUpdateAvailable("2.0.0-beta.3", "2.0.0")).toBe(true);
			expect(w.vm.isUpdateAvailable("2.0.0-beta.3", "1.3.0")).toBe(false);
		});
	});
});
