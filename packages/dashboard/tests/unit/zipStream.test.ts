import { strFromU8, unzipSync } from "fflate";
import { dedupePaths, entryPath, writeZip, zipName } from "src/zipStream";
import { describe, expect, it } from "vitest";

async function build(entries: any[], contents: Record<string, string>) {
	const chunks: Uint8Array[] = [];
	await writeZip(
		entries,
		async (entry: any) => new Blob([contents[entry.path]]).stream() as any,
		async (chunk: Uint8Array) => {
			chunks.push(chunk);
		},
	);
	return new Uint8Array(Buffer.concat(chunks));
}

describe("zipStream", () => {
	it("writes files, directories and ZIP64 entries", async () => {
		const contents = { "a/é.txt": "olá", "a/none": "", "a/big": "zip64" };
		const zip = await build(
			[
				{ path: "a/" },
				{ path: "a/é.txt", size: 4 },
				{ path: "a/none", size: 0 },
				{ path: "a/big", size: 3 * 2 ** 30 },
			],
			contents,
		);
		const files = unzipSync(zip);
		expect(Object.keys(files)).toEqual(["a/", ...Object.keys(contents)]);
		for (const [path, content] of Object.entries(contents)) {
			expect(strFromU8(files[path])).toBe(content);
		}
	});

	it("builds safe paths relative to the selected row", () => {
		const folder = { type: "folder", key: "x/y/" };
		expect(entryPath(folder, "x/y/")).toBe("y/");
		expect(entryPath(folder, "x/y/z/f.txt")).toBe("y/z/f.txt");
		expect(entryPath(folder, "x/y/../..\\f")).toBe("y/_/.._f");
		expect(entryPath({ type: "file", key: "x/f.txt" }, "x/f.txt")).toBe(
			"f.txt",
		);
	});

	it("renames files that conflict with files or directories", () => {
		const paths = ["a", "a/b.txt", "a/b.txt"].map((path) => ({ path }));
		expect(dedupePaths(paths).map((e) => e.path)).toEqual([
			"a (1)",
			"a/b.txt",
			"a/b (1).txt",
		]);
	});

	it("names the archive after the row or the bucket", () => {
		expect(zipName("bucket", [{ key: "x/y/" }])).toBe("y.zip");
		expect(zipName("bucket", [{ key: "a" }, { key: "b" }])).toBe("bucket.zip");
	});
});
