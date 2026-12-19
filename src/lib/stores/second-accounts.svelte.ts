import { browser } from '$app/environment';
import { apiClient, type SecondAccount } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
import type { AccountStore } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys, reactiveQueries, reactiveQuery } from '$lib/query-client.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard } from '$lib/types';

type AccountLibrary = GameCard[] | null;

const secondAccountsKey = (userId: string) => ['second-accounts', 'list', userId] as const;

class SecondAccountsStore {
	#accountsQuery = reactiveQuery<SecondAccount[]>(() => {
		const userId = sessionStore.user?.id ?? null;
		return {
			queryKey: secondAccountsKey(userId ?? ''),
			queryFn: async () => (await apiClient.secondAccounts()).accounts,
			enabled: browser && Boolean(userId)
		};
	});

	accounts = $derived(sessionStore.user ? (this.#accountsQuery.current.data ?? []) : []);
	loadingList = $derived(Boolean(sessionStore.user && this.#accountsQuery.current.isLoading));

	#libraryQueries = reactiveQueries<
		Awaited<ReturnType<typeof apiClient.steamLibrary>> | { games: GameCard[] }
	>(() =>
		this.accounts.map((account) =>
			account.store === 'steam'
				? {
						queryKey: queryKeys.steamLibrary(account.accountId),
						queryFn: () => apiClient.steamLibrary(account.accountId),
						staleTime: 10 * 60_000,
						enabled: browser
					}
				: {
						queryKey: queryKeys.secondEpicLibrary(account.id, account.lastSyncedAt),
						queryFn: () => apiClient.secondEpicLibrary(account.id),
						staleTime: 10 * 60_000,
						enabled: browser
					}
		)
	);

	/** Id of the account being removed or added ('steam' or 'epic' while adding). */
	busy = $state<string | null>(null);
	private actionError = $state<string | null>(null);
	/** The account the player just added or updated, to confirm it under its store. */
	lastAdded = $state<{ id: string; updated: boolean } | null>(null);
	private seq = 0;
	private steamPopup: RunningAuthPopup<true> | null = null;

	get error(): string | null {
		return (
			this.actionError ??
			(sessionStore.user && this.#accountsQuery.current.error
				? errorMessage(this.#accountsQuery.current.error, m.store_err_second_load())
				: null)
		);
	}

	set error(value: string | null) {
		this.actionError = value;
	}

	libraries = $derived.by<Record<string, AccountLibrary>>(() => {
		const accounts = this.accounts;
		const results = this.#libraryQueries.current;
		const map: Record<string, AccountLibrary> = {};
		accounts.forEach((account, i) => {
			const res = results[i];
			const data = res?.data;
			if (data) {
				map[account.id] = 'isPrivate' in data && data.isPrivate ? null : data.games;
			} else if (res?.isError) {
				map[account.id] = [];
			}
		});
		return map;
	});

	loadingLibraries = $derived.by<Record<string, boolean>>(() => {
		const accounts = this.accounts;
		const results = this.#libraryQueries.current;
		const map: Record<string, boolean> = {};
		accounts.forEach((account, i) => {
			if (results[i]?.isLoading) map[account.id] = true;
		});
		return map;
	});

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.seq += 1;
			this.busy = null;
			this.actionError = null;
			this.lastAdded = null;
			this.steamPopup?.cancel(true);
			this.steamPopup = null;
			queryClient.removeQueries({ queryKey: ['second-accounts', 'list'] });
		});
	}

	/** The player's second accounts of one store, oldest first. */
	of(store: AccountStore): SecondAccount[] {
		return this.accounts.filter((account) => account.store === store);
	}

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

	privateAccounts = $derived(
		this.accounts.filter(
			(account) => account.store === 'steam' && this.libraries[account.id] === null
		)
	);

	isLoadingGames = $derived(this.#libraryQueries.current.some((res) => res.isLoading));

	/**
	 * Opens Steam's sign-in in a popup and resolves once Steam answers or the popup closes.
	 */
	addSteam(): Promise<{ added: boolean; error: string | null }> {
		const seq = this.seq;
		this.actionError = null;
		this.lastAdded = null;
		this.busy = 'steam';
		const before = new Set(this.of('steam').map((a) => a.id));
		const popup = runAuthPopup<true>(
			'/api/secondary-accounts/steam/login',
			'steam-second-popup',
			(msg) => {
				if (msg.type === 'steam-second-success') return { ok: true, value: true };
				if (msg.type === 'steam-second-error') {
					return { ok: false, fallback: m.store_err_second_add_steam() };
				}
				return null;
			}
		);
		this.steamPopup = popup;
		return popup.done.then(async (result) => {
			if (seq !== this.seq) return { added: false, error: null };
			this.steamPopup = null;
			if (!result.ok && result.error !== null) {
				this.busy = null;
				this.actionError = result.error;
				return { added: false, error: result.error };
			}
			try {
				// Re-read the list: Steam may have added the account even if no message reached this page.
				const accounts = await this.refresh(seq);
				if (seq !== this.seq) return { added: false, error: null };
				const added = accounts.find((a) => a.store === 'steam' && !before.has(a.id));
				if (added) this.lastAdded = { id: added.id, updated: false };
				return { added: Boolean(added), error: null };
			} catch (err: unknown) {
				if (seq !== this.seq) return { added: false, error: null };
				const error = errorMessage(err, m.store_err_second_load());
				this.actionError = error;
				return { added: false, error };
			} finally {
				if (seq === this.seq) this.busy = null;
			}
		});
	}

	/** Adds or updates a second Epic account with a code from Epic's sign-in. Returns a notice. */
	async addEpic(authorizationCode: string): Promise<string> {
		const seq = this.seq;
		this.actionError = null;
		this.lastAdded = null;
		this.busy = 'epic';
		try {
			const { account, gamesCount } = await apiClient.addEpicSecondAccount(authorizationCode);
			const updated = this.accounts.some((a) => a.id === account.id);
			await this.refresh(seq);
			if (seq === this.seq) this.lastAdded = { id: account.id, updated };
			return m.store_second_epic_added({
				count: gamesCount,
				name: account.displayName ?? m.store_second_epic_fallback_name()
			});
		} finally {
			if (seq === this.seq) this.busy = null;
		}
	}

	async remove(id: string): Promise<void> {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		this.actionError = null;
		this.lastAdded = null;
		this.busy = id;
		try {
			await apiClient.removeSecondAccount(id);
			const next = this.accounts.filter((a) => a.id !== id);
			queryClient.setQueryData(secondAccountsKey(userId), next);
		} catch (err: unknown) {
			this.actionError = errorMessage(err, m.store_err_second_remove());
		} finally {
			this.busy = null;
		}
	}

	private async refresh(seq: number): Promise<SecondAccount[]> {
		const userId = sessionStore.user?.id;
		const { accounts } = await apiClient.secondAccounts();
		if (userId && seq === this.seq) {
			queryClient.setQueryData(secondAccountsKey(userId), accounts);
		}
		return accounts;
	}
}

export const secondAccountsStore = new SecondAccountsStore();
