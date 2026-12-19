import { apiClient } from '$lib/api-client';
import {
	DEFAULT_PLAYER_SPECS,
	hasRequirementDetails,
	sanitizePlayerSpecs
} from '$lib/domain/specs';
import { queryClient, queryKeys } from '$lib/query-client.svelte';
import * as m from '$lib/paraglide/messages.js';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard, ParsedRequirements, PlayerSystemSpecs } from '$lib/types';

/** The PC specs of each party member and the PC requirements of the games they look at. */
class RequirementsStore {
	playerSpecsById = $state<Record<string, PlayerSystemSpecs>>({});
	requirementsCache = $state<Record<string, ParsedRequirements>>({});
	loadingRequirementsFor = $state<string | null>(null);
	requirementsError = $state<string | null>(null);

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.playerSpecsById = {};
		this.requirementsCache = {};
		this.loadingRequirementsFor = null;
		this.requirementsError = null;
	}

	getSpecs(participantId: string): PlayerSystemSpecs {
		if (participantId === 'self') {
			return sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS;
		}
		return this.playerSpecsById[participantId] ?? DEFAULT_PLAYER_SPECS;
	}

	updateParticipantSpecs(participantId: string, specs: PlayerSystemSpecs): void {
		const cleanSpecs = sanitizePlayerSpecs(specs);
		if (!cleanSpecs) return;
		if (participantId === 'self') {
			sessionStore.setPlayerSpecs(cleanSpecs);
			return;
		}
		this.playerSpecsById = {
			...this.playerSpecsById,
			[participantId]: cleanSpecs
		};
	}

	getCachedRequirements(game: GameCard): ParsedRequirements | null {
		if (hasRequirementDetails(game.requirements)) {
			return game.requirements;
		}
		return this.requirementsCache[game.storeGameId] ?? null;
	}

	async loadRequirements(game: GameCard): Promise<ParsedRequirements | null> {
		this.requirementsError = null;
		const existing = this.getCachedRequirements(game);
		if (existing) {
			this.loadingRequirementsFor = null;
			return existing;
		}

		this.loadingRequirementsFor = game.storeGameId;
		try {
			const steamAppId = game.platform === 'steam' ? game.appId : 0;
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.requirements(game.storeGameId),
				queryFn: () => apiClient.steamRequirements(steamAppId, game.name),
				staleTime: 30 * 60_000
			});
			this.requirementsCache = {
				...this.requirementsCache,
				[game.storeGameId]: res.requirements
			};
			return res.requirements;
		} catch (err: unknown) {
			if (this.loadingRequirementsFor === game.storeGameId) {
				this.requirementsError = err instanceof Error ? err.message : m.store_err_requirements();
			}
			return null;
		} finally {
			if (this.loadingRequirementsFor === game.storeGameId) {
				this.loadingRequirementsFor = null;
			}
		}
	}
}

export const requirementsStore = new RequirementsStore();
