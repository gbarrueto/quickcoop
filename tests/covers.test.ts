import { describe, expect, it } from 'vitest';
import { coverImageUrl } from '../src/lib/domain/covers';

describe('coverImageUrl', () => {
	it('asks Epic and Microsoft for a smaller cover without dropping the query it already has', () => {
		const epic = new URL(
			coverImageUrl('https://cdn1.epicgames.com/offer/abc/cover-1200x1600.jpg?t=42', 480)
		);
		expect(epic.searchParams.get('w')).toBe('480');
		expect(epic.searchParams.get('resize')).toBe('1');
		expect(epic.searchParams.get('t')).toBe('42');

		const xbox = new URL(coverImageUrl('https://store-images.s-microsoft.com/image/apps.1.2', 480));
		expect(xbox.searchParams.get('w')).toBe('480');
	});

	it('leaves Steam covers and broken URLs as they are', () => {
		const steam =
			'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/550/header.jpg?t=1';
		expect(coverImageUrl(steam, 480)).toBe(steam);
		expect(coverImageUrl('', 480)).toBe('');
	});
});
