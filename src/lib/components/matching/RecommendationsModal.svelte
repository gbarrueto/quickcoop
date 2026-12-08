<script lang="ts">
	import { Gamepad2, Loader2, Sparkles, Star } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';

	let {
		open = $bindable(false)
	}: {
		open: boolean;
	} = $props();

	let brokenImages = $state<Record<string, boolean>>({});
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

		{#if matchingStore.loadingRecommendations && matchingStore.recommendedGames.length === 0}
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
					{@const imageKey = `${game.appId}-${game.name}`}
					<article
						class="flex flex-col overflow-hidden rounded-xl border border-border/70 bg-background/55 transition-colors hover:border-quaternary/60"
					>
						<div class="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
							{#if game.imageUrl && !brokenImages[imageKey]}
								<img
									src={game.imageUrl}
									alt={game.name}
									loading="lazy"
									onerror={() => {
										brokenImages = { ...brokenImages, [imageKey]: true };
									}}
									class="h-full w-full object-cover"
								/>
							{:else}
								<div class="flex h-full w-full items-center justify-center text-muted-foreground">
									<Gamepad2 class="h-7 w-7 opacity-60" />
								</div>
							{/if}

							<div class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/75 to-transparent"></div>

							{#if game.rating !== null}
								<span
									class="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full border border-secondary/40 bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-secondary"
								>
									<Star class="h-3 w-3 fill-secondary text-secondary" />
									{Math.round(game.rating)}%
								</span>
							{/if}

							{#if game.price && game.price !== '—'}
								<span
									class="absolute right-2 bottom-2 rounded-md px-2 py-0.5 text-[11px] font-semibold backdrop-blur-xs {game.price ===
									'Owned'
										? 'bg-primary/85 text-foreground'
										: 'bg-black/75 text-foreground'}"
								>
									{game.price}
								</span>
							{/if}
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
