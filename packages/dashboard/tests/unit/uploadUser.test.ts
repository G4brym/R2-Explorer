import { expect, it, vi } from "vitest";

it("only restores the pending uploads of the signed in user", async () => {
	const record = (id: string, user: string | null) =>
		localStorage.setItem(
			`r2_explorer_upload:${id}`,
			JSON.stringify({
				id,
				user,
				bucket: "b",
				key: `${id}.bin`,
				name: `${id}.bin`,
				size: 10,
				partSize: 5,
				uploadId: "u",
				parts: [],
			}),
		);
	record("one", "ana");
	record("two", "rui");
	record("three", null);
	vi.resetModules();
	const { setUploadUser, uploads } = await import(
		"components/utils/uploadManager"
	);
	const names = () => uploads.items.map((i: { id: string }) => i.id);
	expect(names()).toEqual(["three"]);
	setUploadUser("ana");
	expect(names()).toEqual(["one"]);
	setUploadUser(null);
	expect(names()).toEqual(["three"]);
	setUploadUser("rui");
	expect(names()).toEqual(["two"]);
	// Still resumable by its owner
	expect(localStorage.getItem("r2_explorer_upload:one")).not.toBeNull();
});
