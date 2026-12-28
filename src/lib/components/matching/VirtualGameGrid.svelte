<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { createVirtualizer } from '@tanstack/svelte-virtual';
	import LibraryGameCard, { CARD_COVER } from './LibraryGameCard.svelte';
	import { CoverPreloader } from '$lib/cover-loading';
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

	/** The first cards come in one after another; those mounted later, by scrolling, do not. */
	const ENTRANCE_MS = 1000;
	let entering = $state(true);
	$effect(() => {
		const timer = setTimeout(() => (entering = false), ENTRANCE_MS);
		return () => clearTimeout(timer);
	});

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

	// New covers are downloaded only once the scroll slows down: a fast flick through a big
	// library would otherwise request every cover it passes.
	const FAST_SCROLL_PX_PER_S = 2500;
	const SETTLE_MS = 150;
	const LOOKAHEAD_SCREENS = 3;
	let fastScroll = $state(false);
	let lastOffset = 0;
	let goingUp = false;
	let lastTime = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;

	function trackScrollSpeed(offset: number) {
		if (offset === lastOffset) return;
		const now = performance.now();
		const elapsed = Math.max(now - lastTime, 1);
		const speed = (Math.abs(offset - lastOffset) / elapsed) * 1000;
		goingUp = offset < lastOffset;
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

	const preloader = new CoverPreloader(CARD_COVER);
	$effect(() => () => preloader.request([]));

	$effect(() => {
		const mounted = $virtualizer.getVirtualItems();
		if (fastScroll || mounted.length === 0) {
			preloader.request([]);
			return;
		}
		const screen = $virtualizer.scrollRect?.height ?? 0;
		const top = ($virtualizer.scrollOffset ?? 0) - scrollMargin;
		const ahead = goingUp
			? rows
					.slice(Math.max(0, Math.floor((top - LOOKAHEAD_SCREENS * screen) / rowHeight)), mounted[0].index)
					.toReversed()
			: rows.slice(
					mounted[mounted.length - 1].index + 1,
					Math.max(0, Math.ceil((top + (1 + LOOKAHEAD_SCREENS) * screen) / rowHeight))
				);
		preloader.request(ahead.flat().flatMap((game) => game.imageUrl || []));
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
		<div
			data-index={row.index}
			class="absolute top-0 left-0 grid w-full gap-3 pb-3"
			style:grid-template-columns="repeat({columns}, minmax(0, 1fr))"
			style:transform="translateY({row.start - $virtualizer.options.scrollMargin}px)"
		>
			{#each rows[row.index] ?? [] as game, column (`${game.platform}-${game.storeGameId}-${game.appId}`)}
				<LibraryGameCard {game} enterOrder={entering ? row.index + column : null} deferCover={fastScroll} {overlay} {showPrice} dimmed={isDimmed?.(game)} {onSelectGame} />
			{/each}
		</div>
	{/each}
</div>

<svelte:window bind:innerWidth />
