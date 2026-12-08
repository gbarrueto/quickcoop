<script lang="ts">
	import { untrack } from 'svelte';
	import { Gamepad2 } from '@lucide/svelte';
	import type { TrendingGame } from '$lib/types';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';

	let {
		games,
		isLoading = false,
		isLive = false
	}: {
		games: TrendingGame[];
		isLoading?: boolean;
		isLive?: boolean;
	} = $props();

	let activeIndex = $state(0);

	$effect(() => {
		const count = games.length;
		if (count === 0) {
			activeIndex = 0;
			return;
		}
		if (untrack(() => activeIndex) >= count) {
			activeIndex = 0;
		}
		if (count <= 1) return;

		const timer = setInterval(() => {
			activeIndex = (untrack(() => activeIndex) + 1) % count;
		}, 5000);

		return () => clearInterval(timer);
	});
</script>

<div class="absolute top-0 left-0 h-full w-full">
	<div class="relative h-full w-full">
		<BackgroundGames {games} {activeIndex} />

		{#if games.length > 0}
			<aside
				class="absolute top-0 right-0 z-20 flex h-full items-center"
				aria-labelledby="matched-games-title"
			>
				<div
					class="group relative translate-x-[80%] rounded-2xl bg-card/0 p-6 transition-all duration-300 ease-in-out hover:translate-x-0 hover:bg-card/50 hover:backdrop-blur-md"
				>
					<div
						class="flex items-center justify-between gap-4 pb-6 opacity-0 transition-all duration-300 ease-in-out group-hover:opacity-100"
					>
						<h2 id="matched-games-title" class="text-base font-semibold">
							Trending Multiplayer Games
						</h2>
						<span
							class="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary"
						>
							{isLoading ? 'Refreshing...' : isLive ? 'Live now' : 'Trending'}
						</span>
					</div>

					<ul class="space-y-1">
						{#each games as game, index (`${game.name}-${index}`)}
							<li>
								<button
									type="button"
									onclick={() => (activeIndex = index)}
									class="flex w-full cursor-pointer items-center justify-between rounded-xl p-2 text-left transition-all duration-300 ease-in-out hover:bg-primary {index ===
									activeIndex
										? '-translate-x-[10%]'
										: ''}"
									aria-current={index === activeIndex ? 'true' : 'false'}
									aria-label={`Slide ${index + 1}: ${game.name}`}
								>
									<article class="flex w-full items-center gap-4">
										<div
											class="h-12 w-20 shrink-0 overflow-hidden rounded-md border border-border bg-background/60"
										>
											{#if game.imageUrl}
												<img
													src={game.imageUrl}
													alt=""
													class="h-full w-full object-cover"
													loading="lazy"
												/>
											{:else}
												<div class="flex h-full w-full items-center justify-center text-primary/70">
													<Gamepad2 class="h-5 w-5" />
												</div>
											{/if}
										</div>
										<p class="max-w-44 truncate text-sm font-medium">{game.name}</p>
									</article>
								</button>
							</li>
						{/each}
					</ul>
				</div>
			</aside>
		{/if}
	</div>
</div>
