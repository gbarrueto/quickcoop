<script lang="ts">
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import { coverImageUrl } from '$lib/domain/covers';

	let {
		games,
		activeIndex
	}: {
		games: Array<{ imageUrl?: string }>;
		activeIndex: number;
	} = $props();

	const CROSSFADE_MS = 700;
	// The cover is blurred across the screen, so a small one looks the same and decodes faster.
	const BLURRED_COVER_WIDTH = 480;
</script>

<div class="pointer-events-none absolute top-0 left-0 h-full w-full">
	<div class="relative h-full w-full overflow-hidden">
		{#key activeIndex}
			{@const game = games[activeIndex]}
			{#if game}
				<div
					class="absolute inset-0"
					transition:fade={{ duration: prefersReducedMotion.current ? 0 : CROSSFADE_MS }}
				>
					{#if game.imageUrl}
						<img
							src={coverImageUrl(game.imageUrl, BLURRED_COVER_WIDTH)}
							alt=""
							class="absolute top-1/2 left-1/2 block h-full w-full -translate-x-1/2 -translate-y-1/2 scale-110 object-cover blur-md"
							loading="lazy"
							decoding="async"
						/>
					{:else}
						<div class="absolute flex h-full w-full items-center justify-center">
							<Gamepad2 class="h-5 w-5" />
						</div>
					{/if}
				</div>
			{/if}
		{/key}
	</div>
	<div class="absolute top-0 left-0 h-full w-full bg-[#575466]/70"></div>
</div>
