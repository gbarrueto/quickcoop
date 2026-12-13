import type { LibrarySource } from '$lib/domain/matching';
import type { Platform } from '$lib/types';

export const PLATFORM_ICONS: Record<Exclude<Platform, 'import'>, { src: string; alt: string }> = {
	steam: { src: '/steam-svgrepo-com.svg', alt: 'Steam' },
	epic: { src: '/epic-games-svgrepo-com.svg', alt: 'Epic Games' },
	xbox: { src: '/xbox-fill-svgrepo-com.svg', alt: 'Game Pass' }
};

export const SOURCE_META: Record<LibrarySource, { label: string; color: string }> = {
	steam: { label: 'Steam', color: 'oklch(62% 0.13 255)' },
	epic: { label: 'Epic', color: 'oklch(88% 0.01 270)' },
	gamepass: { label: 'Game Pass', color: 'var(--secondary)' },
	import: { label: 'Imported list', color: 'var(--quaternary)' }
};
