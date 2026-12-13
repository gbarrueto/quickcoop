<script lang="ts">
	import { goto } from '$app/navigation';
	import { createQuery } from '@tanstack/svelte-query';
	import { CircleCheckBig, Link2Off, Upload } from '@lucide/svelte';
	import { apiClient } from '$lib/api-client';
	import { queryKeys } from '$lib/query-client';
	import { sessionStore } from '$lib/stores/session.svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteHeader from '$lib/components/landing/SiteHeader.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
	import TrendingPanel from '$lib/components/landing/TrendingPanel.svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';

	let authModalOpen = $state(false);
	let steamModalOpen = $state(false);
	let epicModalOpen = $state(false);
	let importModalOpen = $state(false);

	const trendingQuery = createQuery(() => ({
		queryKey: queryKeys.trending,
		queryFn: () => apiClient.trendingGames(),
		staleTime: 10 * 60_000
	}));

	let trendingGames = $derived(trendingQuery.data?.games ?? []);
	let isTrendingLoading = $derived(trendingQuery.isPending && !trendingQuery.data);

	// Returning players with connected libraries skip onboarding; checked once so connecting
	// an account from this page doesn't yank the user away mid-dialog.
	let entryChecked = false;
	$effect(() => {
		if (entryChecked || !sessionStore.localReady) return;
		entryChecked = true;
		if (sessionStore.canBeginMatching) void goto('/lobby', { replaceState: true });
	});

	function beginMatching() {
		if (!sessionStore.canBeginMatching) return;
		void goto('/lobby');
	}
</script>

<svelte:head>
	<title>QCoop - Find Games to Play with Friends</title>
</svelte:head>

<div class="min-h-screen overflow-hidden bg-background">
	<BackgroundEffects />

	<SiteHeader
		currentUser={sessionStore.user}
		onLoginClick={() => (authModalOpen = true)}
		onLogout={() => void sessionStore.logout()}
	/>

	<main class="relative">
		<section class="relative h-screen px-6 py-20 lg:px-12 lg:py-32" aria-labelledby="hero-title">
			<div class="mx-auto h-full max-w-7xl">
				<div class="grid h-full items-center gap-12 lg:grid-cols-1">
					<article class="relative z-10 grid h-full justify-items-center">
						<section class="grid justify-items-center text-center">
							<h1 id="hero-title" class="text-4xl leading-tight font-bold md:text-6xl">
								Take your friends and
								<span class="block text-quaternary">Match Games</span>
							</h1>
							<p class="mb-8 max-w-lg text-lg text-foreground/80">
								Connect your accounts or import a list of games and match games with your friends.
							</p>
						</section>

						<section class="w-full content-end" aria-label="Quick start">
							<div class="grid h-full grid-rows-2">
								<div class="flex flex-wrap items-center justify-center gap-4 p-4 text-tertiary sm:gap-6">
									<button
										type="button"
										onclick={() => (steamModalOpen = true)}
										aria-label={sessionStore.steamId ? 'Steam connected' : 'Connect Steam'}
										class="flex cursor-pointer items-center justify-between gap-3 rounded-3xl border border-transparent px-6 py-2 text-sm font-medium transition-all duration-300 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring/60 {sessionStore.steamId
											? 'bg-emerald-600 text-white'
											: 'bg-primary/60 text-secondary/60 shadow-sm shadow-background hover:border-border hover:bg-primary/90 hover:text-secondary/80 active:inset-shadow-sm active:inset-shadow-background'}"
									>
										<img class="h-10 w-10" src="/steam-svgrepo-com.svg" alt="Steam" />
										{#if sessionStore.steamId}
											<CircleCheckBig class="h-6 w-6" />
										{:else}
											<Link2Off class="h-6 w-6" />
										{/if}
									</button>

									<button
										type="button"
										onclick={() => (epicModalOpen = true)}
										aria-label={sessionStore.epicAccountId ? 'Epic connected' : 'Connect Epic Games'}
										class="flex cursor-pointer items-center justify-between gap-3 rounded-3xl border border-transparent px-6 py-2 text-sm font-medium transition-all duration-300 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring/60 {sessionStore.epicAccountId
											? 'bg-emerald-600 text-white'
											: 'bg-primary/60 text-secondary/60 shadow-sm shadow-background hover:border-border hover:bg-primary/90 hover:text-secondary/80 active:inset-shadow-sm active:inset-shadow-background'}"
									>
										<img class="h-10 w-10" src="/epic-games-svgrepo-com.svg" alt="Epic Games" />
										{#if sessionStore.epicAccountId}
											<CircleCheckBig class="h-6 w-6" />
										{:else}
											<Link2Off class="h-6 w-6" />
										{/if}
									</button>

									<button
										type="button"
										role="switch"
										aria-checked={sessionStore.hasGamePass}
										aria-label="Toggle Xbox Game Pass"
										onclick={() => sessionStore.toggleGamePass()}
										class="flex cursor-pointer items-center justify-between gap-3 rounded-3xl border border-transparent px-6 py-2 text-sm font-medium transition-all duration-300 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring/60 {sessionStore.hasGamePass
											? 'bg-emerald-600 text-white'
											: 'bg-primary/60 text-secondary/60 shadow-sm shadow-background hover:border-border hover:bg-primary/90 hover:text-secondary/80 active:inset-shadow-sm active:inset-shadow-background'}"
									>
										<img class="h-10 w-10" src="/xbox-fill-svgrepo-com.svg" alt="Xbox Game Pass" />
										{#if sessionStore.hasGamePass}
											<CircleCheckBig class="h-6 w-6" />
										{:else}
											<Link2Off class="h-6 w-6" />
										{/if}
									</button>

									<button
										type="button"
										onclick={() => (importModalOpen = true)}
										class="flex cursor-pointer items-center justify-between gap-3 rounded-3xl border border-transparent bg-tertiary/80 px-6 py-2 text-sm font-medium text-secondary/90 shadow-sm shadow-background transition-all duration-300 ease-in-out outline-none hover:border-border hover:bg-tertiary hover:text-secondary focus-visible:ring-2 focus-visible:ring-ring/60 active:inset-shadow-sm active:inset-shadow-background"
									>
										<Upload class="h-8 w-8" />
										<span>
											{sessionStore.importedGames.length > 0
												? `Edit (${sessionStore.importedGames.length})`
												: 'Import'}
										</span>
									</button>
								</div>

								<div class="flex flex-col items-center gap-3">
									{#if sessionStore.hasGamePass && !sessionStore.steamId && !sessionStore.epicAccountId}
										<p class="text-center text-xs text-muted-foreground">
											Game Pass alone won't find matches — connect Steam or Epic too so we can
											compare libraries with your friends.
										</p>
									{/if}
									{#if !sessionStore.canBeginMatching}
										<p class="text-center text-xs text-muted-foreground">
											Import games or connect at least one account to begin.
										</p>
									{/if}

									<button
										type="button"
										disabled={!sessionStore.canBeginMatching}
										onclick={beginMatching}
										class="w-full max-w-md cursor-pointer rounded-3xl border border-transparent bg-quaternary/80 px-8 py-4 text-lg font-medium text-white/80 shadow-sm shadow-background transition-all duration-300 ease-in-out outline-none hover:scale-110 hover:border-border hover:bg-quaternary hover:text-white focus-visible:ring-2 focus-visible:ring-ring/60 active:inset-shadow-sm active:inset-shadow-background disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:scale-100 disabled:hover:bg-quaternary/80 sm:w-[50%]"
									>
										BEGIN MATCHING
									</button>
								</div>
							</div>
						</section>
					</article>
				</div>
			</div>

			<TrendingPanel games={trendingGames} isLoading={isTrendingLoading} />
		</section>
	</main>

	<AuthDialog bind:open={authModalOpen} />
	<SteamConnectDialog bind:open={steamModalOpen} />
	<EpicConnectDialog bind:open={epicModalOpen} />
	<ImportGamesDialog bind:open={importModalOpen} />

	<SiteFooter />
</div>
