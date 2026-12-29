import { browser } from '$app/environment';
import { api, unwrap } from '$lib/api-client';
import { queryClient, reactiveQuery } from '$lib/query-client.svelte';
import type { GameCard } from '$lib/types';

/** The stores whose games come without a rating of their own. */
type UnratedStore = 'steam' | 'epic';

/** At most this many requests in a row, each one looking up a few games. */
const MAX_ROUNDS = 30;

function ratingsQuery(provider: UnratedStore, games: () => GameCard[]) {
	return reactiveQuery<Record<string, number>>(() => {
		const storeGameIds = [
			...new Set(
				games().flatMap((game) =>
					game.platform === provider && game.rating === null ? [game.storeGameId] : []
				)
			)
		].toSorted();
		const queryKey = ['catalog', 'ratings', provider, storeGameIds];
		return {
			queryKey,
			queryFn: async () => {
				let ratings: Record<string, number> = {};
				for (let round = 0; round < MAX_ROUNDS; round += 1) {
					const res = await unwrap(api.catalog.ratings.$post({ json: { provider, storeGameIds } }));
					ratings = res.ratings;
					if (res.pending === 0) break;
					// What is known so far shows while the rest is looked up.
					queryClient.setQueryData(queryKey, ratings);
				}
				return ratings;
			},
			staleTime: 60 * 60_000,
			retry: false,
			enabled: browser && storeGameIds.length > 0
		};
	});
}

/** The same games, with the ratings the server looks up for those that came without one. */
export function ratedGames(games: () => GameCard[]): { readonly current: GameCard[] } {
	const queries = { steam: ratingsQuery('steam', games), epic: ratingsQuery('epic', games) };
	return {
		get current() {
			const found = { steam: queries.steam.current.data, epic: queries.epic.current.data };
			return games().map((game) => {
				if (game.rating !== null || (game.platform !== 'steam' && game.platform !== 'epic')) {
					return game;
				}
				const rating = found[game.platform]?.[game.storeGameId];
				return rating === undefined ? game : { ...game, rating };
			});
		}
	};
}
