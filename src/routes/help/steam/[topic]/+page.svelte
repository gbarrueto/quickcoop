<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
	import SteamGuideBody from '$lib/components/help/SteamGuideBody.svelte';
	import { STEAM_GUIDES } from '$lib/components/help/steam-guide-topics';
	import * as m from '$lib/paraglide/messages.js';

	let { data } = $props();

	let guide = $derived(STEAM_GUIDES[data.topic]);
</script>

<svelte:head>
	<title>{m.help_topic_page_title({ title: guide.title() })}</title>
	<meta name="description" content={guide.summary()} />
</svelte:head>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<div class="relative z-10 mx-auto max-w-400 px-5 pt-7 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	<main class="relative z-10 mx-auto max-w-2xl space-y-6 px-6 py-12">
		<a href="/help/steam" class="nav-link -ml-2.5 text-muted-foreground">
			<ArrowLeft class="h-4 w-4" />
			{m.footer_steam_guides()}
		</a>
		<h1 class="text-3xl font-bold tracking-tight md:text-4xl">{guide.title()}</h1>
		<div class="flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground">
			<SteamGuideBody topic={data.topic} level="h2" />
		</div>
	</main>

	<SiteFooter />
</div>
