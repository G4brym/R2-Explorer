import { nextName } from "components/utils/uploadManager";
import { keepLineEndings, parseCsv, readText } from "src/lib/text";
import { describe, expect, it } from "vitest";

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

it("reads CSV files like a spreadsheet", () => {
	expect(parseCsv('a,b,c\r\n1,,3\n"x, ""y""\nz",,\n\n')).toEqual([
		["a", "b", "c"],
		["1", "", "3"],
		['x, "y"\nz', "", ""],
	]);
	expect(parseCsv("\uFEFFnome;valor\nç;1,5")).toEqual([
		["nome", "valor"],
		["ç", "1,5"],
	]);
	expect(parseCsv("")).toEqual([]);
	expect(parseCsv("a\nb\nc", 2)).toEqual([["a"], ["b"]]);
});

describe("text files", () => {
	it("only allows editing what can be saved without damage", () => {
		expect(readText(bytes(0xc3, 0xa7))).toMatchObject({
			text: "ç",
			editable: true,
		});
		expect(readText(bytes(0xe7, 0x41))).toMatchObject({
			text: "çA",
			editable: false,
			binary: false,
		});
		expect(readText(bytes(0x47, 0, 1)).binary).toBe(true);
	});
	it("keeps the line endings", () => {
		expect(keepLineEndings("a\r\nb", "a\nb\nc")).toBe("a\r\nb\r\nc");
		expect(keepLineEndings("a\nb\r\n", "a\nb")).toBe("a\nb");
	});
});

it("finds the next free name", () => {
	expect(
		["f/a.txt", "f/a (2).txt", "a", "f/.env", "v1.2/a"].map(nextName),
	).toEqual([
		"f/a (2).txt",
		"f/a (3).txt",
		"a (2)",
		"f/.env (2)",
		"v1.2/a (2)",
	]);
});
