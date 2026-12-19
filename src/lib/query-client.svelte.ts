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

export const queryKeys = {
	trending: ['trending'] as const,
	gamepass: ['gamepass'] as const,
	steamLibrary: (steamId: string) => ['steam', 'library', steamId] as const,
	steamFriendLibrary: (steamId: string) => ['steam', 'friend-library', steamId] as const,
	steamFriends: (steamId: string) => ['steam', 'friends', steamId] as const,
	friendSteamFamily: (userId: string) => ['steam', 'family', userId] as const,
	epicLibrary: (accountId: string) => ['epic', 'library', accountId] as const,
	epicFriends: (accountId: string) => ['epic', 'friends', accountId] as const,
	epicFriendLibrary: (userId: string) => ['epic', 'friend-library', userId] as const,
	secondEpicLibrary: (id: string, syncedAt: number) =>
		['epic', 'second-library', id, syncedAt] as const,
	friendSecondAccounts: (userId: string) => ['second-accounts', 'of', userId] as const,
	requirements: (storeGameId: string) => ['requirements', storeGameId] as const,
	recommendations: (tags: string[]) =>
		['catalog', 'recommendations', [...tags].toSorted().join(',')] as const
};

type ObserverOptions<T> = QueryObserverOptions<T, Error, T, T, QueryKey>;

/**
 * A query for code outside components, such as stores. `current` is the result for the options
 * `options` returns now; the query fetches and follows changes only while an effect reads it.
 */
export function reactiveQuery<T>(options: () => ObserverOptions<T>): {
	readonly current: QueryObserverResult<T, Error>;
} {
	const resolve = () => queryClient.defaultQueryOptions(options());
	const observer = new QueryObserver<T, Error, T, T, QueryKey>(queryClient, untrack(resolve));
	const subscribe = createSubscriber((update) =>
		$effect.root(() => {
			// Options from when the store was built may be stale; apply the current ones before fetching.
			observer.setOptions(untrack(resolve));
			const unsubscribe = observer.subscribe(update);
			$effect.pre(() => observer.setOptions(resolve()));
			return unsubscribe;
		})
	);
	return {
		get current() {
			subscribe();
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
	const subscribe = createSubscriber((update) =>
		$effect.root(() => {
			observer.setQueries(untrack(resolve));
			const unsubscribe = observer.subscribe(update);
			$effect.pre(() => observer.setQueries(resolve()));
			return unsubscribe;
		})
	);
	return {
		get current() {
			subscribe();
			const [results] = observer.getOptimisticResult(resolve(), undefined);
			return results as QueryObserverResult<T, Error>[];
		}
	};
}
