import { api } from "boot/axios";
import { readPreference, savePreference } from "./utils";

/** Favorites and recent files. Without a user, they stay in this browser. */
export type Marks = { favorites: string[]; recent: string[] };

const url = (bucket: string) => `/buckets/${encodeURIComponent(bucket)}/marks`;

export async function loadMarks(bucket: string, user?: string): Promise<Marks> {
	if (user) return (await api.get<Marks>(url(bucket))).data;
	return {
		favorites: readPreference(`favorites:${bucket}:local`, []),
		recent: readPreference(`recent:${bucket}:local`, []),
	};
}

/** The server does this for the people that sign in. */
export function moveLocalMarks(bucket: string, from: string, to: string) {
	for (const list of ["favorites", "recent"]) {
		const name = `${list}:${bucket}:local`;
		const keys = readPreference<string[]>(name, []);
		const moved = keys.map((key) =>
			key === from ||
			(from.endsWith("/") && key.endsWith("/") && key.startsWith(from))
				? to + key.slice(from.length)
				: key,
		);
		if (moved.some((key, i) => key !== keys[i]))
			savePreference(name, [...new Set(moved)]);
	}
}

export async function saveMarks(
	bucket: string,
	user: string | undefined,
	marks: Marks,
	change: { key: string; starred?: boolean; opened?: true },
) {
	if (user) {
		await api.put(url(bucket), change);
		return;
	}
	savePreference(`favorites:${bucket}:local`, marks.favorites);
	savePreference(`recent:${bucket}:local`, marks.recent);
}
