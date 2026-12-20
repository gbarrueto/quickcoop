<script lang="ts">
	import type { Snippet } from 'svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<AppHeader />

	{@render children()}

	<SiteFooter />
</div>
