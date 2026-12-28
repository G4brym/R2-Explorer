import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
export function readPreference<T>(name: string, fallback: T): T {
	try {
		return JSON.parse(localStorage.getItem(`r2:${name}`) ?? "null") ?? fallback;
	} catch {
		return fallback;
	}
}
export function savePreference(name: string, value: unknown) {
	try {
		localStorage.setItem(`r2:${name}`, JSON.stringify(value));
	} catch {}
}
