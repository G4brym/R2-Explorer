export type PhotoInfo = {
	taken?: number;
	width?: number;
	height?: number;
	orientation: number;
	preview?: Uint8Array;
};

/** "2024:06:01 10:20:30", an offset like "+01:00" is optional. */
function exifDate(text: string, offset: string) {
	const match = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text);
	if (!match) return undefined;
	const zone = /^[+-]\d\d:\d\d$/.test(offset) ? offset : "Z";
	const time = Date.parse(
		`${match[1]}-${match[2]}-${match[3]}T${match[4]}${zone}`,
	);
	return time > 0 ? time : undefined;
}

function readExif(data: Uint8Array, info: PhotoInfo) {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const little = view.getUint16(0) === 0x4949;
	const u16 = (at: number) => view.getUint16(at, little);
	const u32 = (at: number) => view.getUint32(at, little);
	const text = (at: number) => {
		const start = u32(at + 8);
		return String.fromCharCode(...data.subarray(start, start + 19)).replace(
			/\0.*$/s,
			"",
		);
	};
	const directory = (start: number) => {
		const tags = new Map<number, number>();
		const count = u16(start);
		for (let i = 0; i < Math.min(count, 200); i++) {
			const at = start + 2 + i * 12;
			tags.set(u16(at), at);
		}
		return { tags, next: u32(start + 2 + count * 12) };
	};

	const main = directory(u32(4));
	const orientation = main.tags.get(0x0112);
	if (orientation) {
		const value = u16(orientation + 8);
		if (value >= 1 && value <= 8) info.orientation = value;
	}
	const pointer = main.tags.get(0x8769);
	if (pointer) {
		const { tags } = directory(u32(pointer + 8));
		const taken = tags.get(0x9003) ?? tags.get(0x9004);
		// Offsets have 7 bytes, stored outside of the directory like the date
		const zone = tags.get(0x9011) ?? tags.get(0x9010);
		if (taken)
			info.taken = exifDate(text(taken), zone ? text(zone).slice(0, 6) : "");
	}
	if (main.next) {
		const { tags } = directory(main.next);
		const start = tags.get(0x0201);
		const length = tags.get(0x0202);
		if (start && length) {
			const from = u32(start + 8);
			const preview = data.subarray(from, from + u32(length + 8));
			if (
				preview.length === u32(length + 8) &&
				preview[0] === 0xff &&
				preview[1] === 0xd8
			)
				info.preview = preview;
		}
	}
}

function readJpeg(data: Uint8Array, info: PhotoInfo) {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	let at = 2;
	while (at + 9 < data.length && data[at] === 0xff) {
		const marker = data[at + 1];
		if (marker === 0xda) return;
		const length = view.getUint16(at + 2);
		if (
			marker === 0xe1 &&
			view.getUint32(at + 4) === 0x45786966 // Exif
		) {
			try {
				readExif(data.subarray(at + 10, at + 2 + length), info);
			} catch {
				// Damaged or cut, keep what was found
			}
		} else if (
			marker >= 0xc0 &&
			marker <= 0xcf &&
			![0xc4, 0xc8, 0xcc].includes(marker)
		) {
			info.height = view.getUint16(at + 5);
			info.width = view.getUint16(at + 7);
			return;
		}
		at += 2 + length;
	}
}

/** Reads the start of an image. Never throws, files can be damaged. */
export function readPhoto(data: Uint8Array): PhotoInfo {
	const info: PhotoInfo = { orientation: 1 };
	try {
		const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
		if (view.getUint16(0) === 0xffd8) readJpeg(data, info);
		else if (view.getUint32(0) === 0x89504e47) {
			info.width = view.getUint32(16);
			info.height = view.getUint32(20);
		} else if (view.getUint32(8) === 0x57454250 && data[15] === 0x58) {
			// WebP with the extended header
			info.width = 1 + data[24] + (data[25] << 8) + (data[26] << 16);
			info.height = 1 + data[27] + (data[28] << 8) + (data[29] << 16);
		} else if (view.getUint32(0) === 0x47494638) {
			info.width = view.getUint16(6, true);
			info.height = view.getUint16(8, true);
		}
	} catch {
		// Not an image
	}
	return info;
}

/** Phones name files like IMG_20240601_102030.jpg */
export function dateFromName(key: string) {
	const name = key.split("/").pop() ?? "";
	const match =
		/(?<!\d)(20\d\d)[-_]?([01]\d)[-_]?([0-3]\d)(?:[-_ T]?([0-2]\d)[-_.:]?([0-5]\d)[-_.:]?([0-5]\d))?/.exec(
			name,
		);
	if (!match) return undefined;
	const [, year, month, day, h = "12", m = "00", s = "00"] = match;
	const time = Date.parse(`${year}-${month}-${day}T${h}:${m}:${s}Z`);
	return time > 0 && time < Date.now() + 864e5 ? time : undefined;
}
