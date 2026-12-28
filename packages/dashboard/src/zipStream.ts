/**
 * Minimal streaming ZIP writer: STORE only (no compression), UTF-8 names, data
 * descriptors and ZIP64. Nothing but the central directory is kept in memory.
 *
 * fflate (already a dependency) can also stream ZIPs, but has no ZIP64 support,
 * so it silently corrupts archives over 4 GiB or 65535 entries.
 */

type Entry = { path: string; size?: number; modified?: string | number | Date };

const MAX_U16 = 0xffff;
const MAX_U32 = 0xffffffff;
// Entries declared at or above this size get ZIP64 fields. Kept well below the
// 4 GiB limit because the declared size can differ from the received one.
const ZIP64_THRESHOLD = 2 ** 31;
const FLAGS = 0x0808; // data descriptor + UTF-8 names

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
	for (let k = 0; k < 8; k++) {
		n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
	}
	return n >>> 0;
});

function updateCrc(start: number, bytes: Uint8Array) {
	let crc = start;
	for (let i = 0; i < bytes.length; i++) {
		crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
	}
	return crc;
}

/** Little-endian record; fields are [byteLength, value] pairs. */
function record(...fields: [length: number, value: number][]) {
	const bytes = new Uint8Array(fields.reduce((sum, [len]) => sum + len, 0));
	const view = new DataView(bytes.buffer);
	let pos = 0;
	for (const [len, value] of fields) {
		if (len === 2) {
			view.setUint16(pos, value, true);
		} else if (len === 4) {
			view.setUint32(pos, value, true);
		} else {
			view.setUint32(pos, value % 2 ** 32, true);
			view.setUint32(pos + 4, Math.floor(value / 2 ** 32), true);
		}
		pos += len;
	}
	return bytes;
}

function dosDateTime(value?: Entry["modified"]) {
	let date = new Date(value ?? Number.NaN);
	if (!(date.getFullYear() >= 1980 && date.getFullYear() <= 2107)) {
		date = new Date(1980, 0, 1);
	}
	return {
		time:
			(date.getHours() << 11) |
			(date.getMinutes() << 5) |
			(date.getSeconds() >> 1),
		date:
			((date.getFullYear() - 1980) << 9) |
			((date.getMonth() + 1) << 5) |
			date.getDate(),
	};
}

/** Paths ending in "/" are directories. `write` is awaited, for backpressure. */
export async function writeZip<T extends Entry>(
	entries: T[],
	open: (entry: T) => Promise<ReadableStream<Uint8Array>>,
	write: (chunk: Uint8Array<ArrayBuffer>) => Promise<unknown>,
) {
	const encoder = new TextEncoder();
	const central: Uint8Array[] = [];
	let offset = 0;

	const emit = async (bytes: Uint8Array) => {
		await write(bytes as Uint8Array<ArrayBuffer>);
		offset += bytes.length;
	};

	for (const entry of entries) {
		const name = encoder.encode(entry.path);
		const isDir = entry.path.endsWith("/");
		const { time, date } = dosDateTime(entry.modified);
		const zip64 = !isDir && (entry.size || 0) >= ZIP64_THRESHOLD;
		const start = offset;
		const flags = isDir ? 0x0800 : FLAGS;
		let size = 0;
		let crc = 0;

		await emit(
			record(
				[4, 0x04034b50],
				[2, zip64 ? 45 : 20],
				[2, flags],
				[2, 0],
				[2, time],
				[2, date],
				[4, 0],
				[4, zip64 ? MAX_U32 : 0],
				[4, zip64 ? MAX_U32 : 0],
				[2, name.length],
				[2, zip64 ? 20 : 0],
			),
		);
		await emit(name);
		if (zip64) {
			await emit(record([2, 1], [2, 16], [8, 0], [8, 0]));
		}

		if (!isDir) {
			crc = MAX_U32;
			const reader = (await open(entry)).getReader();
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					crc = updateCrc(crc, value);
					size += value.length;
					if (!zip64 && size >= MAX_U32) {
						throw new Error(`${entry.path} is larger than expected`);
					}
					await emit(value);
				}
			} catch (err) {
				// Release the connection when the destination fails
				reader.cancel().catch(() => {});
				throw err;
			}
			crc = (crc ^ MAX_U32) >>> 0;
			const len = zip64 ? 8 : 4;
			await emit(record([4, 0x08074b50], [4, crc], [len, size], [len, size]));
		}

		const bigOffset = start >= MAX_U32;
		const extra: [number, number][] = [];
		if (zip64) extra.push([8, size], [8, size]);
		if (bigOffset) extra.push([8, start]);
		const extraLength = extra.length * 8;
		central.push(
			record(
				[4, 0x02014b50],
				[2, 45],
				[2, extraLength ? 45 : 20],
				[2, flags],
				[2, 0],
				[2, time],
				[2, date],
				[4, crc],
				[4, zip64 ? MAX_U32 : size],
				[4, zip64 ? MAX_U32 : size],
				[2, name.length],
				[2, extraLength ? extraLength + 4 : 0],
				[2, 0], // comment length
				[2, 0], // disk number
				[2, 0], // internal attributes
				[4, isDir ? 0x10 : 0],
				[4, bigOffset ? MAX_U32 : start],
			),
			name,
		);
		if (extraLength) {
			central.push(record([2, 1], [2, extraLength], ...extra));
		}
	}

	const start = offset;
	for (const bytes of central) {
		await emit(bytes);
	}
	const size = offset - start;
	const count = entries.length;

	const needsZip64 =
		count >= MAX_U16 ||
		start >= MAX_U32 ||
		size >= MAX_U32 ||
		entries.some((entry) => (entry.size ?? 0) >= ZIP64_THRESHOLD);
	if (needsZip64) {
		const end = offset;
		await emit(
			record(
				[4, 0x06064b50],
				[8, 44],
				[2, 45],
				[2, 45],
				[4, 0],
				[4, 0],
				[8, count],
				[8, count],
				[8, size],
				[8, start],
			),
		);
		await emit(record([4, 0x07064b50], [4, 0], [8, end], [4, 1]));
	}
	await emit(
		record(
			[4, 0x06054b50],
			[2, 0],
			[2, 0],
			[2, needsZip64 ? MAX_U16 : count],
			[2, needsZip64 ? MAX_U16 : count],
			[4, Math.min(size, MAX_U32)],
			[4, needsZip64 ? MAX_U32 : start],
			[2, 0],
		),
	);
}

const baseName = (key: string) => key.replace(/\/$/, "").split("/").pop() ?? "";

/** Make an object key safe to extract on any OS (no "..", "\" or empty parts). */
function safePath(path: string) {
	const isDir = path.endsWith("/");
	const parts = (isDir ? path.slice(0, -1) : path)
		.split("/")
		// biome-ignore lint/suspicious/noControlCharactersInRegex: must be removed
		.map((part) => part.replace(/[\u0000-\u001f\\:]/g, "_"))
		.map((part) => (/^\.{0,2}$/.test(part) ? "_" : part));
	return parts.join("/") + (isDir ? "/" : "");
}

/** ZIP path of an object that was selected through `row`. */
export function entryPath(row: { key: string; type: string }, key: string) {
	const name = baseName(row.key);
	return safePath(
		row.type === "folder" ? `${name}/${key.slice(row.key.length)}` : name,
	);
}

/** Rename files whose path is already taken by another file or a directory. */
export function dedupePaths<T extends Entry>(entries: T[]): T[] {
	const dirs = new Set<string>();
	for (const { path } of entries) {
		for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
			dirs.add(path.slice(0, i));
		}
	}
	const used = new Set<string>();
	const result: T[] = [];
	for (const entry of entries) {
		let { path } = entry;
		if (path.endsWith("/")) {
			if (used.has(path)) continue;
		} else {
			const [, stem, ext] = path.match(/^(.*?[^/])(\.[^./]*)?$/s) ?? [];
			for (let n = 1; used.has(path) || dirs.has(path); n++) {
				path = `${stem} (${n})${ext || ""}`;
			}
		}
		used.add(path);
		result.push({ ...entry, path });
	}
	return result;
}

/** Suggested file name for the archive. */
export function zipName(bucket: string, rows: { key: string }[]) {
	const name = (rows.length === 1 ? baseName(rows[0].key) : bucket)
		// biome-ignore lint/suspicious/noControlCharactersInRegex: must be removed
		.replace(/[\u0000-\u001f\\/:*?"<>|~%]/g, "_")
		.replace(/^[.\s]+|[.\s]+$/g, "")
		.slice(0, 100);
	return `${name || "download"}.zip`;
}
