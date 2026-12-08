import { apiClient } from '$lib/api-client';
import { getAuthClient } from '$lib/auth-client';
import { loadLocalState, saveLocalState } from '$lib/domain/local-state';
import { queryClient } from '$lib/query-client';
import type { AuthUser, ImportedGame, PlayerSystemSpecs } from '$lib/types';

class SessionStore {
	user = $state<AuthUser | null>(null);
	steamId = $state<string | null>(null);
	epicAccountId = $state<string | null>(null);
	hasGamePass = $state(false);
	importedGames = $state<ImportedGame[]>([]);
	playerSpecs = $state<PlayerSystemSpecs | null>(null);
	hydrated = $state(false);

	get canBeginMatching(): boolean {
		return Boolean(
			this.steamId || this.epicAccountId || this.hasGamePass || this.importedGames.length > 0
		);
	}

	async hydrate(): Promise<void> {
		const local = loadLocalState();
		this.steamId = local.steamId;
		this.epicAccountId = local.epicAccountId;
		this.hasGamePass = local.hasGamePass;
		this.importedGames = local.importedGames;
		this.playerSpecs = local.playerSpecs;

		try {
			const me = await apiClient.getMe();
			this.user = me.user;
			// Server is the source of truth for Epic (tokens live server-side; stale
			// localStorage IDs otherwise trigger 401s on /api/epic/*).
			this.epicAccountId = me.accounts.epicAccountId;
			if (me.accounts.steamId) {
				this.steamId = me.accounts.steamId;
			}
			if (me.playerSpecs) this.playerSpecs = me.playerSpecs;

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

	setEpicAccountId(id: string | null): void {
		this.epicAccountId = id;
		saveLocalState({ epicAccountId: id });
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
		if (this.user) {
			void apiClient.saveSpecs(specs).catch(() => {});
		}
	}

	async disconnectSteam(): Promise<void> {
		try {
			await apiClient.steamDisconnect();
		} finally {
			this.setSteamId(null);
		}
	}

	async disconnectEpic(): Promise<void> {
		try {
			await apiClient.epicDisconnect();
		} finally {
			this.setEpicAccountId(null);
		}
	}

	async logout(): Promise<void> {
		await getAuthClient().signOut();
		this.user = null;
		void queryClient.invalidateQueries({ queryKey: ['epic'] });
	}

	async onAuthSuccess(): Promise<void> {
		// Migrate any anonymous Steam/Epic connections into the newly logged-in account
		await Promise.all([
			apiClient.epicMigrateSession().catch(() => {}),
			this.steamId ? apiClient.steamLink(this.steamId).catch(() => {}) : Promise.resolve()
		]);
		await this.hydrate();
	}
}

export const sessionStore = new SessionStore();
