export function parseCapacityGb(value: string): number | undefined {
	const match = value.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
	if (!match) return undefined;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return undefined;
	const unit = match[2].toUpperCase();
	if (unit === 'TB') return Math.round(amount * 1024);
	if (unit === 'MB') return Math.max(1, Math.round((amount / 1024) * 10) / 10);
	return Math.round(amount * 10) / 10;
}

export async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	const results = Array.from<R>({ length: items.length });
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const idx = nextIndex++;
			results[idx] = await mapper(items[idx], idx);
		}
	}

	const workerCount = Math.min(Math.max(1, concurrency), items.length);
	const workers = Array.from({ length: workerCount }, () => worker());
	await Promise.all(workers);
	return results;
}
