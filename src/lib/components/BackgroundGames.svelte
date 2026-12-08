<script lang="ts">
	import { Gamepad2 } from '@lucide/svelte';

	let {
		games,
		activeIndex
	}: {
		games: Array<{ name: string; imageUrl?: string }>;
		activeIndex: number;
	} = $props();
</script>

<div class="pointer-events-none absolute top-0 left-0 h-full w-full">
	<div class="relative h-full w-full overflow-hidden">
		{#each games as game, index (`${game.name}-${index}`)}
			<div
				class="absolute inset-0 transition-opacity duration-700 ease-in-out {index === activeIndex
					? 'opacity-100'
					: 'opacity-0'}"
			>
				{#if game.imageUrl}
					<img
						src={game.imageUrl}
						alt=""
						class="absolute top-1/2 left-1/2 block h-full w-full -translate-x-1/2 -translate-y-1/2 scale-110 object-cover blur-md"
						loading="lazy"
					/>
				{:else}
					<div class="absolute flex h-full w-full items-center justify-center">
						<Gamepad2 class="h-5 w-5" />
					</div>
				{/if}
			</div>
		{/each}
	</div>
	<div class="absolute top-0 left-0 h-full w-full bg-[#575466]/70"></div>
</div>
