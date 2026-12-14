import type { LibrarySource } from '$lib/domain/matching';
import type { Platform } from '$lib/types';

/** A store QuickCoop reads games from. */
export type StoreId = Exclude<Platform, 'import'>;

type StoreInfo = {
	/** The name the store uses for itself. */
	name: string;
	/** The name in badges and legends. */
	shortName: string;
	icon: string;
	/** True when the player links an account with friends; false when they only switch it on. */
	linksAccount: boolean;
};

export const STORES = {
	steam: { name: 'Steam', shortName: 'Steam', icon: '/steam-svgrepo-com.svg', linksAccount: true },
	epic: {
		name: 'Epic Games',
		shortName: 'Epic',
		icon: '/epic-games-svgrepo-com.svg',
		linksAccount: true
	},
	xbox: {
		name: 'Xbox Game Pass',
		shortName: 'Game Pass',
		icon: '/xbox-fill-svgrepo-com.svg',
		linksAccount: false
	}
} as const satisfies Record<StoreId, StoreInfo>;

export const STORE_IDS = Object.keys(STORES) as StoreId[];

export function isStoreId(value: string): value is StoreId {
	return Object.hasOwn(STORES, value);
}

/** A store where the player links an account: it has friends and an account id. */
export type AccountStore = {
	[K in StoreId]: (typeof STORES)[K]['linksAccount'] extends true ? K : never;
}[StoreId];

export function isAccountStore(platform: Platform): platform is AccountStore {
	return platform !== 'import' && STORES[platform].linksAccount;
}

/** Second accounts a player can add per store, beside their main account; they only add games. */
export const MAX_SECONDARY_ACCOUNTS = 3;

/** Stores QuickCoop does not read yet, listed as planned. */
export const PLANNED_STORES = ['GOG'] as const;

export const SOURCE_META: Record<LibrarySource, { label: string; color: string }> = {
	steam: { label: STORES.steam.shortName, color: 'oklch(62% 0.13 255)' },
	family: { label: 'Steam Family', color: 'oklch(80% 0.07 235)' },
	epic: { label: STORES.epic.shortName, color: 'oklch(88% 0.01 270)' },
	gamepass: { label: STORES.xbox.shortName, color: 'var(--secondary)' },
	import: { label: 'Imported list', color: 'var(--quaternary)' }
};
