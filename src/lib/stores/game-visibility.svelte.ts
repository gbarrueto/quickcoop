import { untrack } from 'svelte';
import { apiClient, type GameVisibilityResponse, type HiddenGame } from '$lib/api-client';
import { gameMatchKey } from '$lib/domain/matching';
import * as m from '$lib/paraglide/messages.js';
import { queryClient } from '$lib/query-client.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

/**
 * Which of the signed-in player's games count: adult games, and the games they hid. The server
 * applies the same choices to every library of theirs, for them and for their friends.
 */
class GameVisibilityStore {
	showAdultGames = $state(false);
	hiddenGames = $state<HiddenGame[]>([]);
	loading = $state(false);
	error = $state<string | null>(null);
	/** The game hidden last, while the player can still undo it. */
	lastHidden = $state<HiddenGame | null>(null);

	hiddenKeys = $derived(new Set(this.hiddenGames.map((game) => game.matchKey)));

	private loadedFor: string | null = null;
	/** Changes sent and not answered yet. */
	private pending = 0;
	/** Bumped to drop answers that a sign-out or a newer load replaced. */
	private seq = 0;
	/** Called when the choices change what the server sends, so libraries load again. */
	private changeListeners: Array<() => void> = [];

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	/** Runs `fn` after each change that the server applies to the player's libraries. */
	onServerChange(fn: () => void): void {
		this.changeListeners.push(fn);
	}

	/** Whether the game counts, by the games the player hid; adult games are left out by the server. */
	isVisible(game: { name: string }): boolean {
		return !this.hiddenKeys.has(gameMatchKey(game));
	}

	reset(): void {
		this.seq += 1;
		this.showAdultGames = false;
		this.hiddenGames = [];
		this.loading = false;
		this.pending = 0;
		this.error = null;
		this.lastHidden = null;
		this.loadedFor = null;
	}

	/**
	 * Loads the choices when the signed-in account changes. Call it inside a page's `$effect`; it
	 * reads what should make it run again.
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
		this.loading = true;
		try {
			const res = await apiClient.gameVisibility();
			if (seq === this.seq) this.apply(res);
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, m.store_err_hidden_load());
		} finally {
			if (seq === this.seq) this.loading = false;
		}
	}

	private apply(res: GameVisibilityResponse): void {
		this.showAdultGames = res.showAdultGames;
		this.hiddenGames = res.hiddenGames;
	}

	/**
	 * Hides `game` from every library of the player. The change shows at once; if the server refuses
	 * it, the saved choices load again and `error` says why.
	 */
	hide(game: { name: string }): void {
		const key = gameMatchKey(game);
		if (!key || this.hiddenKeys.has(key)) return;
		const hidden: HiddenGame = { matchKey: key, name: game.name, hiddenAt: Date.now() };
		this.hiddenGames = [...this.hiddenGames, hidden];
		this.lastHidden = hidden;
		void this.save(() => apiClient.hideGame(game.name), m.store_err_hide_game());
	}

	/** Lets a hidden game count again; libraries load again to bring it back. */
	show(matchKey: string): void {
		this.hiddenGames = this.hiddenGames.filter((game) => game.matchKey !== matchKey);
		if (this.lastHidden?.matchKey === matchKey) this.lastHidden = null;
		void this.save(() => apiClient.showHiddenGame(matchKey), m.store_err_show_game(), true);
	}

	setShowAdultGames(show: boolean): void {
		this.showAdultGames = show;
		void this.save(() => apiClient.setShowAdultGames(show), m.store_err_save_setting(), true);
	}

	/**
	 * Sends one change already shown on screen. The server's answer replaces the local choices only
	 * when no other change is on its way, so a later change is not undone by an earlier answer.
	 */
	private async save(
		request: () => Promise<GameVisibilityResponse>,
		fallback: string,
		reloadLibraries = false
	): Promise<void> {
		const seq = this.seq;
		this.pending += 1;
		this.error = null;
		let ok = false;
		try {
			const res = await request();
			if (seq !== this.seq) return;
			ok = true;
			if (this.pending === 1) this.apply(res);
		} catch (err: unknown) {
			if (seq !== this.seq) return;
			this.error = messageOf(err, fallback);
			this.lastHidden = null;
		} finally {
			if (seq === this.seq) this.pending -= 1;
		}
		if (!ok) {
			await this.reloadChoices(seq);
			return;
		}
		if (reloadLibraries) await this.notifyServerChange();
	}

	/** Replaces the choices shown with the saved ones, after a change failed. */
	private async reloadChoices(seq: number): Promise<void> {
		try {
			const res = await apiClient.gameVisibility();
			if (seq === this.seq && this.pending === 0) this.apply(res);
		} catch {
			// The error of the failed change is already shown.
		}
	}

	/** Drops the libraries the server filtered with the old choices, then lets the stores reload. */
	private async notifyServerChange(): Promise<void> {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ['steam'] }),
			queryClient.invalidateQueries({ queryKey: ['epic'] })
		]);
		for (const fn of this.changeListeners) fn();
	}
}

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const gameVisibilityStore = new GameVisibilityStore();
