/** Text of a file, and whether saving it back can't damage it. */
export function readText(data: ArrayBuffer) {
	const bytes = new Uint8Array(data);
	if (bytes.subarray(0, 8192).includes(0))
		return { text: "", binary: true, editable: false };
	try {
		// The mark at the start is kept, some programs need it
		const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
		return { text: decoder.decode(bytes), binary: false, editable: true };
	} catch {
		// Usually from older Windows programs
		const text = new TextDecoder("windows-1252").decode(bytes);
		return { text, binary: false, editable: false };
	}
}

/** Text areas change the line endings, put them back as they were. */
export const keepLineEndings = (before: string, after: string) =>
	/\r\n/.test(before) && !/(^|[^\r])\n/.test(before)
		? after.replace(/\r?\n/g, "\r\n")
		: after;

/** Rows of a CSV file. Quotes can contain commas, line breaks and `""`. */
export function parseCsv(source: string, limit = Number.POSITIVE_INFINITY) {
	const text = source.replace(/^\uFEFF/, "");
	const first = text.slice(0, /\r?\n|$/.exec(text)?.index);
	// Excel uses ";" in many countries
	const delimiter = [",", ";", "\t"].reduce((best, option) =>
		first.split(option).length > first.split(best).length ? option : best,
	);
	const rows: string[][] = [];
	let row: string[] = [];
	let value = "";
	let quoted = false;
	const endRow = () => {
		row.push(value);
		// Empty lines aren't rows
		if (row.length > 1 || value) rows.push(row);
		row = [];
		value = "";
	};
	for (let i = 0; i < text.length && rows.length < limit; i++) {
		const char = text[i];
		if (quoted) {
			if (char !== '"') value += char;
			else if (text[i + 1] === '"') {
				value += char;
				i++;
			} else quoted = false;
		} else if (char === '"' && !value.trim()) {
			quoted = true;
			value = "";
		} else if (char === delimiter) {
			row.push(value);
			value = "";
		} else if (char === "\n") endRow();
		else if (char !== "\r") value += char;
	}
	if (rows.length < limit) endRow();
	return rows;
}
