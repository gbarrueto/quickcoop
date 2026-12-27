import { browser } from '$app/environment';
import { api, unwrap, type GameVisibilityResponse, type HiddenGame } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { gameMatchKey } from '$lib/domain/matching';
import { OptimisticTracker } from '$lib/domain/optimistic';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, reactiveQuery } from '$lib/query-client.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

const visibilityKey = (userId: string) => ['me', 'game-visibility', userId] as const;

const EMPTY_VISIBILITY: GameVisibilityResponse = { showAdultGames: false, hiddenGames: [] };

type VisibilityPatch =
	| { kind: 'adult'; show: boolean }
	| { kind: 'hide'; game: HiddenGame }
	| { kind: 'show'; matchKey: string };

function applyVisibilityPatch(
	base: GameVisibilityResponse,
	patch: VisibilityPatch
): GameVisibilityResponse {
	if (patch.kind === 'adult') {
		return { ...base, showAdultGames: patch.show };
	}
	if (patch.kind === 'hide') {
		if (base.hiddenGames.some((game) => game.matchKey === patch.game.matchKey)) return base;
		return {
			...base,
			hiddenGames: [...base.hiddenGames, patch.game].toSorted((a, b) =>
				a.name.localeCompare(b.name)
			)
		};
	}
	return {
		...base,
		hiddenGames: base.hiddenGames.filter((game) => game.matchKey !== patch.matchKey)
	};
}

function applyVisibilityPatches(
	base: GameVisibilityResponse,
	patches: ReadonlyMap<string, VisibilityPatch>
): GameVisibilityResponse {
	let next = base;
	for (const patch of patches.values()) {
		next = applyVisibilityPatch(next, patch);
	}
	return next;
}

class GameVisibilityStore {
	private optimistic = new OptimisticTracker<Record<string, VisibilityPatch>>();
	private pending = $state<ReadonlyMap<string, VisibilityPatch>>(new Map());

	#query = reactiveQuery<GameVisibilityResponse>(() => {
		const userId = sessionStore.user?.id ?? null;
		return {
			queryKey: visibilityKey(userId ?? ''),
			queryFn: async () => {
				const key = visibilityKey(userId ?? '');
				const read = this.optimistic.beginRead();
				const data = await unwrap(api.me['game-visibility'].$get());
				if (!this.optimistic.canApplyRead(read)) {
					return queryClient.getQueryData<GameVisibilityResponse>(key) ?? data;
				}
				return data;
			},
			// Player edits keep this current; a background refetch could undo an in-flight write.
			staleTime: Infinity,
			enabled: browser && Boolean(userId)
		};
	});

	/** The game hidden last, while the player can still undo it. */
	lastHidden = $state<HiddenGame | null>(null);
	private mutationError = $state<string | null>(null);

	private current = $derived(
		sessionStore.user
			? applyVisibilityPatches(this.#query.current.data ?? EMPTY_VISIBILITY, this.pending)
			: EMPTY_VISIBILITY
	);

	showAdultGames = $derived(this.current.showAdultGames);
	hiddenGames = $derived(this.current.hiddenGames);
	hiddenKeys = $derived(new Set(this.hiddenGames.map((game) => game.matchKey)));
	loading = $derived(Boolean(sessionStore.user && this.#query.current.isLoading));
	error = $derived(
		this.mutationError ??
			(sessionStore.user && this.#query.current.error
				? errorMessage(this.#query.current.error, m.store_err_hidden_load())
				: null)
	);

	constructor() {
		sessionStore.registerUserChangeCleanup(() => {
			this.optimistic.reset();
			this.pending = this.optimistic.snapshot();
			this.mutationError = null;
			this.lastHidden = null;
		});
	}

	/** Whether the game counts, by the games the player hid; adult games are left out by the server. */
	isVisible(game: { name: string }): boolean {
		return !this.hiddenKeys.has(gameMatchKey(game));
	}

	/** Hides `game` optimistically; rolls back and sets `error` if the server refuses it. */
	hide(game: { name: string }): void {
		const userId = sessionStore.user?.id;
		const key = gameMatchKey(game);
		if (!userId || !key || this.hiddenKeys.has(key)) return;
		const hidden: HiddenGame = { matchKey: key, name: game.name, hiddenAt: Date.now() };
		this.lastHidden = hidden;
		void this.save(
			userId,
			`game:${key}`,
			{ kind: 'hide', game: hidden },
			() => unwrap(api.me['hidden-games'].$post({ json: { name: game.name } })),
			m.store_err_hide_game()
		);
	}

	/** Lets a hidden game count again; libraries load again to bring it back. */
	show(matchKey: string): void {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		if (this.lastHidden?.matchKey === matchKey) this.lastHidden = null;
		void this.save(
			userId,
			`game:${matchKey}`,
			{ kind: 'show', matchKey },
			() =>
				unwrap(
					api.me['hidden-games'][':matchKey'].$delete({
						param: { matchKey: encodeURIComponent(matchKey) }
					})
				),
			m.store_err_show_game(),
			true
		);
	}

	/** Toggles adult games optimistically; libraries load again once the latest change settles. */
	setShowAdultGames(show: boolean): void {
		const userId = sessionStore.user?.id;
		if (!userId) return;
		void this.save(
			userId,
			'adult',
			{ kind: 'adult', show },
			() => unwrap(api.me['game-visibility'].$patch({ json: { showAdultGames: show } })),
			m.store_err_save_setting(),
			true
		);
	}

	private async save(
		userId: string,
		key: string,
		patch: VisibilityPatch,
		request: () => Promise<GameVisibilityResponse>,
		fallback: string,
		reloadLibraries = false
	): Promise<void> {
		void queryClient.cancelQueries({ queryKey: visibilityKey(userId) });
		const op = this.optimistic.begin(key, patch);
		this.pending = this.optimistic.snapshot();
		this.mutationError = null;
		try {
			const res = await this.optimistic.send(op, request);
			if (sessionStore.user?.id !== userId) return;
			const outcome = this.optimistic.commit(op);
			this.pending = this.optimistic.snapshot();
			if (!outcome.applied) return;
			queryClient.setQueryData<GameVisibilityResponse>(visibilityKey(userId), (current) =>
				outcome.isolated ? res : applyVisibilityPatch(current ?? res, outcome.value)
			);
			if (reloadLibraries && outcome.settled) {
				await Promise.all([
					queryClient.invalidateQueries({ queryKey: ['steam'] }),
					queryClient.invalidateQueries({ queryKey: ['epic'] }),
					queryClient.invalidateQueries({ queryKey: ['second-accounts'] })
				]);
			}
		} catch (err: unknown) {
			if (sessionStore.user?.id !== userId) return;
			if (!this.optimistic.rollback(op)) return;
			this.pending = this.optimistic.snapshot();
			this.mutationError = errorMessage(err, fallback);
			// Clearing the undo toast lets notices surface the rollback error immediately.
			this.lastHidden = null;
		}
	}
}

export const gameVisibilityStore = new GameVisibilityStore();
