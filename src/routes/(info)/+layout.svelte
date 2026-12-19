<script lang="ts">
	import type { Snippet } from 'svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<div class="relative z-10 mx-auto max-w-400 px-5 pt-7 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	{@render children()}

	<SiteFooter />
</div>
