<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronDown } from '@lucide/svelte';

	let {
		title,
		count,
		description,
		open = $bindable(),
		children
	}: {
		title: string;
		count: number;
		description?: string;
		open: boolean;
		children: Snippet;
	} = $props();

	const id = $props.id();
</script>

<section aria-labelledby={id} class="flex flex-col gap-3 border-t border-border/60 pt-4">
	<div class="flex flex-col gap-1">
		<h3 {id} class="text-base font-semibold text-foreground">
			<button
				type="button"
				aria-expanded={open}
				onclick={() => (open = !open)}
				class="flex w-full cursor-pointer items-center gap-2 text-left transition-colors hover:text-secondary"
			>
				<ChevronDown
					class="h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none {open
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
		{@render children()}
	{/if}
</section>
