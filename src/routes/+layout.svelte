<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { navigating } from '$app/state';
	import { QueryClientProvider } from '@tanstack/svelte-query';
	import '../app.css';
	import { queryClient } from '$lib/query-client';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { children }: { children: Snippet } = $props();

	onMount(() => {
		void sessionStore.hydrate();
	});

	// New cloud pattern on every page view: reseed the app.css grain.
	afterNavigate(() => {
		const root = document.documentElement;
		root.style.removeProperty('--grain');
		const grain = getComputedStyle(root).getPropertyValue('--grain');
		const seed = Math.floor(Math.random() * 10_000);
		root.style.setProperty('--grain', grain.replace("seed='0'", `seed='${seed}'`));
	});
</script>

{#if navigating.to}
	<div
		class="pointer-events-none fixed top-0 left-0 z-50 h-0.5 w-full animate-pulse bg-primary"
		role="progressbar"
		aria-label="Loading page"
	></div>
{/if}

<QueryClientProvider client={queryClient}>
	{@render children()}
</QueryClientProvider>
