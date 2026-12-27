<script lang="ts" module>
	import type { CoverSize } from '$lib/cover-loading';

	/** Cover size for one card; `sizes` follows the grid's 2 / 3 / 4 / 5 columns. */
	export const CARD_COVER: CoverSize = {
		width: 480,
		sizes: '(min-width: 1536px) 20vw, (min-width: 1280px) 25vw, (min-width: 640px) 33vw, 50vw'
	};
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { storePricesStore } from '$lib/stores/store-prices.svelte';
	import type { GameCard } from '$lib/types';

	let {
		game,
		deferCover,
		overlay,
		showPrice = true,
		dimmed = false,
		enterOrder = null,
		onSelectGame
	}: {
		game: GameCard;
		/** Leaves a cover that was never loaded as a placeholder, while the grid scrolls fast. */
		deferCover: boolean;
		/** Drawn over the bottom of the cover. */
		overlay?: Snippet<[GameCard]>;
		showPrice?: boolean;
		/** Fades the card so that others stand out. */
		dimmed?: boolean;
		/** Its place in the entrance of the grid, or null to show at once. */
		enterOrder?: number | null;
		onSelectGame: (game: GameCard) => void;
	} = $props();

	let formattedPrice = $derived(
		storePricesStore.formattedPrice(game.platform === 'steam' ? game.appId : null, game.price)
	);
	let displayTags = $derived((game.tags.length > 0 ? game.tags : (game.coopModes ?? [])).slice(0, 2));
</script>

<button
	type="button"
	onclick={() => onSelectGame(game)}
	style:--i={enterOrder}
	class="{enterOrder === null ? '' : 'reveal'} group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-background/55 text-left transition-[color,background-color,border-color,opacity] [contain:layout_paint_style] hover:border-primary/70 hover:bg-background/80 focus-visible:outline-2 focus-visible:outline-ring {dimmed
		? 'opacity-25'
		: ''}"
>
	<div class="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
		<GameCover
			url={game.imageUrl}
			alt={game.name}
			{...CARD_COVER}
			lazy={false}
			deferred={deferCover}
			rating={game.rating}
			price={showPrice ? formattedPrice : null}
			chipSize="sm"
		>
			{#snippet badge()}
				<PlatformBadge
					platform={game.platform}
					family={game.platform === 'steam' && matchingStore.borrowedAppIds.has(game.appId)}
					account={matchingStore.secondAccountOf.get(`${game.platform}:${game.appId}`)}
					alsoOn={matchingStore.otherStoresOf(game)}
				/>
			{/snippet}
		</GameCover>
		{@render overlay?.(game)}
	</div>

	<div class="flex flex-1 flex-col justify-between gap-2 p-2.5">
		<h3
			class="line-clamp-2 min-h-[2lh] text-xs font-semibold leading-snug text-foreground group-hover:text-secondary sm:text-sm"
			title={game.name}
		>
			{game.name}
		</h3>

		<div class="flex h-5 min-w-0 gap-1 overflow-hidden">
			{#each displayTags as tag (tag)}
				<span
					class="min-w-0 truncate rounded-md border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[10px] text-muted-foreground"
				>
					{tag}
				</span>
			{/each}
		</div>
	</div>
</button>
