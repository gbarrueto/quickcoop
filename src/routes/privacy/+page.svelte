<script lang="ts">
	import { Database, HardDrive, KeyRound, Trash2 } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
</script>

<svelte:head>
	<title>{m.privacy_page_title()}</title>
</svelte:head>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<div class="relative z-10 mx-auto max-w-400 px-5 pt-7 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	<main class="relative z-10 mx-auto max-w-4xl space-y-8 px-6 py-12">
		<div class="space-y-3">
			<h1 class="text-3xl font-bold tracking-tight md:text-4xl">{m.privacy_heading()}</h1>
			<p class="max-w-2xl text-sm text-muted-foreground">
				{m.privacy_intro()}
			</p>
		</div>

		<div class="grid gap-5">
			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<img src={STORES.steam.icon} alt="Steam" class="h-5 w-5" />
					<h2 class="text-lg font-semibold">{m.privacy_steam_title()}</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					{m.privacy_steam_body()}
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<KeyRound class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">{m.privacy_epic_title()}</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					{m.privacy_epic_body()}
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Database class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">{m.privacy_account_title()}</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					{m.privacy_account_body()}
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<HardDrive class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">{m.privacy_storage_title()}</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					{m.privacy_storage_body()}
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Trash2 class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">{m.privacy_clearing_title()}</h2>
				</div>
				<ul class="list-inside list-disc space-y-1.5 text-sm leading-relaxed text-muted-foreground">
					<li>
						<strong class="text-foreground">{m.privacy_clearing_platform_hl()}</strong>
						{m.privacy_clearing_platform_body()}
					</li>
					<li>
						<strong class="text-foreground">{m.privacy_clearing_browser_hl()}</strong>
						{m.privacy_clearing_browser_body()}
					</li>
				</ul>
			</section>
		</div>
	</main>

	<SiteFooter />
</div>
