<script lang="ts">
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
	import { STEAM_GUIDES } from '$lib/components/help/steam-guides';
	import { STEAM_GUIDE_TOPICS, steamGuidePath } from '$lib/components/help/steam-guide-topics';
	import * as m from '$lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.help_page_title()}</title>
</svelte:head>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<div class="relative z-10 mx-auto max-w-400 px-5 pt-7 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	<main class="relative z-10 mx-auto max-w-2xl space-y-8 px-6 py-12">
		<h1 class="text-3xl font-bold tracking-tight md:text-4xl">{m.footer_steam_guides()}</h1>
		<ul class="divide-y divide-border/60 border-y border-border/60">
			{#each STEAM_GUIDE_TOPICS as topic (topic)}
				<li>
					<a href={steamGuidePath(topic)} class="group flex flex-col gap-1 py-4">
						<span class="font-semibold group-hover:text-secondary">
							{STEAM_GUIDES[topic].title()}
						</span>
						<span class="text-sm text-muted-foreground">{STEAM_GUIDES[topic].summary()}</span>
					</a>
				</li>
			{/each}
		</ul>
	</main>

	<SiteFooter />
</div>
