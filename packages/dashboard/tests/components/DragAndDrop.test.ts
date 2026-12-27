import DragAndDrop from "components/utils/DragAndDrop.vue";
import { describe, expect, it, vi } from "vitest";

describe("DragAndDrop", () => {
	it("reads every batch of a large folder", async () => {
		const files = Array.from({ length: 250 }, (_, i) => ({
			isFile: true,
			name: `${i}.txt`,
			file: (resolve: (file: object) => void) => resolve({ name: `${i}.txt` }),
		}));
		const directory = {
			isDirectory: true,
			name: "photos",
			createReader: () => ({
				readEntries: (resolve: (entries: object[]) => void) =>
					resolve(files.splice(0, 100)),
			}),
		};
		const folders: Record<string, object[]> = {};
		const { traverseFileTree } = (DragAndDrop as any).methods;
		await traverseFileTree.call(
			{ traverseFileTree },
			directory,
			"",
			folders,
			0,
		);
		expect(folders.photos).toHaveLength(250);
	});

	it("uploads to the folder where the files were dropped", async () => {
		const { drop, destination } = (DragAndDrop as any).methods;
		const uploadFiles = vi.fn();
		const context = {
			isHover: true,
			selectedBucket: "A",
			selectedFolder: "x/",
			destination,
			uploadFiles,
			// The user navigates while the folder is read
			traverseFileTree: async () => {
				context.selectedBucket = "B";
				context.selectedFolder = "";
			},
		};
		await drop.call(context, {
			dataTransfer: { files: [], items: [{ webkitGetAsEntry: () => ({}) }] },
		});
		expect(uploadFiles).toHaveBeenCalledWith(expect.anything(), {
			bucket: "A",
			parentFolder: "x/",
		});
	});
});
