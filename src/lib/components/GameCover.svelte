<script lang="ts">
	import { untrack } from 'svelte';
	import Gamepad2 from '~icons/ph/game-controller-fill';
	import { brokenCovers, coverImage, loadedCovers } from '$lib/cover-loading';

	let {
		url,
		alt,
		width,
		sizes,
		deferred = false,
		lazy = true,
		iconClass = 'h-8 w-8'
	}: {
		url: string | null | undefined;
		alt: string;
		/** Width in CSS pixels to request from CDNs that can resize. */
		width: number;
		sizes?: string;
		/** Show a placeholder instead of loading an image that was never loaded. */
		deferred?: boolean;
		lazy?: boolean;
		iconClass?: string;
	} = $props();

	let showImage = $derived(Boolean(url) && !brokenCovers.has(url ?? ''));
	let image = $derived(coverImage(url ?? '', { width, sizes }));
	let loaded = $derived(loadedCovers.has(image.src));
	/** Whether it was loaded before this card showed it: then it appears without a fade. */
	let seenBefore = $derived.by(() => {
		const { src } = image;
		return untrack(() => loadedCovers.has(src));
	});
</script>

{#if url && showImage}
	<div class="h-full w-full {loaded || deferred ? 'bg-muted/60' : 'skeleton rounded-none'}">
		{#if loaded || !deferred}
			<!-- An image seen before is decoded with the card, or it would blink when the card remounts. -->
			<img
				{...image}
				{alt}
				loading={lazy && !seenBefore ? 'lazy' : undefined}
				decoding={seenBefore ? 'sync' : 'async'}
				onload={() => loadedCovers.add(image.src)}
				onerror={() => brokenCovers.add(url)}
				class="h-full w-full object-cover {seenBefore
					? ''
					: 'transition-opacity duration-200 motion-reduce:transition-none'} {loaded
					? ''
					: 'opacity-0'}"
			/>
		{/if}
	</div>
{:else}
	<div class="flex h-full w-full items-center justify-center bg-muted/50 text-muted-foreground">
		<Gamepad2 class="{iconClass} opacity-60" />
	</div>
{/if}
