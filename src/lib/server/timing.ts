import type {
	Client,
	InArgs,
	InStatement,
	ResultSet,
	Transaction,
	TransactionMode
} from '@libsql/client';
import { AsyncLocalStorage } from 'node:async_hooks';

export type TimingMetric = 'session' | 'db' | 'provider';

type IntervalEntry = { start: number };

type Bucket = {
	count: number;
	completed: Array<[number, number]>;
	inFlight: Set<IntervalEntry>;
};

export type RequestTiming = {
	start: (metric: TimingMetric) => () => void;
	track: <T>(metric: TimingMetric, fn: () => Promise<T>) => Promise<T>;
	format: (options?: { streaming?: boolean }) => string;
	freeze: () => void;
};

const requestTimingStorage = new AsyncLocalStorage<RequestTiming>();

function emptyBucket(): Bucket {
	return { count: 0, completed: [], inFlight: new Set() };
}

function unionDuration(intervals: Array<[number, number]>): number {
	if (intervals.length === 0) return 0;
	const sorted = intervals.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
	let total = 0;
	let [curStart, curEnd] = sorted[0];
	for (let i = 1; i < sorted.length; i++) {
		const [start, end] = sorted[i];
		if (start <= curEnd) {
			if (end > curEnd) curEnd = end;
		} else {
			total += curEnd - curStart;
			curStart = start;
			curEnd = end;
		}
	}
	total += curEnd - curStart;
	return total;
}

function formatMs(ms: number): string {
	return (Number.isFinite(ms) && ms > 0 ? ms : 0).toFixed(1);
}

function bucketDuration(bucket: Bucket, now: number): number {
	if (bucket.inFlight.size === 0) return unionDuration(bucket.completed);
	const all: Array<[number, number]> = [...bucket.completed];
	for (const entry of bucket.inFlight) {
		all.push([entry.start, Math.max(entry.start, now)]);
	}
	return unionDuration(all);
}

function safeTrack<T>(
	timing: RequestTiming | undefined,
	metric: TimingMetric,
	fn: () => Promise<T>
): Promise<T> {
	if (!timing) return fn();
	let stop: (() => void) | undefined;
	try {
		stop = timing.start(metric);
	} catch {
		return fn();
	}
	let result: Promise<T>;
	try {
		result = fn();
	} catch (err) {
		try {
			stop();
		} catch {
			// Timing must never mask application errors.
		}
		throw err;
	}
	return Promise.resolve(result).finally(() => {
		try {
			stop?.();
		} catch {
			// Timing must never alter the settled outcome.
		}
	});
}

/** Per-request timing collector formatted as a W3C `Server-Timing` header. */
export function createRequestTiming(now: () => number = () => performance.now()): RequestTiming {
	const startedAt = now();
	const buckets: Record<TimingMetric, Bucket> = {
		session: emptyBucket(),
		db: emptyBucket(),
		provider: emptyBucket()
	};
	let frozen = false;

	const start = (metric: TimingMetric): (() => void) => {
		if (frozen) return () => {};
		const bucket = buckets[metric];
		const entry: IntervalEntry = { start: now() };
		bucket.count += 1;
		bucket.inFlight.add(entry);
		return () => {
			if (!bucket.inFlight.delete(entry) || frozen) return;
			const end = now();
			bucket.completed.push([entry.start, end >= entry.start ? end : entry.start]);
		};
	};

	const timing: RequestTiming = {
		start,
		track: <T>(metric: TimingMetric, fn: () => Promise<T>) => safeTrack(timing, metric, fn),
		format: (options) => {
			const end = now();
			const sessionMs = bucketDuration(buckets.session, end);
			const dbMs = bucketDuration(buckets.db, end);
			const providerMs = bucketDuration(buckets.provider, end);
			const totalMs = Math.max(0, end - startedAt);
			const totalSuffix = options?.streaming ? ';desc="stream"' : '';
			return [
				`session;dur=${formatMs(sessionMs)}`,
				`db;dur=${formatMs(dbMs)};desc="db (${buckets.db.count})"`,
				`provider;dur=${formatMs(providerMs)};desc="provider (${buckets.provider.count})"`,
				`total;dur=${formatMs(totalMs)}${totalSuffix}`
			].join(', ');
		},
		freeze: () => {
			frozen = true;
		}
	};

	return timing;
}

/** Runs `fn` with `timing` bound to the current async execution context. */
export function runWithRequestTiming<T>(timing: RequestTiming, fn: () => T): T {
	return requestTimingStorage.run(timing, fn);
}

function trackCurrent<T>(metric: TimingMetric, fn: () => Promise<T>): Promise<T> {
	return safeTrack(requestTimingStorage.getStore(), metric, fn);
}

function instrumentTransaction(tx: Transaction): Transaction {
	return {
		get closed() {
			return tx.closed;
		},
		execute(stmt) {
			return trackCurrent('db', () => tx.execute(stmt));
		},
		batch(stmts) {
			return trackCurrent('db', () => tx.batch(stmts));
		},
		executeMultiple(sql) {
			return trackCurrent('db', () => tx.executeMultiple(sql));
		},
		commit() {
			return trackCurrent('db', () => tx.commit());
		},
		rollback() {
			return trackCurrent('db', () => tx.rollback());
		},
		close() {
			tx.close();
		}
	};
}

/** Wraps a libSQL client so every async database call records into the active request timing. */
export function instrumentClient(client: Client): Client {
	return {
		get closed() {
			return client.closed;
		},
		get protocol() {
			return client.protocol;
		},
		execute(stmtOrSql: InStatement, args?: InArgs): Promise<ResultSet> {
			return trackCurrent('db', () =>
				typeof stmtOrSql === 'string' && args !== undefined
					? client.execute(stmtOrSql, args)
					: client.execute(stmtOrSql)
			);
		},
		batch(stmts, mode) {
			return trackCurrent('db', () =>
				mode === undefined ? client.batch(stmts) : client.batch(stmts, mode)
			);
		},
		migrate(stmts) {
			return trackCurrent('db', () => client.migrate(stmts));
		},
		async transaction(mode?: TransactionMode): Promise<Transaction> {
			const tx = await trackCurrent('db', () =>
				mode === undefined ? client.transaction() : client.transaction(mode)
			);
			return instrumentTransaction(tx);
		},
		executeMultiple(sql) {
			return trackCurrent('db', () => client.executeMultiple(sql));
		},
		sync() {
			return trackCurrent('db', () => client.sync());
		},
		close() {
			client.close();
		},
		reconnect() {
			client.reconnect();
		}
	};
}

/** Wraps `fetch` so every external call records into the active request's `provider` timing. */
export function instrumentFetch(baseFetch: typeof fetch): typeof fetch {
	return ((input, init) => trackCurrent('provider', () => baseFetch(input, init))) as typeof fetch;
}
