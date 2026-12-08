<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { QueryClientProvider } from '@tanstack/svelte-query';
	import '../app.css';
	import { queryClient } from '$lib/query-client';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { children }: { children: Snippet } = $props();

	onMount(() => {
		void sessionStore.hydrate();
	});
</script>

<QueryClientProvider client={queryClient}>
	{@render children()}
</QueryClientProvider>
