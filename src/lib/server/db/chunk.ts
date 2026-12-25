export function chunk<T>(items: T[], size = 200): T[][] {
	const batches: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		batches.push(items.slice(i, i + size));
	}
	return batches;
}

export function isUniqueConstraintError(err: unknown, indexName: string): boolean {
	if (!err || typeof err !== 'object') return false;
	const msg = [
		(err as { message?: string }).message,
		(err as { cause?: { message?: string } }).cause?.message
	]
		.filter(Boolean)
		.join(' ');
	return new RegExp(`unique constraint|${indexName}`, 'i').test(msg);
}
