<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	let {
		id,
		title,
		count,
		description,
		aside,
		open = $bindable(),
		children
	}: {
		/** The id of the section's element, to scroll to it. */
		id: string;
		title: string;
		count: number;
		description?: string;
		/** Shown beside the heading while the section is open. */
		aside?: Snippet;
		open: boolean;
		children: Snippet;
	} = $props();

	let titleId = $derived(`${id}-title`);
</script>

<section {id} aria-labelledby={titleId} class="flex scroll-mt-(--matching-top) flex-col gap-4 pt-8">
	<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
	<div class="flex flex-col gap-1">
		<h3 id={titleId} class="text-xl font-bold tracking-tight text-foreground">
			<button
				type="button"
				aria-expanded={open}
				onclick={() => (open = !open)}
				class="flex w-full cursor-pointer items-center gap-2 text-left transition-colors hover:text-secondary"
			>
				<ChevronDown
					class="h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none {open
						? ''
						: '-rotate-90'}"
					aria-hidden="true"
				/>
				{title}
				<span class="text-sm font-normal text-muted-foreground tabular-nums">{count}</span>
			</button>
		</h3>
		{#if description && open}
			<p class="text-sm text-muted-foreground">{description}</p>
		{/if}
	</div>
	{#if open}
		{@render aside?.()}
	{/if}
	</div>
	{#if open}
		{@render children()}
	{/if}
</section>
