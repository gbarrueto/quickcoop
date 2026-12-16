import { browser } from '$app/environment';
import { QueryClient } from '@tanstack/svelte-query';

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
