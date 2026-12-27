<script lang="ts" module>
	import Check from '@lucide/svelte/icons/check';
	import Lock from '@lucide/svelte/icons/lock';

	export { node };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		steps,
		current,
		children
	}: {
		/** How many equal columns `children` lays the nodes out in. */
		steps: number;
		/** Index of the step reached. */
		current: number;
		children: Snippet;
	} = $props();

	/** Starts empty so the fill grows to the step once the track is on screen. */
	let drawn = $state(false);
	$effect(() => {
		const frame = requestAnimationFrame(() => (drawn = true));
		return () => cancelAnimationFrame(frame);
	});
</script>

{#snippet node(reached: boolean, isCurrent: boolean)}
	<span
		class="relative z-10 grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,color,box-shadow] duration-500 {reached
			? 'bg-secondary text-background'
			: 'bg-card text-muted-foreground shadow-[inset_0_0_0_2px_var(--color-border)]'} {isCurrent
			? 'ring-4 ring-secondary/25'
			: ''}"
	>
		{#if reached}
			<Check class="h-4.5 w-4.5" strokeWidth={3} aria-hidden="true" />
		{:else}
			<Lock class="h-4 w-4" aria-hidden="true" />
		{/if}
	</span>
{/snippet}

<div class="relative">
	<!-- The rail runs between the first and the last node, the centers of the outer columns. -->
	<span
		aria-hidden="true"
		style:inset-inline="{50 / steps}%"
		class="absolute top-[14px] h-2 overflow-hidden rounded-full bg-foreground/10 shadow-inset-well"
	>
		<span
			class="access-track-fill block h-full rounded-full"
			style:width="{drawn ? (current / (steps - 1)) * 100 : 0}%"
		></span>
	</span>
	{@render children()}
</div>
