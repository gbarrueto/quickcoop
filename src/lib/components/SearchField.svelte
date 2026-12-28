<script lang="ts">
	import Loader2 from '@lucide/svelte/icons/loader-circle';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import * as m from '$lib/paraglide/messages.js';

	let {
		value = $bindable(''),
		input = $bindable(null),
		label,
		placeholder = m.common_search_by_name(),
		loading = false,
		clearable = false,
		solid = false,
		onkeydown
	}: {
		value?: string;
		input?: HTMLInputElement | null;
		label: string;
		placeholder?: string;
		loading?: boolean;
		clearable?: boolean;
		/** Hides what scrolls under it. */
		solid?: boolean;
		onkeydown?: (event: KeyboardEvent) => void;
	} = $props();
	const id = $props.id();
</script>

<div class="relative flex">
	<label for={id} class="sr-only">{label}</label>
	<Search
		class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
	/>
	<input
		{id}
		type="search"
		bind:this={input}
		bind:value
		{placeholder}
		{onkeydown}
		class="h-11 flex-1 rounded-full {solid
			? 'bg-surface-raised'
			: 'bg-background/70'} pl-10 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none focus:ring-2 focus:ring-ring/50 focus:outline-none {loading ||
		(clearable && value)
			? 'pr-10'
			: 'pr-4'}"
	/>
	{#if loading}
		<Loader2
			class="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 animate-spin text-primary"
		/>
	{:else if clearable && value}
		<button
			type="button"
			onclick={() => (value = '')}
			aria-label={m.common_clear_search()}
			class="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
		>
			<X class="h-4 w-4" />
		</button>
	{/if}
</div>
