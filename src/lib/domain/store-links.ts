import type { Platform } from '../types';

type StoreGame = {
	platform: Platform;
	name: string;
	/** The Steam app id, for a game on Steam. */
	appId?: number | null;
	/** The store's own id for the game. */
	storeGameId?: string | null;
	/** The name of its page in the Epic store. */
	storeSlug?: string;
};

/**
 * The game's page in its store. Without what identifies the page, it opens the store's search.
 */
export function storePageUrl({ platform, name, appId, storeGameId, storeSlug }: StoreGame): string {
	const query = encodeURIComponent(name);
	switch (platform) {
		case 'epic':
			return storeSlug
				? `https://store.epicgames.com/p/${encodeURIComponent(storeSlug)}`
				: `https://store.epicgames.com/browse?q=${query}`;
		case 'xbox':
			return storeGameId
				? `https://www.xbox.com/games/store/game/${encodeURIComponent(storeGameId)}`
				: `https://www.xbox.com/search?q=${query}`;
		case 'import': {
			// Its card carries a made-up app id when the player only typed a title.
			const imported = Number(storeGameId);
			return storePageUrl({ platform: 'steam', name, appId: imported > 0 ? imported : null });
		}
		case 'steam':
			return appId
				? `https://store.steampowered.com/app/${appId}`
				: `https://store.steampowered.com/search/?term=${query}`;
	}
}
