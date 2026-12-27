<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Star from '@lucide/svelte/icons/star';
	import { brokenCovers, coverImage, loadedCovers } from '$lib/cover-loading';
	import * as m from '$lib/paraglide/messages.js';

	let {
		url,
		alt,
		width,
		sizes,
		deferred = false,
		lazy = true,
		rating = null,
		price = null,
		priceHighlight = false,
		chipSize = 'md',
		iconClass = 'h-8 w-8',
		badge
	}: {
		url: string | null | undefined;
		alt: string;
		/** Width in CSS pixels to request from CDNs that can resize. */
		width: number;
		sizes?: string;
		/** Show a placeholder instead of loading an image that was never loaded. */
		deferred?: boolean;
		lazy?: boolean;
		rating?: number | null;
		price?: string | null;
		priceHighlight?: boolean;
		chipSize?: 'sm' | 'md';
		iconClass?: string;
		badge?: Snippet;
	} = $props();

	let showImage = $derived(Boolean(url) && !brokenCovers.has(url ?? ''));
	let image = $derived(coverImage(url ?? '', { width, sizes }));
	let loaded = $derived(loadedCovers.has(image.src));
	/** Whether it was loaded before this card showed it: then it appears without a fade. */
	let seenBefore = $derived.by(() => {
		const { src } = image;
		return untrack(() => loadedCovers.has(src));
	});
	let chipText = $derived(chipSize === 'sm' ? 'text-[10px]' : 'text-[11px]');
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

{#if rating !== null || price || badge}
	<div
		class="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/75 to-transparent"
	></div>
{/if}

{#if badge}
	<div class="absolute top-2 left-2">{@render badge()}</div>
{/if}

{#if rating !== null}
	<span
		class="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full border border-secondary/40 bg-black/80 px-1.5 py-0.5 font-semibold text-secondary {chipText}"
		title={m.common_review_score()}
	>
		<Star class="{chipSize === 'sm' ? 'h-2.5 w-2.5' : 'h-3 w-3'} fill-secondary text-secondary" />
		{Math.round(rating)}%
	</span>
{/if}

{#if price}
	<span
		class="absolute right-2 bottom-1.5 rounded-md px-1.5 py-0.5 font-medium text-foreground {chipText} {priceHighlight
			? 'bg-primary/85'
			: 'bg-black/80'}"
	>
		{price}
	</span>
{/if}
