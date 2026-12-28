<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { prefersReducedMotion } from 'svelte/motion';
	import { createQuery } from '@tanstack/svelte-query';
	import CircleCheckBig from '@lucide/svelte/icons/circle-check-big';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Link2Off from '@lucide/svelte/icons/link-2-off';
	import Upload from '@lucide/svelte/icons/upload';
	import { api, unwrap } from '$lib/api-client';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { STORES } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import AccountCompare from '$lib/components/landing/AccountCompare.svelte';
	import CoverWall from '$lib/components/landing/CoverWall.svelte';
	import ConnectorBand from '$lib/components/landing/ConnectorBand.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
	import TrendingPanel from '$lib/components/landing/TrendingPanel.svelte';

	const trendingQuery = createQuery(() => ({
		queryKey: ['trending'],
		queryFn: () => unwrap(api.trending.$get()),
		staleTime: 10 * 60_000
	}));

	let trendingGames = $derived(trendingQuery.data?.games ?? []);

	// Returning players with connected libraries skip onboarding; checked once so connecting
	// an account from this page doesn't yank the user away mid-dialog. `/?connect` stays here.
	let entryChecked = false;
	$effect(() => {
		if (entryChecked || !sessionStore.localReady) return;
		entryChecked = true;
		if (sessionStore.canBeginMatching && !page.url.searchParams.has('connect')) {
			void goto('/lobby', { replaceState: true });
		}
	});

	let details = $state<HTMLElement | null>(null);

	function showDetails() {
		details?.scrollIntoView({ behavior: prefersReducedMotion.current ? 'auto' : 'smooth' });
	}

	const STORE_BUTTON =
		'flex min-h-13.5 cursor-pointer items-center justify-between gap-3 rounded-3xl border border-transparent px-6 py-2 text-sm font-medium transition-all duration-300 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring/60';

	function storeButtonClass(connected: boolean) {
		const state = connected
			? 'bg-emerald-600 text-white'
			: 'bg-primary/70 text-foreground shadow-sm shadow-background hover:border-border hover:bg-primary active:inset-shadow-sm active:inset-shadow-background';
		return `${STORE_BUTTON} ${state}`;
	}

	let storeButtons = $derived([
		{
			store: STORES.steam,
			connected: Boolean(sessionStore.steamId),
			ariaLabel: sessionStore.steamId ? m.landing_steam_connected() : m.landing_connect_steam(),
			onclick: (): void => {
				sessionStore.activeDialog = 'steam-access';
			},
			isSwitch: false
		},
		{
			store: STORES.epic,
			connected: Boolean(sessionStore.epicAccountId),
			ariaLabel: sessionStore.epicAccountId ? m.landing_epic_connected() : m.landing_connect_epic(),
			onclick: (): void => {
				sessionStore.activeDialog = 'epic';
			},
			isSwitch: false
		},
		{
			store: STORES.xbox,
			connected: Boolean(sessionStore.hasGamePass),
			ariaLabel: m.landing_toggle_gamepass(),
			onclick: (): void => sessionStore.toggleGamePass(),
			isSwitch: true
		}
	]);
</script>

<svelte:head>
	<title>{m.app_title()}</title>
</svelte:head>

<div class="snap-page min-h-screen overflow-x-clip bg-background">
	<BackgroundEffects />

	<AppHeader />

	<main class="relative">
		<section
			class="snap-stop relative min-h-[calc(100dvh-var(--app-header-h)-4rem)] px-6 pt-6 pb-20 sm:pt-10 sm:pb-24 lg:h-[calc(100dvh-var(--app-header-h)-4rem)] lg:px-12 lg:pt-20 lg:pb-14"
			aria-labelledby="hero-title"
		>
			<div class="mx-auto h-full max-w-7xl">
				<div class="grid h-full items-center gap-12 lg:grid-cols-1">
					<article class="relative z-10 grid h-full justify-items-center">
						<section class="grid content-start justify-items-center text-center">
							<h1 id="hero-title" class="text-4xl leading-tight font-bold md:text-6xl">
								{m.landing_hero_lead()}
								<span class="block text-quaternary">{m.landing_hero_accent()}</span>
							</h1>
							<p class="mb-3 max-w-lg sm:mb-8 text-lg text-foreground/80">
								{m.landing_hero_sub()}
							</p>
						</section>

						<section class="w-full content-end" aria-label={m.landing_quick_start()}>
							<div class="grid h-full lg:grid-rows-2">
								<div class="flex flex-wrap items-center justify-center gap-4 p-4 text-tertiary sm:gap-6">
									{#each storeButtons as btn (btn.store.name)}
										<button
											type="button"
											role={btn.isSwitch ? 'switch' : undefined}
											aria-checked={btn.isSwitch ? btn.connected : undefined}
											aria-label={btn.ariaLabel}
											onclick={btn.onclick}
											class={storeButtonClass(btn.connected)}
										>
											<img class="h-9 w-9 invert" src={btn.store.icon} alt="" />
											{#if btn.connected}
												<CircleCheckBig class="h-6 w-6" />
											{:else}
												<Link2Off class="h-6 w-6 text-foreground/60" />
											{/if}
										</button>
									{/each}

									<button
										type="button"
										onclick={() => (sessionStore.activeDialog = 'import')}
										class="{STORE_BUTTON} bg-tertiary/80 text-foreground shadow-sm shadow-background hover:border-border hover:bg-tertiary active:inset-shadow-sm active:inset-shadow-background"
									>
										<Upload class="h-6 w-6" />
										<span class="text-base font-semibold">
											{sessionStore.importedGames.length > 0
												? m.common_edit_count({ count: sessionStore.importedGames.length })
												: m.landing_import()}
										</span>
									</button>
								</div>

								<div class="flex flex-col items-center gap-3">
									{#if sessionStore.hasGamePass && !sessionStore.steamId && !sessionStore.epicAccountId}
										<p class="text-center text-xs text-muted-foreground">
											{m.landing_gamepass_only()}
										</p>
									{:else if !sessionStore.canBeginMatching}
										<p class="text-center text-xs text-muted-foreground">
											{m.landing_connect_prompt()}
										</p>
									{/if}

									<button
										type="button"
										disabled={!sessionStore.canBeginMatching}
										onclick={() => void goto('/lobby')}
										class="w-full max-w-md cursor-pointer rounded-3xl border border-transparent bg-quaternary/80 px-8 py-4 text-lg font-medium text-white/80 shadow-sm shadow-background transition-all duration-300 ease-in-out outline-none hover:scale-110 hover:border-border hover:bg-quaternary hover:text-white focus-visible:ring-2 focus-visible:ring-ring/60 active:inset-shadow-sm active:inset-shadow-background disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:scale-100 disabled:hover:bg-quaternary/80 sm:w-[50%]"
									>
										{m.landing_begin_cta()}
									</button>
								</div>
							</div>
						</section>
					</article>
				</div>
			</div>

			<TrendingPanel games={trendingGames} loading={trendingQuery.isPending} />
			<div
				class="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-linear-to-b from-transparent to-background"
				aria-hidden="true"
			></div>
		</section>

		<div class="relative z-10 flex h-16 items-center justify-center bg-background">
			<button
				type="button"
				onclick={showDetails}
				aria-label={m.landing_scroll_more()}
				class="scroll-cue grid h-12 w-12 cursor-pointer place-items-center rounded-full text-secondary transition-colors hover:bg-foreground/10"
			>
				<ChevronDown class="h-9 w-9" aria-hidden="true" />
			</button>
		</div>

		<div bind:this={details} class="relative z-10 bg-background">
			<CoverWall games={trendingGames} />
			{#if !sessionStore.user}
				<div class="snap-stop snap-screen relative px-4 py-5 sm:py-10 sm:px-6 lg:px-12"><AccountCompare /></div>
			{/if}
			<div class="snap-stop snap-screen is-last relative px-4 py-5 sm:py-10 sm:px-6 lg:px-12"><ConnectorBand /></div>
		</div>
	</main>

	<div class="snap-end"><SiteFooter /></div>
</div>
