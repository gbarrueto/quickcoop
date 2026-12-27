import { browser } from '$app/environment';
import { tick } from 'svelte';
import { api, steamLibrary, unwrap, type SecondAccount } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
import type { ConnectorSessionFailure } from '$lib/qcoop-connector';
import type { AccountStore } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import {
	libraryPersistence,
	mapQueryResults,
	queryClient,
	queryKeys,
	reactiveQueries,
	reactiveQuery
} from '$lib/query-client.svelte';
import { ownLibraryMeta } from '$lib/query-persistence';
import { sessionStore } from '$lib/stores/session.svelte';
import {
	connectorFailureMessage,
	steamCredential,
	steamReadErrorMessage,
	type SteamAccountToConfirm,
	type SteamReadInput
} from '$lib/steam-session';
import type { GameCard } from '$lib/types';

type AccountLibrary = GameCard[] | null;

/** What the last read of a second Steam account saw; `hidden` when Steam keeps it private. */
type SecondSteamStatus = { hidden: true } | { hidden: false; games: number; at: number };

type SecondSteamReadResult =
	| { ok: true; id: string; gamesCount: number }
	| { ok: false; error: string }
	| { ok: false; confirm: SteamAccountToConfirm };

const secondAccountsKey = (userId: string) => ['second-accounts', 'list', userId] as const;

class SecondAccountsStore {
	#accountsQuery = reactiveQuery<SecondAccount[]>(() => {
		const userId = sessionStore.user?.id ?? null;
		return {
			queryKey: secondAccountsKey(userId ?? ''),
			queryFn: async () => (await unwrap(api['secondary-accounts'].$get())).accounts,
			enabled: browser && Boolean(userId)
		};
	});

	accounts = $derived(sessionStore.user ? (this.#accountsQuery.current.data ?? []) : []);
	loadingList = $derived(Boolean(sessionStore.user && this.#accountsQuery.current.isLoading));

	#libraryQueries = reactiveQueries<
		Awaited<ReturnType<typeof steamLibrary>> | { games: GameCard[] }
	>(() =>
		this.accounts.map((account) =>
			account.store === 'steam'
				? {
						queryKey: queryKeys.steamLibrary(account.accountId),
						queryFn: () => steamLibrary(account.accountId),
						staleTime: 10 * 60_000,
						enabled: browser,
						meta: ownLibraryMeta('second-steam')
					}
				: {
						queryKey: ['epic', 'second-library', account.id, account.lastSyncedAt],
						queryFn: () =>
							unwrap(
								api['secondary-accounts'][':id'].library.$get({
									param: { id: encodeURIComponent(account.id) }
								})
							) as Promise<{ games: GameCard[] }>,
						staleTime: 10 * 60_000,
						enabled: browser,
						meta: ownLibraryMeta('second-epic')
					}
		)
	);

	/** Id of the account being removed, or 'epic' while adding one. */
	busy = $state<string | null>(null);
	private actionError = $state<string | null>(null);
	/** The Epic account the player just added or updated, to confirm it under its store. */
	lastAdded = $state<{ id: string; updated: boolean } | null>(null);
	private seq = 0;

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

	libraries = $derived<Record<string, AccountLibrary>>(
		mapQueryResults(
			this.accounts,
			this.#libraryQueries.current,
			(a) => a.id,
			(res) =>
				res.data
					? 'isPrivate' in res.data && res.data.isPrivate
						? null
						: res.data.games
					: res.isError
						? []
						: undefined
		)
	);

	loadingLibraries = $derived<Record<string, boolean>>(
		mapQueryResults(
			this.accounts,
			this.#libraryQueries.current,
			(a) => a.id,
			(res) => (res.isLoading ? true : undefined)
		)
	);

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.seq += 1;
			this.busy = null;
			this.actionError = null;
			this.lastAdded = null;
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

	isLoadingGames = $derived(this.#libraryQueries.current.some((res) => res.isLoading));

	/** What is known of a second Steam account's games, or null while they load or after an error. */
	steamStatus(account: SecondAccount): SecondSteamStatus | null {
		if (account.steamReadAt !== null) {
			return { hidden: false, games: account.gamesCount ?? 0, at: account.steamReadAt };
		}
		const query = this.#libraryQueries.current[this.accounts.findIndex((a) => a.id === account.id)];
		const library = this.libraries[account.id];
		if (!query?.data || library === undefined) return null;
		if (library === null) return { hidden: true };
		return { hidden: false, games: library.length, at: query.dataUpdatedAt };
	}

	/** Opens Steam's sign-in in a popup; `finishSteamSignIn` takes its answer. */
	openSteamSignIn(): RunningAuthPopup<string> {
		this.actionError = null;
		return runAuthPopup<string>(
			'/api/secondary-accounts/steam/login',
			'steam-second-popup',
			(msg) => {
				if (msg.type === 'steam-second-success' && typeof msg.accountId === 'string') {
					return { ok: true, value: msg.accountId };
				}
				if (msg.type === 'steam-second-error') {
					return { ok: false, fallback: m.store_err_second_add_steam() };
				}
				return null;
			}
		);
	}

	/**
	 * The account a Steam sign-in added. With a null `steamId` the popup gave no answer, and the
	 * account may still have been added.
	 */
	async finishSteamSignIn(steamId: string | null): Promise<SecondAccount | null> {
		const before = new Set(this.accounts.map((a) => a.id));
		const accounts = await this.refresh(this.seq);
		return (
			accounts.find(
				(a) => a.store === 'steam' && (steamId ? a.accountId === steamId : !before.has(a.id))
			) ?? null
		);
	}

	/**
	 * Reads a second account's games with its Steam session. Without an `account` it adds the
	 * session's one, and returns it first to be confirmed unless `confirmed`.
	 */
	async readSteam(
		input: SteamReadInput,
		account: SecondAccount | null,
		confirmed: boolean
	): Promise<SecondSteamReadResult> {
		const seq = this.seq;
		const session = await steamCredential(input, account?.accountId ?? null);
		if (!session.ok) return { ok: false, error: this.sessionFailure(session.reason, account) };
		const { credential } = session;
		try {
			if (!account && !confirmed) {
				const found = await unwrap(
					api['secondary-accounts'].steam.account.$post({ json: credential })
				);
				return { ok: false, confirm: { ...found, credential } };
			}
			const read = await unwrap(
				api['secondary-accounts'].steam.$post({
					json: { ...credential, accountId: account?.id }
				})
			);
			const accounts = await this.refresh(seq);
			const steamId = accounts.find((a) => a.id === read.id)?.accountId;
			if (steamId) {
				void queryClient.invalidateQueries({ queryKey: queryKeys.steamLibrary(steamId) });
			}
			return { ok: true, ...read };
		} catch (err: unknown) {
			return { ok: false, error: steamReadErrorMessage(input, err) };
		}
	}

	private sessionFailure(reason: ConnectorSessionFailure, account: SecondAccount | null): string {
		return reason === 'other-account' && account
			? m.second_connector_other_account({ name: account.displayName ?? account.accountId })
			: connectorFailureMessage(reason);
	}

	/** Adds or updates a second Epic account with a code from Epic's sign-in. */
	async addEpic(authorizationCode: string): Promise<void> {
		const seq = this.seq;
		this.actionError = null;
		this.lastAdded = null;
		this.busy = 'epic';
		try {
			const { account } = await unwrap(
				api['secondary-accounts'].epic.$post({ json: { authorizationCode } })
			);
			const updated = this.accounts.some((a) => a.id === account.id);
			await this.refresh(seq);
			if (seq === this.seq) this.lastAdded = { id: account.id, updated };
		} finally {
			if (seq === this.seq) this.busy = null;
		}
	}

	async remove(id: string): Promise<void> {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		const removed = this.accounts.find((a) => a.id === id);
		this.actionError = null;
		this.lastAdded = null;
		this.busy = id;
		try {
			await unwrap(
				api['secondary-accounts'][':id'].$delete({ param: { id: encodeURIComponent(id) } })
			);
			const next = this.accounts.filter((a) => a.id !== id);
			queryClient.setQueryData(secondAccountsKey(userId), next);
			if (removed) {
				const key =
					removed.store === 'steam'
						? queryKeys.steamLibrary(removed.accountId)
						: (['epic', 'second-library', removed.id, removed.lastSyncedAt] as const);
				void libraryPersistence.clearQuery(key);
				void tick().then(() => queryClient.removeQueries({ queryKey: key, exact: true }));
			}
		} catch (err: unknown) {
			this.actionError = errorMessage(err, m.store_err_second_remove());
		} finally {
			this.busy = null;
		}
	}

	private async refresh(seq: number): Promise<SecondAccount[]> {
		const userId = sessionStore.user?.id;
		const { accounts } = await unwrap(api['secondary-accounts'].$get());
		if (userId && seq === this.seq) {
			queryClient.setQueryData(secondAccountsKey(userId), accounts);
		}
		return accounts;
	}
}

export const secondAccountsStore = new SecondAccountsStore();
