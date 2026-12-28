<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { coverImageUrl } from '$lib/domain/covers';
	import type { TrendingGame } from '$lib/types';

	/** A honeycomb with game covers in some of its cells, a few of them bright at a time. */
	let { games }: { games: TrendingGame[] } = $props();

	const NARROW_SCREEN = 640;
	const GAP = 8;
	/** Out of ten cells, how many hold a cover. */
	const COVERS_IN_TEN = 5;
	const LIT_SHARE = 0.16;
	const LIGHT_EVERY_MS = 2200;
	const COVER_WIDTH = 240;

	let width = $state(0);
	let height = $state(0);
	let inView = $state(false);
	let lit = $state.raw(new Set<string>());

	let covers = $derived(games.flatMap((game) => (game.imageUrl ? [game.imageUrl] : [])));
	let cellWidth = $derived(width < NARROW_SCREEN ? 92 : 148);
	let cellHeight = $derived((cellWidth * 2) / Math.sqrt(3));

	/** The same number for the same cell, so that a resize does not reshuffle the wall. */
	function scatter(row: number, col: number) {
		const wave = Math.sin(row * 127.1 + col * 311.7) * 43758.5453;
		return wave - Math.floor(wave);
	}

	let cells = $derived.by(() => {
		if (!width || !height) return [];
		const stepX = cellWidth + GAP;
		const stepY = cellHeight * 0.75 + GAP;
		const reach = Math.ceil(width / 2 / stepX) + 1;
		return Array.from({ length: Math.ceil(height / stepY) + 1 }, (_, row) =>
			Array.from({ length: reach * 2 + 1 }, (_cell, index) => {
				const col = index - reach;
				const hasCover = covers.length > 0 && scatter(row, col) * 10 < COVERS_IN_TEN;
				return {
					key: `${row}:${col}`,
					x: width / 2 + col * stepX + (row % 2 ? stepX / 2 : 0) - cellWidth / 2,
					y: row * stepY - cellHeight / 2,
					// Steps through the list, so that neighbors do not repeat a cover.
					cover: hasCover ? covers.at((row * 3 + col * 2) % covers.length) : null
				};
			})
		).flat();
	});

	$effect(() => {
		if (!inView || prefersReducedMotion.current) return;
		const withCover = cells.filter((cell) => cell.cover);
		const light = () => {
			lit = new Set(
				withCover.filter(() => Math.random() < LIT_SHARE).map((cell) => cell.key)
			);
		};
		light();
		const timer = setInterval(light, LIGHT_EVERY_MS);
		return () => clearInterval(timer);
	});

	function watchView(node: HTMLElement) {
		const observer = new IntersectionObserver(([entry]) => (inView = entry.isIntersecting));
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<div
	class="wall absolute inset-0 overflow-hidden"
	aria-hidden="true"
	bind:clientWidth={width}
	bind:clientHeight={height}
	{@attach watchView}
>
	{#each cells as cell (cell.key)}
		<span
			class="cell"
			class:is-lit={lit.has(cell.key)}
			class:has-cover={cell.cover}
			style:width="{cellWidth}px"
			style:height="{cellHeight}px"
			style:left="{cell.x}px"
			style:top="{cell.y}px"
		>
			{#if cell.cover}
				<img
					src={coverImageUrl(cell.cover, COVER_WIDTH)}
					alt=""
					loading="lazy"
					decoding="async"
					class="h-full w-full object-cover"
				/>
			{/if}
		</span>
	{/each}
</div>

<style>
	.wall {
		mask-image: linear-gradient(to bottom, transparent, black 14rem, black calc(100% - 8rem), transparent);
	}
	.cell {
		position: absolute;
		clip-path: polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%);
		background: color-mix(in oklch, var(--color-primary) 11%, transparent);
	}
	.has-cover {
		opacity: 0.15;
		transition: opacity 1600ms ease-in-out;
	}
	.has-cover.is-lit {
		opacity: 0.5;
	}
	.has-cover:hover {
		opacity: 0.9;
		transition-duration: 200ms;
	}
	@media (prefers-reduced-motion: reduce) {
		.has-cover {
			opacity: 0.25;
			transition: none;
		}
	}
</style>
