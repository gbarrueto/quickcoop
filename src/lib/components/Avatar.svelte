<script lang="ts">
	import { hashIdFromString } from '$lib/domain/matching';

	let {
		seed,
		initials,
		url = null,
		background,
		class: className = 'h-9 w-9 text-sm'
	}: {
		/** Stable id that picks the fallback color. */
		seed: string;
		initials: string;
		url?: string | null;
		/** Overrides the color derived from `seed`. */
		background?: string;
		class?: string;
	} = $props();

	let brokenUrl = $state<string | null>(null);
</script>

<span
	aria-hidden="true"
	class="flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold {className}"
	style="background: {background ?? `oklch(44% 0.13 ${hashIdFromString(seed) % 360})`}"
>
	{#if url && brokenUrl !== url}
		<img
			src={url}
			alt=""
			loading="lazy"
			class="h-full w-full object-cover"
			onerror={() => (brokenUrl = url)}
		/>
	{:else}
		{initials}
	{/if}
</span>
