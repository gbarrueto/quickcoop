import { expect, it } from 'vitest';
import { toImportedGameCard } from '../src/lib/domain/matching';
import { storePageUrl } from '../src/lib/domain/store-links';

it('sends an imported title without a Steam id to the search, not to the page of another game', () => {
	expect(storePageUrl(toImportedGameCard({ title: 'Deep Rock' }))).toBe(
		'https://store.steampowered.com/search/?term=Deep%20Rock'
	);
	expect(storePageUrl(toImportedGameCard({ title: 'Portal 2', appId: 620 }))).toBe(
		'https://store.steampowered.com/app/620'
	);
});
