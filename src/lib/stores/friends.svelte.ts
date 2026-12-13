import { apiClient, ApiError } from '$lib/api-client';
import {
	buildFriendNotices,
	getProfileDisplayName,
	keepSelection,
	linkFriendProfiles,
	unlinkFriendAccount,
	type FriendNotice
} from '$lib/domain/friends';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import {
	buildSelectedLibrarySets,
	combineFriendProfiles,
	getFriendStatus,
	hasLocalLinks,
	identityKey,
	toLibrarySnapshot,
	type FriendStatus
} from '$lib/domain/matching';
import type { AccountStore } from '$lib/platforms';
import { queryClient, queryKeys } from '$lib/query-client';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendLibrarySnapshot, FriendProfile, IdentityRef } from '$lib/types';

type LibraryRequest = {
	queryKey: readonly unknown[];
	fetch: () => Promise<{ games: Array<{ appId: number; name: string }>; isPrivate?: boolean }>;
	fallbackError: string;
	unauthorizedError?: string;
};

/** How to load the library behind one of a friend's accounts, or null when it can't be read. */
function libraryRequest(identity: IdentityRef): LibraryRequest | null {
	if (identity.platform === 'steam') {
		return {
			queryKey: queryKeys.steamFriendLibrary(identity.accountId),
			fetch: () => apiClient.steamLibrary(identity.accountId, { enrich: false }),
			fallbackError: 'Could not load Steam library.'
		};
	}
	if (identity.platform === 'epic' && identity.qcoopUserId) {
		const userId = identity.qcoopUserId;
		return {
			queryKey: queryKeys.epicFriendLibrary(userId),
			fetch: () => apiClient.epicFriendLibrary(userId),
			fallbackError: 'Could not load Epic friend library.',
			unauthorizedError: 'Sync your Epic Games account first to compare Epic friend libraries.'
		};
	}
	return null;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
	const next = { ...record };
	delete next[key];
	return next;
}

/** The player's friends from every store, the party picked from them and their libraries. */
class FriendsStore {
	/** One list for Steam and Epic friends, with linked accounts shown as one friend. */
	friends = $state<FriendProfile[]>([]);
	identityLibraries = $state<Record<string, FriendLibrarySnapshot>>({});
	loadingFriendIds = $state<Record<string, boolean>>({});
	friendNotices = $state<Record<string, string>>({});
	mergeNotice = $state<string | null>(null);

	private incoming: Record<AccountStore, FriendProfile[]> = { steam: [], epic: [] };

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.friends = [];
		this.incoming = { steam: [], epic: [] };
		this.identityLibraries = {};
		this.loadingFriendIds = {};
		this.friendNotices = {};
		this.mergeNotice = null;
	}

	selectedProfiles = $derived(this.friends.filter((friend) => friend.selected));

	selectedLibrarySets = $derived(
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries)
	);

	/** Status of every friend, keyed by profileId; private and unlinked friends don't narrow the shared games. */
	friendStatuses = $derived(
		new Map<string, FriendStatus>(
			this.friends.map((profile) => [
				profile.profileId,
				getFriendStatus(profile, this.identityLibraries, this.loadingFriendIds)
			])
		)
	);

	isLoadingAnySelectedFriend = $derived(
		this.selectedProfiles.some((profile) =>
			profile.identities.some((id) => Boolean(this.loadingFriendIds[identityKey(id)]))
		)
	);

	selectedFriendNotices = $derived<FriendNotice[]>(
		buildFriendNotices(this.selectedProfiles, this.friendStatuses, this.friendNotices)
	);

	/** Replaces the friends one store returned and rebuilds the combined list. */
	setStoreFriends(store: AccountStore, profiles: FriendProfile[]): void {
		this.incoming = { ...this.incoming, [store]: profiles };
		// Links made by hand; accounts that are no longer loaded are skipped when combining.
		const restoredGroups = loadLocalState().mergedFriendGroups;
		// Keep the party picked so far as providers arrive and reload.
		this.friends = keepSelection(
			this.friends,
			combineFriendProfiles(restoredGroups, [...this.incoming.steam, ...this.incoming.epic])
		);
		for (const profile of this.friends) {
			if (profile.selected) void this.ensureFriendLibrariesLoaded(profile);
		}
	}

	hasStoreFriends(store: AccountStore): boolean {
		return this.incoming[store].length > 0;
	}

	/** Drops the loaded friend libraries, of one store or of all, so they load again. */
	forgetLibraries(store?: AccountStore): void {
		if (!store) {
			this.identityLibraries = {};
			this.friendNotices = {};
			return;
		}
		this.identityLibraries = Object.fromEntries(
			Object.entries(this.identityLibraries).filter(([key]) => !key.startsWith(`${store}:`))
		);
	}

	toggleFriend(profileId: string): void {
		let selectedProfile: FriendProfile | null = null;
		this.friends = this.friends.map((profile) => {
			if (profile.profileId !== profileId) return profile;
			const next = { ...profile, selected: !profile.selected };
			if (next.selected) selectedProfile = next;
			return next;
		});

		if (selectedProfile) {
			void this.ensureFriendLibrariesLoaded(selectedProfile);
		}
	}

	clearSelectedFriends(): void {
		this.friends = this.friends.map((profile) =>
			profile.selected ? { ...profile, selected: false } : profile
		);
	}

	async ensureFriendLibrariesLoaded(profile: FriendProfile): Promise<void> {
		await Promise.all(profile.identities.map((identity) => this.loadIdentityLibrary(identity)));
	}

	private async loadIdentityLibrary(identity: IdentityRef): Promise<void> {
		const key = identityKey(identity);
		if (this.identityLibraries[key] || this.loadingFriendIds[key]) return;
		const request = libraryRequest(identity);
		if (!request) return;

		this.loadingFriendIds = { ...this.loadingFriendIds, [key]: true };
		try {
			const res = await queryClient.fetchQuery({
				queryKey: request.queryKey,
				queryFn: request.fetch,
				staleTime: 10 * 60_000
			});
			const snapshot = toLibrarySnapshot(res.games);
			if (res.isPrivate) {
				snapshot.isPrivate = true;
				this.markIdentityPrivate(key);
			}
			if (this.friendNotices[key]) this.friendNotices = without(this.friendNotices, key);
			this.identityLibraries = { ...this.identityLibraries, [key]: snapshot };
		} catch (err: unknown) {
			const message =
				request.unauthorizedError && err instanceof ApiError && err.status === 401
					? request.unauthorizedError
					: err instanceof Error
						? err.message
						: request.fallbackError;
			this.friendNotices = { ...this.friendNotices, [key]: message };
		} finally {
			this.loadingFriendIds = without(this.loadingFriendIds, key);
		}
	}

	private markIdentityPrivate(targetKey: string): void {
		this.friends = this.friends.map((profile) => {
			if (!profile.identities.some((id) => identityKey(id) === targetKey)) return profile;
			return {
				...profile,
				identities: profile.identities.map((id) =>
					identityKey(id) === targetKey ? { ...id, isPrivate: true } : id
				)
			};
		});
	}

	/** Links the accounts of the source friends to the target friend, so they count as one player. */
	linkAccounts(targetProfileId: string, sourceProfileIds: string[]): boolean {
		const result = linkFriendProfiles(this.friends, targetProfileId, sourceProfileIds);
		if (!result.ok) {
			if (result.reason) this.mergeNotice = result.reason;
			return false;
		}
		this.friends = result.friends;
		this.persistMergedGroups();
		this.mergeNotice = `Linked ${result.linked} ${result.linked === 1 ? 'account' : 'accounts'} to ${getProfileDisplayName(result.merged)}.`;
		if (result.merged.selected) void this.ensureFriendLibrariesLoaded(result.merged);
		return true;
	}

	/** Splits one account the player linked by hand back into its own friend. */
	unlinkAccount(profileId: string, accountKey: string): void {
		const result = unlinkFriendAccount(this.friends, profileId, accountKey);
		if (!result) return;
		this.friends = result.friends;
		this.persistMergedGroups();
		this.mergeNotice = `Unlinked ${result.account.displayName} from ${getProfileDisplayName(result.kept)}.`;
	}

	clearMergeNotice(): void {
		this.mergeNotice = null;
	}

	private persistMergedGroups(): void {
		// Account links are rebuilt from QuickCoop accounts on every load; only manual links are kept.
		const mergedFriendGroups: MergedFriendGroup[] = this.friends
			.filter((profile) => hasLocalLinks(profile))
			.map((profile) => ({ profileId: profile.profileId, identities: profile.identities }));
		saveLocalState({ mergedFriendGroups });
	}
}

export const friendsStore = new FriendsStore();
