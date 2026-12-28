import { timingSafeEqual } from "hono/utils/buffer";

// Limited by the CPU time of the Workers free plan. Attempts are limited too
const iterations = 25_000;

const hex = (data: ArrayBuffer | Uint8Array) =>
	Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, "0")).join(
		"",
	);

async function derive(password: string, salt: string, rounds: number) {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	return hex(
		await crypto.subtle.deriveBits(
			{
				name: "PBKDF2",
				hash: "SHA-256",
				salt: encoder.encode(salt),
				iterations: rounds,
			},
			key,
			256,
		),
	);
}

export async function hashPassword(password: string) {
	const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
	return `pbkdf2$${iterations}$${salt}$${await derive(password, salt, iterations)}`;
}

/** Links created before 2.0 use an unsalted SHA-256. */
export const isLegacyHash = (stored: string) => !stored.startsWith("pbkdf2$");

export async function checkPassword(password: string, stored: string) {
	if (isLegacyHash(stored)) {
		const hash = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(password),
		);
		return timingSafeEqual(hex(hash), stored);
	}
	const [, rounds, salt, hash] = stored.split("$");
	return timingSafeEqual(await derive(password, salt, Number(rounds)), hash);
}
