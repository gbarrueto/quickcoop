<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		description,
		bodyClass = 'flex flex-col gap-4',
		children
	}: {
		title: string;
		description?: string;
		/** Layout of the right-hand column. */
		bodyClass?: string;
		children: Snippet;
	} = $props();
</script>

<section class="flex flex-wrap gap-x-12 gap-y-4">
	<div class="flex flex-[1_1_220px] flex-col gap-1.5">
		<h2 class="text-[17px] font-semibold">{title}</h2>
		{#if description}
			<p class="text-sm text-muted-foreground">{description}</p>
		{/if}
	</div>
	<div class="flex-[999_1_420px] {bodyClass}">
		{@render children()}
	</div>
</section>
