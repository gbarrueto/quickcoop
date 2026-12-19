<script lang="ts">
	import { Search } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';

	let {
		value = $bindable(''),
		input = $bindable(null),
		label,
		placeholder = m.common_search_by_name()
	}: {
		value?: string;
		input?: HTMLInputElement | null;
		label: string;
		placeholder?: string;
	} = $props();
</script>

<label class="relative flex">
	<span class="sr-only">{label}</span>
	<Search
		class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
	/>
	<input
		type="search"
		bind:this={input}
		bind:value
		{placeholder}
		class="h-11 flex-1 rounded-full bg-background/70 pr-4 pl-10 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
	/>
</label>
