import { clearSteamReads, steamReader } from '$lib/steam-read-cache';
import { goto } from '$app/navigation';
import { tick } from 'svelte';
import { DEFAULT_PLAYER_SPECS, sanitizePlayerSpecs } from '$lib/domain/specs';
import type { SteamCurrency } from '$lib/domain/currency';
import { browser } from '$app/environment';
import type { InferResponseType } from 'hono/client';
import { api, unwrap, type PendingGuestConnections } from '$lib/api-client';
import { errorMessage, translateApiError } from '$lib/api-errors';
import { getAuthClient } from '$lib/auth-client';
import { clearLocalState, loadLocalState, saveLocalState } from '$lib/domain/local-state';
import * as m from '$lib/paraglide/messages.js';
import { libraryPersistence, queryClient, queryKeys } from '$lib/query-client.svelte';
import { persistenceOwner } from '$lib/query-persistence';
import type { AuthUser, ImportedGame, PlayerSystemSpecs } from '$lib/types';

export type GlobalDialog = 'auth' | 'epic' | 'import' | 'family' | 'steam-access' | 'specs';

class SessionStore {
	user = $state<AuthUser | null>(null);
	steamId = $state<string | null>(null);
	epicAccountId = $state<string | null>(null);
	epicDisplayName = $state<string | null>(null);
	epicLastSyncedAt = $state<number | null>(null);
	epicNeedsResync = $state(false);
	hasGamePass = $state(false);
	importedGames = $state<ImportedGame[]>([]);
	playerSpecs = $state<PlayerSystemSpecs | null>(null);
	friendSpecs = $state<Record<string, PlayerSystemSpecs>>({});
	/** The currency the signed-in player sees Steam prices in, or null when not chosen. */
	preferredCurrency = $state<SteamCurrency | null>(null);
	/** Whether the server is configured to store uploaded profile images. */
	profileImageUploadAvailable = $state(false);
	localReady = $state(false);
	hydrated = $state(false);
	/** Whether the server answered who is signed in; false while it could not be reached. */
	serverAnswered = $state(false);
	/** The dialog currently shown from the root layout, or null when none is open. */
	activeDialog = $state<GlobalDialog | null>(null);

	private hydratePromise: Promise<void> | null = null;
	private saveSpecsTimer: ReturnType<typeof setTimeout> | null = null;
	private logoutCleanups: Array<() => void> = [];
	private pendingGuest: PendingGuestConnections | null = null;
	private activeOwner: string | null = null;

	constructor() {
		this.registerLogoutCleanup(() => {
			void libraryPersistence.clearAll('guest');
		});
		if (browser) {
			this.initLocal();
		}
	}

	private initLocal(): void {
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

	registerLogoutCleanup(fn: () => void): void {
		this.logoutCleanups.push(fn);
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

	private applyMe(me: InferResponseType<typeof api.me.$get, 200>): void {
		const prevSteamId = this.steamId;
		const nextOwner = persistenceOwner(me.user?.id ?? null);
		const ownerChanged = this.activeOwner !== null && this.activeOwner !== nextOwner;

		this.user = me.user;
		this.profileImageUploadAvailable = me.profileImageUploadAvailable;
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

		if (ownerChanged) {
			queryClient.clear();
		} else if (me.user && prevSteamId && prevSteamId !== this.steamId) {
			queryClient.removeQueries({ queryKey: queryKeys.steamLibrary(prevSteamId), exact: true });
		}

		this.activeOwner = nextOwner;
		void libraryPersistence.setOwner(nextOwner);
	}

	private async runHydrate(): Promise<void> {
		this.initLocal();

		try {
			this.applyMe(await unwrap(api.me.$get()));
		} catch {
			// Offline or initial cold load — local state still works
		} finally {
			this.hydrated = true;
		}
	}

	setSteamId(id: string | null): void {
		const prev = this.steamId;
		this.steamId = id;
		saveLocalState({ steamId: id });
		if (prev && prev !== id) {
			void libraryPersistence.clearScope('steam');
		}
		// After the flush, queries keyed by the old account are disabled and are not fetched again.
		void tick().then(() => queryClient.invalidateQueries({ queryKey: ['steam'] }));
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
		if (!this.hasGamePass) {
			void libraryPersistence.clearScope('gamepass');
		}
	}

	setImportedGames(games: ImportedGame[]): void {
		this.importedGames = games;
		saveLocalState({ importedGames: games });
	}

	getSpecs(participantId: string): PlayerSystemSpecs {
		if (participantId === 'self') return this.playerSpecs ?? DEFAULT_PLAYER_SPECS;
		return this.friendSpecs[participantId] ?? DEFAULT_PLAYER_SPECS;
	}

	setSpecs(participantId: string, specs: PlayerSystemSpecs): void {
		const cleanSpecs = sanitizePlayerSpecs(specs);
		if (!cleanSpecs) return;
		if (participantId === 'self') this.setPlayerSpecs(cleanSpecs);
		else this.friendSpecs[participantId] = cleanSpecs;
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
			void unwrap(
				api.me.specs.$patch(
					{},
					{
						init: {
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify(snapshot)
						}
					}
				)
			).catch(() => {});
		}, 400);
	}

	/** Saves the preferred currency; on failure it keeps the previous one and rejects. */
	async setPreferredCurrency(currency: SteamCurrency | null): Promise<void> {
		const previous = this.preferredCurrency;
		this.preferredCurrency = currency;
		try {
			const saved = await unwrap(
				api.me['preferred-currency'].$put({ json: { preferredCurrency: currency } })
			);
			this.preferredCurrency = saved.preferredCurrency;
		} catch (err) {
			this.preferredCurrency = previous;
			throw err;
		}
	}

	/** Uploads a new profile image and updates `user` on success. */
	async uploadProfileImage(file: File): Promise<void> {
		const userId = this.user?.id;
		const formData = new FormData();
		formData.set('file', file);
		const saved = await unwrap(api.me['profile-image'].$post({}, { init: { body: formData } }));
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	/** Uses the linked Steam account's avatar as the profile image and updates `user` on success. */
	async useSteamProfileImage(): Promise<void> {
		const userId = this.user?.id;
		const saved = await unwrap(api.me['profile-image'].steam.$put());
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	/** Clears the profile image back to initials and updates `user` on success. */
	async removeProfileImage(): Promise<void> {
		const userId = this.user?.id;
		const saved = await unwrap(api.me['profile-image'].$delete());
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	async disconnectSteam(): Promise<void> {
		const prevSteamId = this.steamId;
		const reader = steamReader(this.user?.id ?? null, prevSteamId);
		try {
			await unwrap(api.steam.disconnect.$post());
			if (this.user?.profileImageSource === 'steam') {
				this.user = { ...this.user, profileImage: null, profileImageSource: null };
			}
		} finally {
			if (reader) await clearSteamReads(reader);
			this.setSteamId(null);
			await libraryPersistence.clearScope('steam');
			// Removing a query still on screen would fetch it again, so its view lets go of it first.
			await tick();
			queryClient.removeQueries({ queryKey: ['me', 'steam-access'] });
			if (prevSteamId) {
				queryClient.removeQueries({ queryKey: queryKeys.steamLibrary(prevSteamId), exact: true });
			}
		}
	}

	async disconnectEpic(): Promise<void> {
		const prevEpicId = this.epicAccountId;
		try {
			await unwrap(api.epic.auth.disconnect.$post());
		} finally {
			this.clearEpicState();
			saveLocalState({ epicAccountId: null });
			await libraryPersistence.clearScope('epic');
			await tick();
			if (prevEpicId) {
				queryClient.removeQueries({ queryKey: ['epic', 'library', prevEpicId], exact: true });
			}
			void queryClient.invalidateQueries({ queryKey: ['epic'] });
		}
	}

	private clearClientSession(): void {
		if (this.saveSpecsTimer) {
			clearTimeout(this.saveSpecsTimer);
			this.saveSpecsTimer = null;
		}
		this.user = null;
		this.steamId = null;
		this.clearEpicState();
		this.hasGamePass = false;
		this.importedGames = [];
		this.playerSpecs = null;
		this.friendSpecs = {};
		this.preferredCurrency = null;
		this.pendingGuest = null;
		this.activeOwner = 'guest';
		clearLocalState();
		void clearSteamReads();
		for (const cleanup of this.logoutCleanups) {
			cleanup();
		}
		queryClient.clear();
	}

	async logout(): Promise<void> {
		await getAuthClient().signOut();
		await goto('/');
		this.clearClientSession();
	}

	async deleteAccount(password: string): Promise<void> {
		const { error } = await getAuthClient().deleteUser({ password });
		if (error) {
			throw new Error(translateApiError(error.code, error.message || m.account_delete_error()));
		}
		await unwrap(api.auth['discard-guest'].$post()).catch(() => {});
		await goto('/');
		this.clearClientSession();
	}

	async onAuthSuccess(): Promise<PendingGuestConnections | null> {
		const me = await unwrap(api.me.$get());
		const rawPending = me.pendingGuest;
		const pendingSteam =
			rawPending?.steamId && rawPending.steamId !== me.accounts.steamId ? rawPending.steamId : null;
		const pendingEpic =
			rawPending?.epic && rawPending.epic.accountId !== me.accounts.epicAccountId
				? rawPending.epic
				: null;

		if (pendingSteam || pendingEpic) {
			this.user = me.user;
			this.profileImageUploadAvailable = me.profileImageUploadAvailable;
			this.pendingGuest = { steamId: pendingSteam, epic: pendingEpic };
			void libraryPersistence.setOwner(null);
			return this.pendingGuest;
		}

		this.pendingGuest = null;
		this.initLocal();
		this.applyMe(me);
		this.hydrated = true;
		return null;
	}

	async confirmGuestLink(choices: {
		linkSteam: boolean;
		linkEpic: boolean;
	}): Promise<{ errors: string[] }> {
		const pending = this.pendingGuest;
		const errors: string[] = [];
		const link = (run: Promise<unknown>, fallback: string) =>
			run
				.then(() => {})
				.catch((err: unknown) => {
					errors.push(errorMessage(err, fallback));
				});

		const tasks: Array<Promise<void>> = [];
		if (choices.linkSteam && pending?.steamId) {
			tasks.push(
				link(
					unwrap(api.steam.link.$post({ json: { steamId: pending.steamId } })),
					m.store_err_link_steam()
				)
			);
		}
		if (choices.linkEpic && pending?.epic) {
			tasks.push(link(unwrap(api.epic.auth.migrate.$post()), m.store_err_link_epic()));
		}

		await Promise.all(tasks);

		if (errors.length === 0) {
			const hasUnselected =
				Boolean(pending?.steamId && !choices.linkSteam) ||
				Boolean(pending?.epic && !choices.linkEpic);
			if (hasUnselected) {
				await unwrap(api.auth['discard-guest'].$post()).catch(() => {});
			}
			this.pendingGuest = null;
		}

		await this.resetGuestAndHydrate();
		return { errors };
	}

	async skipGuestLink(): Promise<void> {
		this.steamId = null;
		this.clearEpicState();
		await this.confirmGuestLink({ linkSteam: false, linkEpic: false });
	}
}

export const sessionStore = new SessionStore();
