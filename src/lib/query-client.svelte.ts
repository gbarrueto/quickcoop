import { browser } from '$app/environment';
import {
	QueriesObserver,
	QueryClient,
	QueryObserver,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { createSubscriber } from 'svelte/reactivity';
import {
	createIndexedDbStorage,
	createPersistenceChannel,
	createQueryPersistence
} from '$lib/query-persistence';

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			enabled: browser,
			staleTime: 5 * 60_000,
			gcTime: 30 * 60_000,
			retry: 1,
			refetchOnWindowFocus: false
		}
	}
});

export const libraryPersistence = createQueryPersistence(queryClient, {
	storage: browser ? createIndexedDbStorage() : null,
	channel: browser ? createPersistenceChannel() : null
});

export const queryKeys = {
	steamLibrary: (steamId: string) => ['steam', 'library', steamId] as const
};

type ObserverOptions<T> = QueryObserverOptions<T, Error, T, T, QueryKey>;

/**
 * Schedules `apply` once per round of reads. Whoever reads a result also depends on its options, so
 * a change always causes a new read. An effect created here instead can miss the change, because it
 * would be created while a derived is evaluated; applying during the read could write state in it.
 */
function followOptions(apply: () => void): () => void {
	let scheduled = false;
	return () => {
		if (scheduled) return;
		scheduled = true;
		queueMicrotask(() => {
			scheduled = false;
			apply();
		});
	};
}

/**
 * A query for code outside components, such as stores. `current` is the result for the options
 * `options` returns now; the query fetches and follows changes only while an effect reads it.
 */
export function reactiveQuery<T>(options: () => ObserverOptions<T>): {
	readonly current: QueryObserverResult<T, Error>;
} {
	const resolve = () => queryClient.defaultQueryOptions(options());
	const observer = new QueryObserver<T, Error, T, T, QueryKey>(queryClient, untrack(resolve));
	const applyOptions = () => observer.setOptions(untrack(resolve));
	const follow = followOptions(applyOptions);
	const subscribe = createSubscriber((update) => {
		// Options from when the store was built may be stale; apply the current ones before fetching.
		applyOptions();
		return observer.subscribe(update);
	});
	return {
		get current() {
			subscribe();
			follow();
			return observer.getOptimisticResult(resolve());
		}
	};
}

/** Like `reactiveQuery`, for a list of queries that changes, such as one per selected friend. */
export function reactiveQueries<T>(options: () => ObserverOptions<T>[]): {
	readonly current: QueryObserverResult<T, Error>[];
} {
	// QueriesObserver takes options of mixed data types; every query here returns T.
	const resolve = () =>
		options().map((opts) =>
			queryClient.defaultQueryOptions(opts)
		) as unknown as QueryObserverOptions[];
	const observer = new QueriesObserver<QueryObserverResult<T, Error>[]>(
		queryClient,
		untrack(resolve)
	);
	const applyOptions = () => observer.setQueries(untrack(resolve));
	const follow = followOptions(applyOptions);
	const subscribe = createSubscriber((update) => {
		// Options from when the store was built may be stale; apply the current ones before fetching.
		applyOptions();
		return observer.subscribe(update);
	});
	return {
		get current() {
			subscribe();
			follow();
			const [results] = observer.getOptimisticResult(resolve(), undefined);
			return results as QueryObserverResult<T, Error>[];
		}
	};
}

/** Projects parallel query items and results into a record, skipping undefined projections. */
export function mapQueryResults<K, T, R>(
	items: K[],
	results: QueryObserverResult<T, Error>[],
	keyOf: (item: K) => string,
	project: (result: QueryObserverResult<T, Error>, item: K) => R | undefined
): Record<string, R> {
	const map: Record<string, R> = {};
	for (let i = 0; i < items.length; i++) {
		const res = results[i];
		if (!res) continue;
		const value = project(res, items[i]);
		if (value !== undefined) map[keyOf(items[i])] = value;
	}
	return map;
}
