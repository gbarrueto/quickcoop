<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { createVirtualizer } from '@tanstack/svelte-virtual';
	import LibraryGameCard from './LibraryGameCard.svelte';
	import type { GameCard } from '$lib/types';

	let {
		games,
		scrollEl,
		overlay,
		showPrice,
		isDimmed,
		onSelectGame
	}: {
		games: GameCard[];
		/** The element that scrolls the grid; the virtualizer reads its offset. */
		scrollEl: HTMLDivElement | null;
		/** Drawn over the bottom of each cover. */
		overlay?: Snippet<[GameCard]>;
		showPrice?: boolean;
		isDimmed?: (game: GameCard) => boolean;
		onSelectGame: (game: GameCard) => void;
	} = $props();

	let innerWidth = $state(0);
	let listEl = $state<HTMLDivElement | null>(null);

	/** Same breakpoints as the grid classes: 2 / sm 3 / xl 4 / 2xl 5 columns. */
	let columns = $derived(innerWidth >= 1536 ? 5 : innerWidth >= 1280 ? 4 : innerWidth >= 640 ? 3 : 2);

	/** Only the visible rows of cards are mounted; large libraries stay light to scroll. */
	let rows = $derived.by(() => {
		const all = games;
		const result: GameCard[][] = [];
		for (let i = 0; i < all.length; i += columns) result.push(all.slice(i, i + columns));
		return result;
	});

	// Every card has the same height (two-line title, one-line tags), so every row does too:
	// one row is measured whenever the width changes, instead of each row as it mounts, which
	// would force a layout on every scroll step.
	let listWidth = $state(0);
	let rowHeight = $state(280);

	// Covers are decoded only once the scroll slows down: a fast flick through a big library
	// would otherwise decode and upload every cover it passes. Rows mounted meanwhile show a
	// placeholder; rows that already show their covers keep them.
	const FAST_SCROLL_PX_PER_S = 2500;
	const SETTLE_MS = 150;
	let fastScroll = $state(false);
	let lastOffset = 0;
	let lastTime = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;

	function trackScrollSpeed(offset: number) {
		if (offset === lastOffset) return;
		const now = performance.now();
		const elapsed = Math.max(now - lastTime, 1);
		const speed = (Math.abs(offset - lastOffset) / elapsed) * 1000;
		lastOffset = offset;
		lastTime = now;
		clearTimeout(settleTimer);
		// A lone step after a pause is a jump, such as back to the top, not a flick.
		if (elapsed < SETTLE_MS && speed > FAST_SCROLL_PX_PER_S) {
			fastScroll = true;
			settleTimer = setTimeout(() => (fastScroll = false), SETTLE_MS);
		} else {
			fastScroll = false;
		}
	}

	const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
		count: 0,
		getScrollElement: () => scrollEl,
		estimateSize: () => rowHeight,
		overscan: 4,
		onChange: (instance) => trackScrollSpeed(instance.scrollOffset ?? 0)
	});

	let previousRowsWithCovers = new Set<number>();
	let rowsWithCovers = $derived.by(() => {
		const mounted = $virtualizer.getVirtualItems().map((row) => row.index);
		previousRowsWithCovers = new Set(
			fastScroll ? mounted.filter((index) => previousRowsWithCovers.has(index)) : mounted
		);
		return previousRowsWithCovers;
	});

	$effect(() => () => clearTimeout(settleTimer));

	/** Distance from the top of the scrolled content to the grid; it moves as content above changes. */
	let scrollMargin = $state(0);
	$effect(() => {
		const content = scrollEl?.firstElementChild;
		if (!scrollEl || !listEl || !content) return;
		const scroller = scrollEl;
		const list = listEl;
		const observer = new ResizeObserver(() => {
			scrollMargin = Math.round(
				list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
			);
		});
		observer.observe(content);
		return () => observer.disconnect();
	});

	$effect(() => {
		const options = {
			count: rows.length,
			estimateSize: () => rowHeight,
			scrollMargin
		};
		// Read the store untracked: setOptions republishes it, which would rerun this effect.
		const instance = untrack(() => $virtualizer);
		instance.setOptions(options);
		instance.measure();
	});

	$effect(() => {
		if (!listWidth || rows.length === 0) return;
		void columns;
		void tick().then(() => {
			const height = listEl?.querySelector<HTMLElement>('[data-index]')?.offsetHeight;
			if (height && height !== rowHeight) rowHeight = height;
		});
	});
</script>

<div
	bind:this={listEl}
	bind:clientWidth={listWidth}
	class="relative w-full"
	style:height="{$virtualizer.getTotalSize()}px"
>
	{#each $virtualizer.getVirtualItems() as row (row.key)}
		{@const showCover = rowsWithCovers.has(row.index)}
		<div
			data-index={row.index}
			class="absolute top-0 left-0 grid w-full gap-3 pb-3"
			style:grid-template-columns="repeat({columns}, minmax(0, 1fr))"
			style:transform="translateY({row.start - $virtualizer.options.scrollMargin}px)"
		>
			{#each rows[row.index] ?? [] as game (`${game.platform}-${game.storeGameId}-${game.appId}`)}
				<LibraryGameCard {game} {showCover} {overlay} {showPrice} dimmed={isDimmed?.(game)} {onSelectGame} />
			{/each}
		</div>
	{/each}
</div>

<svelte:window bind:innerWidth />
