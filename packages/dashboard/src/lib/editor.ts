/** Replaces `from`–`to` with `insert`, and selects `start`–`end` afterwards. */
export type Edit = {
	from: number;
	to: number;
	insert: string;
	start: number;
	end: number;
};
export type Format =
	| "bold"
	| "italic"
	| "code"
	| "link"
	| "heading"
	| "list"
	| "tasks"
	| "quote";

const marks = { bold: "**", italic: "_", code: "`" };
const prefixes = { list: "- ", tasks: "- [ ] ", quote: "> " };
const anyPrefix = /^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+\. |> )?/;

export function format(
	text: string,
	start: number,
	end: number,
	what: Format,
): Edit {
	const selected = text.slice(start, end);
	if (what === "link") {
		const label = selected || "text";
		const at = start + label.length + 3;
		return {
			from: start,
			to: end,
			insert: `[${label}](address)`,
			start: at,
			end: at + 7,
		};
	}
	if (what === "bold" || what === "italic" || what === "code") {
		const mark = marks[what];
		const size = mark.length;
		const inside =
			text.slice(start - size, start) === mark &&
			text.slice(end, end + size) === mark;
		if (inside)
			return {
				from: start - size,
				to: end + size,
				insert: selected,
				start: start - size,
				end: end - size,
			};
		return {
			from: start,
			to: end,
			insert: mark + selected + mark,
			start: start + size,
			end: end + size,
		};
	}
	// These are for whole lines
	const from = text.lastIndexOf("\n", start - 1) + 1;
	const next = text.indexOf("\n", end);
	const to = next < 0 ? text.length : next;
	const lines = text.slice(from, to).split("\n");
	let changed: string[];
	if (what === "heading") {
		const level = /^#{1,6}(?= )/.exec(lines[0])?.[0].length ?? 0;
		const mark = level >= 3 ? "" : `${"#".repeat(level + 1)} `;
		changed = lines.map((line) => mark + line.replace(/^#{1,6} /, ""));
	} else {
		const prefix = prefixes[what];
		const has = (line: string) =>
			(anyPrefix.exec(line)?.[2] ?? "").replace(/[xX]/, " ") === prefix;
		const remove = lines.every(has);
		changed = lines.map((line) =>
			line.replace(anyPrefix, (_, space) => space + (remove ? "" : prefix)),
		);
	}
	const insert = changed.join("\n");
	// One line keeps the cursor in the same place, several stay selected
	const at = Math.max(from, start + changed[0].length - lines[0].length);
	return lines.length > 1
		? { from, to, insert, start: from, end: from + insert.length }
		: { from, to, insert, start: at, end: at + (end - start) };
}

/** What Enter does inside a list, null for the usual. */
export function continueList(text: string, at: number): Edit | null {
	const from = text.lastIndexOf("\n", at - 1) + 1;
	const line = text.slice(from, at);
	const [whole, space, prefix] = anyPrefix.exec(line) ?? [];
	if (!prefix || whole === undefined) return null;
	// An empty item ends the list
	const rest = text.slice(at).split("\n", 1)[0];
	if (!line.slice(whole.length).trim() && !rest.trim())
		return { from, to: at, insert: "", start: from, end: from };
	const number = /^(\d+)\. $/.exec(prefix)?.[1];
	const insert = `\n${space}${number ? `${Number(number) + 1}. ` : prefix.replace(/\[[xX]\]/, "[ ]")}`;
	return {
		from: at,
		to: at,
		insert,
		start: at + insert.length,
		end: at + insert.length,
	};
}

/** Where the mark of each task is, "- [x] like this". */
export function taskMarks(text: string) {
	const found: number[] = [];
	let fence = "";
	let at = 0;
	for (const line of text.split("\n")) {
		const mark = /^\s*(```|~~~)/.exec(line)?.[1];
		if (mark && (!fence || fence === mark)) fence = fence ? "" : mark;
		else if (!fence) {
			const task = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)[ xX]\]\s/.exec(
				`${line} `,
			);
			if (task) found.push(at + task[1].length);
		}
		at += line.length + 1;
	}
	return found;
}
