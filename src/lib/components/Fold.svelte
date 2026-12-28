<script lang="ts">
	import type { Snippet } from 'svelte';

	/** Content that opens and closes with its height. */
	let { open, id, children }: { open: boolean; id?: string; children: Snippet } = $props();
</script>

<div
	{id}
	inert={!open}
	class="grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none {open
		? 'grid-rows-[1fr]'
		: 'grid-rows-[0fr] opacity-0'}"
>
	<!-- The negative margin leaves room for focus rings, which the clipping would cut. -->
	<div class="-mx-1 min-h-0 overflow-hidden px-1">{@render children()}</div>
</div>
