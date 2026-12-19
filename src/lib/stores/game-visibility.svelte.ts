import { browser } from '$app/environment';
import { apiClient, type GameVisibilityResponse, type HiddenGame } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { gameMatchKey } from '$lib/domain/matching';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, reactiveQuery } from '$lib/query-client.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

const visibilityKey = (userId: string) => ['me', 'game-visibility', userId] as const;

const EMPTY_VISIBILITY: GameVisibilityResponse = { showAdultGames: false, hiddenGames: [] };

class GameVisibilityStore {
	#query = reactiveQuery<GameVisibilityResponse>(() => {
		const userId = sessionStore.user?.id ?? null;
		return {
			queryKey: visibilityKey(userId ?? ''),
			queryFn: () => apiClient.gameVisibility(),
			// The player's own changes keep it current; a refetch could undo one still on its way.
			staleTime: Infinity,
			enabled: browser && Boolean(userId)
		};
	});

	/** The game hidden last, while the player can still undo it. */
	lastHidden = $state<HiddenGame | null>(null);
	private mutationError = $state<string | null>(null);
	/** Changes sent and not answered yet. */
	private pending = 0;
	/** Bumped to drop answers that a sign-out replaced. */
	private seq = 0;

	showAdultGames = $derived(
		sessionStore.user ? (this.#query.current.data?.showAdultGames ?? false) : false
	);
	hiddenGames = $derived(sessionStore.user ? (this.#query.current.data?.hiddenGames ?? []) : []);
	hiddenKeys = $derived(new Set(this.hiddenGames.map((game) => game.matchKey)));
	loading = $derived(Boolean(sessionStore.user && this.#query.current.isLoading));
	error = $derived(
		this.mutationError ??
			(sessionStore.user && this.#query.current.error
				? errorMessage(this.#query.current.error, m.store_err_hidden_load())
				: null)
	);

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.seq += 1;
			this.pending = 0;
			this.mutationError = null;
			this.lastHidden = null;
			queryClient.removeQueries({ queryKey: ['me', 'game-visibility'] });
		});
	}

	/** Whether the game counts, by the games the player hid; adult games are left out by the server. */
	isVisible(game: { name: string }): boolean {
		return !this.hiddenKeys.has(gameMatchKey(game));
	}

	private setLocal(
		userId: string,
		update: (current: GameVisibilityResponse) => GameVisibilityResponse
	): void {
		// A read still on its way would overwrite this change when it lands.
		void queryClient.cancelQueries({ queryKey: visibilityKey(userId) });
		queryClient.setQueryData<GameVisibilityResponse>(visibilityKey(userId), (current) =>
			update(current ?? EMPTY_VISIBILITY)
		);
	}

	/**
	 * Hides `game` from every library of the player. The change shows at once; if the server refuses
	 * it, the saved choices load again and `error` says why.
	 */
	hide(game: { name: string }): void {
		const userId = sessionStore.user?.id;
		const key = gameMatchKey(game);
		if (!userId || !key || this.hiddenKeys.has(key)) return;
		const hidden: HiddenGame = { matchKey: key, name: game.name, hiddenAt: Date.now() };
		this.setLocal(userId, (cur) => ({ ...cur, hiddenGames: [...cur.hiddenGames, hidden] }));
		this.lastHidden = hidden;
		void this.save(userId, () => apiClient.hideGame(game.name), m.store_err_hide_game());
	}

	/** Lets a hidden game count again; libraries load again to bring it back. */
	show(matchKey: string): void {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		this.setLocal(userId, (cur) => ({
			...cur,
			hiddenGames: cur.hiddenGames.filter((game) => game.matchKey !== matchKey)
		}));
		if (this.lastHidden?.matchKey === matchKey) this.lastHidden = null;
		void this.save(userId, () => apiClient.showHiddenGame(matchKey), m.store_err_show_game(), true);
	}

	setShowAdultGames(show: boolean): void {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		this.setLocal(userId, (cur) => ({ ...cur, showAdultGames: show }));
		void this.save(
			userId,
			() => apiClient.setShowAdultGames(show),
			m.store_err_save_setting(),
			true
		);
	}

	/**
	 * Sends one change already shown on screen. The server's answer replaces the local choices only
	 * when no other change is on its way, so a later change is not undone by an earlier answer.
	 */
	private async save(
		userId: string,
		request: () => Promise<GameVisibilityResponse>,
		fallback: string,
		reloadLibraries = false
	): Promise<void> {
		const seq = this.seq;
		this.pending += 1;
		this.mutationError = null;
		let ok = false;
		try {
			const res = await request();
			if (seq !== this.seq) return;
			ok = true;
			if (this.pending === 1) queryClient.setQueryData(visibilityKey(userId), res);
		} catch (err: unknown) {
			if (seq !== this.seq) return;
			this.mutationError = errorMessage(err, fallback);
			this.lastHidden = null;
		} finally {
			if (seq === this.seq) this.pending -= 1;
		}
		if (!ok) {
			await this.reloadChoices(userId, seq);
			return;
		}
		if (reloadLibraries) {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ['steam'] }),
				queryClient.invalidateQueries({ queryKey: ['epic'] }),
				queryClient.invalidateQueries({ queryKey: ['second-accounts'] })
			]);
		}
	}

	private async reloadChoices(userId: string, seq: number): Promise<void> {
		try {
			const res = await apiClient.gameVisibility();
			if (seq === this.seq && this.pending === 0) {
				queryClient.setQueryData(visibilityKey(userId), res);
			}
		} catch {
			// The error of the failed change is already shown.
		}
	}
}

export const gameVisibilityStore = new GameVisibilityStore();
