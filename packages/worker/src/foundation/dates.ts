/** Dates are strings in JSON, and R2 only accepts Date objects. */
export function parseMetadata(metadata?: Record<string, unknown>) {
	if (typeof metadata?.cacheExpiry !== "string") return metadata;
	const { cacheExpiry, ...rest } = metadata;
	const date = new Date(cacheExpiry);
	return Number.isNaN(date.getTime()) ? rest : { ...rest, cacheExpiry: date };
}

export function getCurrentTimestampMilliseconds(): number {
	return Math.floor(Date.now());
}
