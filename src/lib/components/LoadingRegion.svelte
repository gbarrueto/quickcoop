<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		class: className = '',
		children
	}: {
		/** Read out in place of the shapes. */
		label: string;
		class?: string;
		/** Blocks with the `skeleton` class, laid out like the content they stand for. */
		children: Snippet;
	} = $props();
</script>

<div role="status" class="skeleton-region {className}">
	<span class="sr-only">{label}</span>
	{@render children()}
</div>
