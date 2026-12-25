<script lang="ts">
	import type { TrendingGame } from '$lib/types';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { Rotation } from '$lib/rotation.svelte';

	let { games }: { games: TrendingGame[] } = $props();

	const rotation = new Rotation(() => games.length, 5000);
</script>

<div class="absolute top-0 left-0 h-full w-full">
	<div class="relative h-full w-full">
		<BackgroundGames {games} activeIndex={rotation.index} />

		{#if games.length > 0}
			<aside
				class="absolute top-0 right-0 z-20 flex h-full items-center"
				aria-labelledby="matched-games-title"
			>
				<div
					class="group relative flex max-h-full translate-x-[80%] flex-col rounded-2xl bg-card/0 p-6 transition-all duration-300 ease-in-out hover:translate-x-0 hover:bg-card/50 hover:backdrop-blur-md"
				>
					<div
						class="flex items-center justify-between gap-4 pb-6 opacity-0 transition-all duration-300 ease-in-out group-hover:opacity-100"
					>
						<h2 id="matched-games-title" class="text-base font-semibold">
							{m.landing_trending_title()}
						</h2>
					</div>

					<!-- The margins let the active game shift left without being clipped by the scroll area. -->
					<ul class="-mx-6 min-h-0 space-y-1 overflow-y-auto px-6 [scrollbar-width:thin]">
						{#each games as game, index (`${game.name}-${index}`)}
							<li>
								<button
									type="button"
									onclick={() => (rotation.index = index)}
									class="flex w-full cursor-pointer items-center justify-between rounded-xl p-2 text-left transition-all duration-300 ease-in-out hover:bg-primary {index ===
									rotation.index
										? '-translate-x-6'
										: ''}"
									aria-current={index === rotation.index ? 'true' : 'false'}
									aria-label={m.landing_trending_slide({ index: index + 1, name: game.name })}
								>
									<article class="flex w-full items-center gap-4">
										<div
											class="h-12 w-20 shrink-0 overflow-hidden rounded-md border border-border bg-background/60"
										>
											<GameCover url={game.imageUrl} alt="" width={80} iconClass="h-5 w-5" />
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
