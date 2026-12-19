import { DEFAULT_PLAYER_SPECS, sanitizePlayerSpecs } from '$lib/domain/specs';
import { sessionStore } from '$lib/stores/session.svelte';
import type { PlayerSystemSpecs } from '$lib/types';

/** The PC specs of each party member. */
class RequirementsStore {
	playerSpecsById = $state<Record<string, PlayerSystemSpecs>>({});

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.playerSpecsById = {};
		});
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
		this.playerSpecsById[participantId] = cleanSpecs;
	}
}

export const requirementsStore = new RequirementsStore();
