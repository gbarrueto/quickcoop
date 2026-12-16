import { untrack } from 'svelte';
import { apiClient, type GameVisibilityResponse, type HiddenGame } from '$lib/api-client';
import { gameMatchKey } from '$lib/domain/matching';
import { queryClient } from '$lib/query-client';
import { sessionStore } from '$lib/stores/session.svelte';

/**
 * Which of the signed-in player's games count: adult games, and the games they hid. The server
 * applies the same choices to every library of theirs, for them and for their friends.
 */
class GameVisibilityStore {
	showAdultGames = $state(false);
	hiddenGames = $state<HiddenGame[]>([]);
	loading = $state(false);
	saving = $state(false);
	error = $state<string | null>(null);
	/** The game hidden last, while the player can still undo it. */
	lastHidden = $state<HiddenGame | null>(null);

	hiddenKeys = $derived(new Set(this.hiddenGames.map((game) => game.matchKey)));

	private loadedFor: string | null = null;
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
		this.saving = false;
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
			if (seq === this.seq) this.error = messageOf(err, 'Could not load your hidden games.');
		} finally {
			if (seq === this.seq) this.loading = false;
		}
	}

	private apply(res: GameVisibilityResponse): void {
		this.showAdultGames = res.showAdultGames;
		this.hiddenGames = res.hiddenGames;
	}

	/** Hides `game` from every library of the player; the libraries drop it at once. */
	async hide(game: { name: string }): Promise<boolean> {
		const ok = await this.run(async () => {
			this.apply(await apiClient.hideGame(game.name));
		}, 'Could not hide that game.');
		if (ok) {
			const key = gameMatchKey(game);
			this.lastHidden = this.hiddenGames.find((hidden) => hidden.matchKey === key) ?? null;
		}
		return ok;
	}

	/** Lets a hidden game count again; libraries load again to bring it back. */
	async show(matchKey: string): Promise<boolean> {
		const ok = await this.run(async () => {
			this.apply(await apiClient.showHiddenGame(matchKey));
		}, 'Could not show that game again.');
		if (ok) {
			if (this.lastHidden?.matchKey === matchKey) this.lastHidden = null;
			await this.notifyServerChange();
		}
		return ok;
	}

	async setShowAdultGames(show: boolean): Promise<boolean> {
		const ok = await this.run(async () => {
			this.apply(await apiClient.setShowAdultGames(show));
		}, 'Could not save that choice.');
		if (ok) await this.notifyServerChange();
		return ok;
	}

	/** Drops the libraries the server filtered with the old choices, then lets the stores reload. */
	private async notifyServerChange(): Promise<void> {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ['steam'] }),
			queryClient.invalidateQueries({ queryKey: ['epic'] })
		]);
		for (const fn of this.changeListeners) fn();
	}

	private async run(task: () => Promise<void>, fallback: string): Promise<boolean> {
		const seq = this.seq;
		this.saving = true;
		this.error = null;
		try {
			await task();
			return true;
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, fallback);
			return false;
		} finally {
			if (seq === this.seq) this.saving = false;
		}
	}
}

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const gameVisibilityStore = new GameVisibilityStore();
