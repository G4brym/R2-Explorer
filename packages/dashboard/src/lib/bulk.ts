import { api } from "boot/axios";
import { messageOf, statusOf } from "src/appUtils";
import { feedback } from "./feedback";

/**
 * Runs a few at a time, in order. Stops at the first error, after finishing
 * what was already running.
 */
export async function pool<T>(
	items: T[],
	work: (item: T) => Promise<unknown>,
	size = 4,
) {
	const queue = [...items];
	const worker = async () => {
		for (let item = queue.shift(); item !== undefined; item = queue.shift())
			try {
				await work(item);
			} catch (error) {
				queue.length = 0;
				throw error;
			}
	};
	const results = await Promise.allSettled(
		Array.from({ length: size }, worker),
	);
	for (const result of results)
		if (result.status === "rejected") throw result.reason;
}

/** Brings files back from the recycle bin. */
export async function restoreFiles(bucket: string, ids: string[]) {
	let conflicts = 0;
	try {
		await pool(ids, (id) =>
			api.post(`/buckets/${bucket}/trash`, { id }).catch((error) => {
				if (statusOf(error) !== 409) throw error;
				conflicts++;
			}),
		);
	} catch (error) {
		feedback.notify({
			type: "negative",
			message: `Restore failed: ${messageOf(error)}`,
		});
		return;
	}
	const restored = ids.length - conflicts;
	feedback.notify(
		conflicts
			? {
					type: "negative",
					message: `Name conflict: ${conflicts} not restored`,
					caption: "There is already a file with the same name",
				}
			: { message: restored === 1 ? "Restored" : `${restored} items restored` },
	);
}
