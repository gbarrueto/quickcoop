<script lang="ts">
	import type { TrendingGame } from '$lib/types';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { Rotation } from '$lib/rotation.svelte';

	let { games, loading }: { games: TrendingGame[]; loading: boolean } = $props();

	const rotation = new Rotation(() => games.length, 5000);
</script>

<div class="absolute top-0 left-0 h-full w-full">
	<div class="relative h-full w-full">
		<BackgroundGames {games} activeIndex={rotation.index} />

		{#if loading}
			<div
				aria-hidden="true"
				class="skeleton-region pointer-events-none absolute inset-x-0 bottom-0 flex gap-2 overflow-hidden px-4 pb-4 lg:inset-y-0 lg:right-0 lg:left-auto lg:flex-col lg:justify-center lg:gap-5 lg:p-0"
			>
				{#each Array.from({ length: 8 }) as _, index (index)}
					<span
						class="skeleton h-12 w-20 shrink-0 rounded-md lg:-mr-10"
						style:--i={index}
					></span>
				{/each}
			</div>
		{:else if games.length > 0}
			<!-- Its box also covers the page's buttons, so only the list itself takes the pointer. -->
			<aside
				class="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center lg:top-0 lg:left-auto lg:h-full"
				aria-labelledby="matched-games-title"
			>
				<div
					class="group pointer-events-auto relative flex max-h-full min-w-0 flex-col transition-all duration-300 ease-in-out max-lg:w-full lg:translate-x-[80%] lg:rounded-2xl lg:bg-card/0 lg:p-6 lg:hover:translate-x-0 lg:hover:bg-card/50 lg:hover:backdrop-blur-md"
				>
					<div
						class="flex items-center justify-between gap-4 pb-6 opacity-0 transition-all duration-300 ease-in-out group-hover:opacity-100 max-lg:sr-only"
					>
						<h2 id="matched-games-title" class="text-base font-semibold">
							{m.landing_trending_title()}
						</h2>
					</div>

					<!-- The margins let the active game shift left without being clipped by the scroll area. -->
					<ul
						class="flex min-h-0 gap-2 overflow-x-auto px-4 pb-4 [scrollbar-width:none] lg:-mx-6 lg:block lg:space-y-1 lg:overflow-x-visible lg:overflow-y-auto lg:px-6 lg:pb-0 lg:[scrollbar-width:thin]"
					>
						{#each games as game, index (`${game.name}-${index}`)}
							<li class="reveal shrink-0" style:--i={index}>
								<button
									type="button"
									onclick={() => (rotation.index = index)}
									class="flex w-full cursor-pointer items-center justify-between rounded-xl text-left transition-all duration-300 ease-in-out lg:p-2 lg:hover:bg-primary {index ===
									rotation.index
										? 'lg:-translate-x-6'
										: 'max-lg:opacity-60'}"
									aria-current={index === rotation.index ? 'true' : 'false'}
									aria-label={game.name}
								>
									<article class="flex w-full items-center gap-4">
										<div
											class="h-12 w-20 shrink-0 overflow-hidden rounded-md border border-border bg-background/60"
										>
											<GameCover url={game.imageUrl} alt="" width={80} iconClass="h-5 w-5" />
										</div>
										<p class="max-w-44 truncate text-sm font-medium max-lg:hidden">{game.name}</p>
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
