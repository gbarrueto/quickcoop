import { untrack } from 'svelte';
import { apiClient, type SecondAccount } from '$lib/api-client';
import { translateApiError, type ErrorParams } from '$lib/api-errors';
import { listenForPopupAnswers, openAuthPopup, type AuthPopup } from '$lib/auth-popup';
import { identityKey } from '$lib/domain/matching';
import { MAX_SECONDARY_ACCOUNTS, type AccountStore } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys } from '$lib/query-client.svelte';
import { friendsStore } from '$lib/stores/friends.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard } from '$lib/types';

/** A second account's games: the list, or null when Steam keeps them private. */
type AccountLibrary = GameCard[] | null;

/**
 * The signed-in player's second accounts and their games.
 */
class SecondAccountsStore {
	accounts = $state<SecondAccount[]>([]);
	loadingList = $state(false);
	/** Id of the account being removed or added ('steam' or 'epic' while adding). */
	busy = $state<string | null>(null);
	error = $state<string | null>(null);
	/** The account the player just added or updated, to confirm it under its store. */
	lastAdded = $state<{ id: string; updated: boolean } | null>(null);
	/** Games of each second account, by account id. */
	libraries = $state<Record<string, AccountLibrary>>({});
	loadingLibraries = $state<Record<string, boolean>>({});

	private loadedFor: string | null = null;
	/** Bumped to drop answers that a sign-out or a newer load replaced. */
	private seq = 0;
	private steamPopup: AuthPopup | null = null;

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
		gameVisibilityStore.onServerChange(() => void this.load(this.loadedFor));
	}

	reset(): void {
		this.seq += 1;
		this.accounts = [];
		this.loadingList = false;
		this.busy = null;
		this.error = null;
		this.lastAdded = null;
		this.libraries = {};
		this.loadingLibraries = {};
		this.loadedFor = null;
		this.steamPopup?.close();
		this.steamPopup = null;
		friendsStore.setOwnAccounts([]);
	}

	/** The player's second accounts of one store, oldest first. */
	of(store: AccountStore): SecondAccount[] {
		return this.accounts.filter((account) => account.store === store);
	}

	canAdd(store: AccountStore): boolean {
		return this.of(store).length < MAX_SECONDARY_ACCOUNTS;
	}

	/** Games of the second accounts of each store, to add to the player's own. */
	games = $derived.by<Record<AccountStore, GameCard[]>>(() => {
		const games: Record<AccountStore, GameCard[]> = { steam: [], epic: [] };
		for (const account of this.accounts) {
			games[account.store].push(...(this.libraries[account.id] ?? []));
		}
		return games;
	});

	/** The name of the second account each game comes from, keyed by platform and app id. */
	sourceNames = $derived.by<Map<string, string>>(() => {
		const names = new Map<string, string>();
		for (const account of this.accounts) {
			const name = account.displayName ?? account.accountId;
			for (const game of this.libraries[account.id] ?? []) {
				const key = `${game.platform}:${game.appId}`;
				if (!names.has(key)) names.set(key, name);
			}
		}
		return names;
	});

	/** Second Steam accounts whose games Steam keeps private, so they add nothing. */
	privateAccounts = $derived(
		this.accounts.filter(
			(account) => account.store === 'steam' && this.libraries[account.id] === null
		)
	);

	isLoadingGames = $derived(Object.values(this.loadingLibraries).some(Boolean));

	/**
	 * Loads the second accounts when the signed-in user changes. Call it inside a page's
	 * `$effect`; it reads what should make it run again.
	 */
	followSession(): void {
		const userId = sessionStore.user?.id ?? null;
		untrack(() => {
			if (userId !== this.loadedFor) void this.load(userId);
		});
	}

	private async load(userId: string | null): Promise<void> {
		this.reset();
		this.loadedFor = userId;
		if (!userId) return;
		const seq = this.seq;
		this.loadingList = true;
		try {
			const { accounts } = await apiClient.secondAccounts();
			if (seq === this.seq) this.apply(accounts);
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, m.store_err_second_load());
		} finally {
			if (seq === this.seq) this.loadingList = false;
		}
	}

	private apply(accounts: SecondAccount[]): void {
		this.accounts = accounts;
		const ids = new Set(accounts.map((a) => a.id));
		this.libraries = Object.fromEntries(
			Object.entries(this.libraries).filter(([id]) => ids.has(id))
		);
		friendsStore.setOwnAccounts(
			accounts.map((a) => identityKey({ platform: a.store, accountId: a.accountId }))
		);
		for (const account of accounts) void this.loadLibrary(account);
	}

	private async loadLibrary(account: SecondAccount): Promise<void> {
		if (account.id in this.libraries || this.loadingLibraries[account.id]) return;
		const seq = this.seq;
		this.loadingLibraries = { ...this.loadingLibraries, [account.id]: true };
		try {
			let games: AccountLibrary;
			if (account.store === 'steam') {
				const res = await queryClient.fetchQuery({
					queryKey: queryKeys.steamLibrary(account.accountId),
					queryFn: () => apiClient.steamLibrary(account.accountId),
					staleTime: 10 * 60_000
				});
				games = res.isPrivate ? null : res.games;
			} else {
				const res = await queryClient.fetchQuery({
					queryKey: queryKeys.secondEpicLibrary(account.id, account.lastSyncedAt),
					queryFn: () => apiClient.secondEpicLibrary(account.id),
					staleTime: 10 * 60_000
				});
				games = res.games;
			}
			if (seq === this.seq) this.libraries = { ...this.libraries, [account.id]: games };
		} catch {
			// The account's games are a bonus; the player's other games still count.
			if (seq === this.seq) this.libraries = { ...this.libraries, [account.id]: [] };
		} finally {
			if (seq === this.seq) {
				const next = { ...this.loadingLibraries };
				delete next[account.id];
				this.loadingLibraries = next;
			}
		}
	}

	/**
	 * Opens Steam's sign-in in a popup. Steam answers for the account signed in on this browser,
	 * so the player signs in there with the other account. Resolves once Steam answered or the
	 * player closed the popup.
	 */
	addSteam(): Promise<{ added: boolean; error: string | null }> {
		this.error = null;
		this.lastAdded = null;
		this.busy = 'steam';
		const before = new Set(this.of('steam').map((a) => a.id));
		return new Promise((resolve) => {
			let done = false;
			let stopListening: (() => void) | null = null;
			const finish = (error: string | null, added = false) => {
				if (done) return;
				done = true;
				stopListening?.();
				this.steamPopup?.close();
				this.steamPopup = null;
				this.busy = null;
				this.error = error;
				resolve({ added, error });
			};
			// Reads the list again and confirms the Steam account that was not there before.
			const confirmNew = () =>
				this.refresh().then(
					(accounts) => {
						const added = accounts.find((a) => a.store === 'steam' && !before.has(a.id));
						if (added) this.lastAdded = { id: added.id, updated: false };
						finish(null, Boolean(added));
					},
					(err: unknown) => finish(messageOf(err, m.store_err_second_load()))
				);
			stopListening = listenForPopupAnswers((message) => {
				if (done) return;
				const data = message as {
					type?: string;
					error?: string;
					code?: string;
					params?: ErrorParams;
				} | null;
				if (data?.type === 'steam-second-success') {
					// The popup closes itself; wait for the new account instead of its closing.
					this.steamPopup?.stop();
					void confirmNew();
				} else if (data?.type === 'steam-second-error') {
					finish(
						translateApiError(data.code, data.error || m.store_err_second_add_steam(), data.params)
					);
				}
			});
			this.steamPopup = openAuthPopup(
				'/api/secondary-accounts/steam/login',
				'steam-second-popup',
				// No answer reached this page: Steam may still have added the account.
				() => void confirmNew()
			);
			if (!this.steamPopup) finish(m.steam_popup_blocked());
		});
	}

	/** Adds or updates a second Epic account with a code from Epic's sign-in. Returns a notice. */
	async addEpic(authorizationCode: string): Promise<string> {
		this.error = null;
		this.lastAdded = null;
		this.busy = 'epic';
		try {
			const { account, gamesCount } = await apiClient.addEpicSecondAccount(authorizationCode);
			const updated = this.accounts.some((a) => a.id === account.id);
			// Its games changed: drop the old list so the refreshed account loads the new one.
			const libraries = { ...this.libraries };
			delete libraries[account.id];
			this.libraries = libraries;
			await this.refresh();
			this.lastAdded = { id: account.id, updated };
			return m.store_second_epic_added({
				count: gamesCount,
				name: account.displayName ?? m.store_second_epic_fallback_name()
			});
		} finally {
			this.busy = null;
		}
	}

	async remove(id: string): Promise<void> {
		this.error = null;
		this.lastAdded = null;
		this.busy = id;
		try {
			await apiClient.removeSecondAccount(id);
			this.apply(this.accounts.filter((a) => a.id !== id));
		} catch (err: unknown) {
			this.error = messageOf(err, m.store_err_second_remove());
		} finally {
			this.busy = null;
		}
	}

	private async refresh(): Promise<SecondAccount[]> {
		const seq = this.seq;
		const { accounts } = await apiClient.secondAccounts();
		if (seq === this.seq) this.apply(accounts);
		return accounts;
	}
}

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const secondAccountsStore = new SecondAccountsStore();
