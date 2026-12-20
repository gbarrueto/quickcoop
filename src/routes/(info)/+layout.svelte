<script lang="ts">
	import type { Snippet } from 'svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="min-h-screen bg-background text-foreground">
	<AppHeader />

	{@render children()}

	<SiteFooter />
</div>
