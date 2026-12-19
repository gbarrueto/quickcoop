import { clearSteamReads, steamReader } from '$lib/steam-read-cache';
import { goto } from '$app/navigation';
import { sanitizePlayerSpecs } from '$lib/domain/specs';
import type { SteamCurrency } from '$lib/domain/currency';
import { browser } from '$app/environment';
import { apiClient, type PendingGuestConnections } from '$lib/api-client';
import { getAuthClient } from '$lib/auth-client';
import { clearLocalState, loadLocalState, saveLocalState } from '$lib/domain/local-state';
import * as m from '$lib/paraglide/messages.js';
import { getLocale } from '$lib/paraglide/runtime.js';
import { queryClient } from '$lib/query-client.svelte';
import type { AuthUser, ImportedGame, PlayerSystemSpecs } from '$lib/types';

class SessionStore {
	user = $state<AuthUser | null>(null);
	steamId = $state<string | null>(null);
	epicAccountId = $state<string | null>(null);
	epicDisplayName = $state<string | null>(null);
	epicLastSyncedAt = $state<number | null>(null);
	/** When the Epic library was last read, as the player's locale writes a date and time. */
	epicLastSyncedLabel = $derived(
		this.epicLastSyncedAt === null
			? null
			: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
					new Date(this.epicLastSyncedAt)
				)
	);
	epicNeedsResync = $state(false);
	hasGamePass = $state(false);
	importedGames = $state<ImportedGame[]>([]);
	playerSpecs = $state<PlayerSystemSpecs | null>(null);
	/** The currency the signed-in player sees Steam prices in, or null when not chosen. */
	preferredCurrency = $state<SteamCurrency | null>(null);
	localReady = $state(false);
	hydrated = $state(false);
	/** Whether the server answered who is signed in; false while it could not be reached. */
	serverAnswered = $state(false);
	/**
	 * Set by a page that needs an account (such as /account) once its redirect has landed; the app
	 * header of the page it landed on opens the sign-in dialog and clears it.
	 */
	signInRequested = $state(false);

	private hydratePromise: Promise<void> | null = null;
	private saveSpecsTimer: ReturnType<typeof setTimeout> | null = null;
	private logoutCleanups: Array<() => void> = [];
	private pendingGuest: PendingGuestConnections | null = null;

	constructor() {
		if (browser) {
			this.initLocal();
		}
	}

	initLocal(): void {
		if (this.localReady) return;
		const local = loadLocalState();
		this.steamId = local.steamId;
		this.epicAccountId = local.epicAccountId;
		this.hasGamePass = local.hasGamePass;
		this.importedGames = local.importedGames;
		this.playerSpecs = local.playerSpecs;
		this.localReady = true;
	}

	get canBeginMatching(): boolean {
		return Boolean(
			this.steamId || this.epicAccountId || this.hasGamePass || this.importedGames.length > 0
		);
	}

	registerLogoutCleanup(fn: () => void): () => void {
		this.logoutCleanups.push(fn);
		return () => {
			this.logoutCleanups = this.logoutCleanups.filter((entry) => entry !== fn);
		};
	}

	hydrate(): Promise<void> {
		if (this.hydratePromise) {
			return this.hydratePromise;
		}
		this.hydratePromise = this.runHydrate().finally(() => {
			this.hydratePromise = null;
		});
		return this.hydratePromise;
	}

	private async runHydrate(): Promise<void> {
		this.initLocal();

		try {
			const me = await apiClient.getMe();
			this.user = me.user;
			this.serverAnswered = true;
			// Server is the source of truth for Epic synced snapshots.
			this.epicAccountId = me.accounts.epicAccountId;
			this.epicDisplayName = me.accounts.epicDisplayName ?? null;
			this.epicLastSyncedAt = me.accounts.epicLastSyncedAt ?? null;
			this.epicNeedsResync = Boolean(me.accounts.epicNeedsResync);
			if (me.user) this.steamId = me.accounts.steamId;
			this.preferredCurrency = me.user ? me.preferredCurrency : null;
			const specs = sanitizePlayerSpecs(me.playerSpecs);
			if (specs) this.playerSpecs = specs;

			saveLocalState({
				steamId: this.steamId,
				epicAccountId: this.epicAccountId,
				playerSpecs: this.playerSpecs
			});
		} catch {
			// Offline or initial cold load — local state still works
		} finally {
			this.hydrated = true;
		}
	}

	setSteamId(id: string | null): void {
		this.steamId = id;
		saveLocalState({ steamId: id });
		void queryClient.invalidateQueries({ queryKey: ['steam'] });
	}

	private clearEpicState(): void {
		this.epicAccountId = null;
		this.epicDisplayName = null;
		this.epicLastSyncedAt = null;
		this.epicNeedsResync = false;
	}

	/** Forgets the guest's store accounts locally and reloads the session from the server. */
	private async resetGuestAndHydrate(): Promise<void> {
		saveLocalState({ steamId: null, epicAccountId: null });
		void queryClient.invalidateQueries({ queryKey: ['steam'] });
		void queryClient.invalidateQueries({ queryKey: ['epic'] });
		await this.hydrate();
	}

	setEpicSync(info: {
		accountId: string;
		displayName: string | null;
		lastSyncedAt: number;
		friendsSynced?: boolean;
	}): void {
		this.epicAccountId = info.accountId;
		this.epicDisplayName = info.displayName;
		this.epicLastSyncedAt = info.lastSyncedAt;
		this.epicNeedsResync = info.friendsSynced === false;
		saveLocalState({ epicAccountId: info.accountId });
		void queryClient.invalidateQueries({ queryKey: ['epic'] });
	}

	toggleGamePass(): void {
		this.hasGamePass = !this.hasGamePass;
		saveLocalState({ hasGamePass: this.hasGamePass });
	}

	setImportedGames(games: ImportedGame[]): void {
		this.importedGames = games;
		saveLocalState({ importedGames: games });
	}

	setPlayerSpecs(specs: PlayerSystemSpecs): void {
		this.playerSpecs = specs;
		saveLocalState({ playerSpecs: specs });
		if (this.saveSpecsTimer) {
			clearTimeout(this.saveSpecsTimer);
			this.saveSpecsTimer = null;
		}
		const userId = this.user?.id;
		if (!userId) return;

		const snapshot = { ...specs };
		this.saveSpecsTimer = setTimeout(() => {
			this.saveSpecsTimer = null;
			if (this.user?.id !== userId) return;
			void apiClient.saveSpecs(snapshot).catch(() => {});
		}, 400);
	}

	/** Saves the preferred currency; on failure it keeps the previous one and rejects. */
	async setPreferredCurrency(currency: SteamCurrency | null): Promise<void> {
		const previous = this.preferredCurrency;
		this.preferredCurrency = currency;
		try {
			const saved = await apiClient.setPreferredCurrency(currency);
			this.preferredCurrency = saved.preferredCurrency;
		} catch (err) {
			this.preferredCurrency = previous;
			throw err;
		}
	}

	async disconnectSteam(): Promise<void> {
		const reader = steamReader(this.user?.id ?? null, this.steamId);
		try {
			await apiClient.steamDisconnect();
		} finally {
			this.setSteamId(null);
			if (reader) void clearSteamReads(reader);
		}
	}

	async disconnectEpic(): Promise<void> {
		try {
			await apiClient.epicDisconnect();
		} finally {
			this.clearEpicState();
			saveLocalState({ epicAccountId: null });
			void queryClient.invalidateQueries({ queryKey: ['epic'] });
		}
	}

	async logout(): Promise<void> {
		if (this.saveSpecsTimer) {
			clearTimeout(this.saveSpecsTimer);
			this.saveSpecsTimer = null;
		}
		await getAuthClient().signOut();
		this.user = null;
		this.steamId = null;
		this.clearEpicState();
		this.hasGamePass = false;
		this.importedGames = [];
		this.playerSpecs = null;
		this.preferredCurrency = null;
		this.pendingGuest = null;
		clearLocalState();
		for (const cleanup of this.logoutCleanups) {
			cleanup();
		}
		queryClient.clear();
		void goto('/');
	}

	async onAuthSuccess(): Promise<PendingGuestConnections | null> {
		const me = await apiClient.getMe();
		const rawPending = me.pendingGuest;
		const pendingSteam =
			rawPending?.steamId && rawPending.steamId !== me.accounts.steamId ? rawPending.steamId : null;
		const pendingEpic =
			rawPending?.epic && rawPending.epic.accountId !== me.accounts.epicAccountId
				? rawPending.epic
				: null;

		if (pendingSteam || pendingEpic) {
			this.user = me.user;
			this.pendingGuest = { steamId: pendingSteam, epic: pendingEpic };
			return this.pendingGuest;
		}

		this.pendingGuest = null;
		await this.hydrate();
		return null;
	}

	async confirmGuestLink(choices: {
		linkSteam: boolean;
		linkEpic: boolean;
	}): Promise<{ errors: string[] }> {
		const pending = this.pendingGuest;
		const errors: string[] = [];

		const tasks: Array<Promise<void>> = [];
		if (choices.linkSteam && pending?.steamId) {
			const steamId = pending.steamId;
			tasks.push(
				apiClient
					.steamLink(steamId)
					.then(() => {})
					.catch((err: unknown) => {
						errors.push(err instanceof Error ? err.message : m.store_err_link_steam());
					})
			);
		}

		if (choices.linkEpic && pending?.epic) {
			tasks.push(
				apiClient
					.epicMigrateSession()
					.then(() => {})
					.catch((err: unknown) => {
						errors.push(err instanceof Error ? err.message : m.store_err_link_epic());
					})
			);
		}

		await Promise.all(tasks);

		if (errors.length === 0) {
			const hasUnselected =
				Boolean(pending?.steamId && !choices.linkSteam) ||
				Boolean(pending?.epic && !choices.linkEpic);
			if (hasUnselected) {
				await apiClient.discardGuestConnections().catch(() => {});
			}
			this.pendingGuest = null;
		}

		await this.resetGuestAndHydrate();
		return { errors };
	}

	async skipGuestLink(): Promise<void> {
		this.pendingGuest = null;
		await apiClient.discardGuestConnections().catch(() => {});
		this.steamId = null;
		this.clearEpicState();
		await this.resetGuestAndHydrate();
	}
}

export const sessionStore = new SessionStore();
