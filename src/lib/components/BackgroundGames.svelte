<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import BlurredCover from './BlurredCover.svelte';

	let {
		games,
		activeIndex,
		tintClass = 'bg-[#575466]/70'
	}: {
		games: Array<{ imageUrl?: string }>;
		activeIndex: number;
		/** What covers the image, so that the content over it can be read. */
		tintClass?: string;
	} = $props();

	const CROSSFADE_MS = 700;

	let url = $derived(games[activeIndex]?.imageUrl);
</script>

<div class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
	{#key url}
		{#if url}
			<div
				class="absolute inset-0"
				transition:fade={{ duration: prefersReducedMotion.current ? 0 : CROSSFADE_MS }}
			>
				<BlurredCover {url} />
			</div>
		{/if}
	{/key}
	<div class="absolute inset-0 {tintClass}"></div>
</div>
