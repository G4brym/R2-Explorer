import { type Edit, continueList, format, taskMarks } from "src/lib/editor";
import { expect, it } from "vitest";

const apply = (text: string, edit: Edit | null) =>
	edit && text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
const run = (
	text: string,
	from: string,
	what: Parameters<typeof format>[3],
) => {
	const start = text.indexOf(from);
	return apply(text, format(text, start, start + from.length, what));
};

it("formats the selection, and removes the same format", () => {
	expect(run("a word", "word", "bold")).toBe("a **word**");
	expect(run("a **word**", "word", "bold")).toBe("a word");
	expect(run("a word", "word", "link")).toBe("a [word](address)");
	expect(run("title", "title", "heading")).toBe("# title");
	expect(run("### title", "title", "heading")).toBe("title");
	expect(run("a\nb\nc", "a\nb", "tasks")).toBe("- [ ] a\n- [ ] b\nc");
	expect(run("- [x] a\n- [ ] b", "- [x] a\n- [ ] b", "tasks")).toBe("a\nb");
	expect(run("1. a", "a", "list")).toBe("- a");
});

it("continues lists with Enter, and ends them on an empty item", () => {
	const enter = (text: string) => apply(text, continueList(text, text.length));
	expect(enter("- a")).toBe("- a\n- ");
	expect(enter("  9. a")).toBe("  9. a\n  10. ");
	expect(enter("- [x] a")).toBe("- [x] a\n- [ ] ");
	expect(enter("- a\n- ")).toBe("- a\n");
	expect(apply("- a", continueList("- a", 2))).toBe("- \n- a");
	expect(enter("text")).toBeNull();
	expect(enter("- a\ntext")).toBeNull();
});

it("finds the tasks, except in code", () => {
	const text = "- [ ] a\n```\n- [ ] no\n```\n> 1. [x] b\n[ ] no";
	expect(taskMarks(text).map((at) => text.slice(at - 1, at + 2))).toEqual([
		"[ ]",
		"[x]",
	]);
});
