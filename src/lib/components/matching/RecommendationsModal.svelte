<script lang="ts">
	import { Gamepad2, Loader2, Sparkles } from '@lucide/svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { storePricesStore } from '$lib/stores/store-prices.svelte';
	import { formatGamePrice } from '$lib/domain/matching';
	import type { RecommendedGame } from '$lib/types';

	let {
		open = $bindable(false)
	}: {
		open: boolean;
	} = $props();

	/** The price label: from the player's Steam store once read, otherwise the catalog label. */
	function priceLabel(game: RecommendedGame): string | null {
		const catalog = game.price && game.price !== '—' ? game.price : null;
		if (!game.steamAppId || catalog === 'Free' || catalog === 'Owned') return catalog;
		const regional = storePricesStore.lookup(game.steamAppId);
		if (regional.state === 'loading') return null;
		if (regional.state === 'unavailable') return catalog;
		return formatGamePrice(regional.price);
	}
</script>

<Modal bind:open maxWidthClass="max-w-3xl">
	<div class="space-y-4 p-5 sm:p-6">
		<header class="space-y-1 pr-6">
			<div class="flex items-center gap-2">
				<Sparkles class="h-5 w-5 text-quaternary" />
				<h2 class="text-lg font-semibold text-foreground">Recommended for your squad</h2>
			</div>
			<p class="text-xs text-muted-foreground">
				Based on your most-played genres and tags across your connected libraries.
			</p>
		</header>

		{#if libraryStore.loadingRecommendations && matchingStore.recommendedGames.length === 0}
			<div class="flex flex-col items-center justify-center gap-2 py-14 text-muted-foreground">
				<Loader2 class="h-6 w-6 animate-spin text-quaternary" />
				<span class="text-xs">Building personalized recommendations...</span>
			</div>
		{:else if matchingStore.recommendedGames.length === 0}
			<div class="flex flex-col items-center justify-center gap-2 py-14 text-center">
				<Gamepad2 class="h-7 w-7 text-muted-foreground/70" />
				<p class="text-sm font-medium text-foreground">No recommendations available yet</p>
				<p class="max-w-sm text-xs text-muted-foreground">
					Load games from a connected library so we can tailor co-op and multiplayer picks for you.
				</p>
			</div>
		{:else}
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				{#each matchingStore.recommendedGames as game (`${game.appId}-${game.name}`)}
					<article
						class="flex flex-col overflow-hidden rounded-xl border border-border/70 bg-background/55 transition-colors hover:border-quaternary/60"
					>
						<div class="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
							<GameCover
								url={game.imageUrl}
								alt={game.name}
								width={480}
								sizes="(min-width: 640px) 360px, 100vw"
								iconClass="h-7 w-7"
								rating={game.rating}
								price={priceLabel(game)}
								priceHighlight={game.price === 'Owned'}
							/>
						</div>

						<div class="flex flex-1 flex-col gap-2 p-3.5">
							<h3 class="text-sm font-semibold text-foreground">{game.name}</h3>

							{#if game.categories.length > 0}
								<div class="flex flex-wrap gap-1">
									{#each game.categories.slice(0, 4) as category (category)}
										<span
											class="rounded-md border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[10px] text-muted-foreground"
										>
											{category}
										</span>
									{/each}
								</div>
							{/if}

							{#if game.description}
								<p class="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
									{game.description}
								</p>
							{/if}
						</div>
					</article>
				{/each}
			</div>
		{/if}
	</div>
</Modal>
