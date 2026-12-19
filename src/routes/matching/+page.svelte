<script lang="ts">
	import { ArrowLeft, Gamepad2, Loader2, Sparkles } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import CategoryPanel from '$lib/components/matching/CategoryPanel.svelte';
	import FriendsPanel from '$lib/components/matching/FriendsPanel.svelte';
	import LibraryPanel from '$lib/components/matching/LibraryPanel.svelte';
	import RecommendationsModal from '$lib/components/matching/RecommendationsModal.svelte';
	import RequirementsDialog from '$lib/components/matching/RequirementsDialog.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import { familyStore } from '$lib/stores/family.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { Rotation } from '$lib/rotation.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { GameCard } from '$lib/types';

	let categoriesOpen = $state(false);
	let friendsOpen = $state(false);
	let specsOpen = $state(false);
	let recommendationsOpen = $state(false);
	let selectedGame = $state<GameCard | null>(null);

	let anyDrawerOpen = $derived(categoriesOpen || friendsOpen);
	let anyModalOpen = $derived(specsOpen || recommendationsOpen || Boolean(selectedGame));

	let carouselGames = $derived(matchingStore.recommendedGames.slice(0, 8));
	const carousel = new Rotation(() => carouselGames.length, 8000);

	$effect(() => libraryStore.followSession());
	$effect(() => gameVisibilityStore.followSession());
	$effect(() => familyStore.followSession());
	$effect(() => secondAccountsStore.followSession());

	function closeDrawers() {
		categoriesOpen = false;
		friendsOpen = false;
	}

	function handleToggleCategories() {
		const next = !categoriesOpen;
		categoriesOpen = next;
		if (next) friendsOpen = false;
	}

	function handleToggleFriends() {
		const next = !friendsOpen;
		friendsOpen = next;
		if (next) categoriesOpen = false;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && anyDrawerOpen && !anyModalOpen) {
			closeDrawers();
		}
	}
</script>

<svelte:head>
	<title>{m.matching_page_title()}</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div
	class="relative flex h-screen w-full flex-col overflow-hidden bg-background text-foreground lg:grid lg:grid-cols-[7%_86%_7%] lg:grid-rows-[10%_90%]"
>
	<BackgroundGames games={carouselGames} activeIndex={carousel.index} />

	<!-- Left column: vertical recommendations carousel dots/thumbnails (desktop) -->
	<aside
		aria-label={m.matching_spotlight_aria()}
		class="relative z-10 hidden flex-col items-center justify-center gap-3 px-2 lg:col-start-1 lg:row-span-2 lg:flex"
	>
		{#if carouselGames.length > 0}
			<div class="flex flex-col items-center gap-2.5">
				{#each carouselGames as rec, index (`${rec.appId}-${index}`)}
					{@const active = index === carousel.index}
					<button
						type="button"
						onclick={() => {
							carousel.index = index;
						}}
						title={rec.name}
						aria-label={m.matching_spotlight_item_aria({ name: rec.name })}
						aria-current={active ? 'true' : undefined}
						class="group relative flex items-center justify-center transition-all"
					>
						{#if rec.imageUrl}
							<span
								class="block overflow-hidden rounded-lg border transition-all duration-300 {active
									? 'h-10 w-10 scale-110 border-secondary shadow-md shadow-secondary/30'
									: 'h-7 w-7 border-border/70 opacity-60 hover:opacity-100'}"
							>
								<GameCover url={rec.imageUrl} alt={rec.name} width={40} iconClass="h-4 w-4" />
							</span>
						{:else}
							<span
								class="block rounded-full transition-all {active
									? 'h-3 w-3 bg-secondary'
									: 'h-2 w-2 bg-muted-foreground/60 hover:bg-foreground'}"
							></span>
						{/if}
					</button>
				{/each}
			</div>

			<button
				type="button"
				onclick={() => (recommendationsOpen = true)}
				title={m.matching_open_recs_aria()}
				aria-label={m.matching_open_recs_aria()}
				class="mt-2 rounded-full border border-quaternary/50 bg-quaternary/25 p-2 text-quaternary-foreground transition-colors hover:bg-quaternary/50"
			>
				<Sparkles class="h-3.5 w-3.5" />
			</button>
		{/if}
	</aside>

	<!-- Top header -->
	<div
		class="relative z-10 shrink-0 px-4 py-3 lg:col-start-2 lg:row-start-1 lg:flex lg:flex-col lg:justify-center lg:px-0 lg:py-0"
	>
		<AppHeader>
			{#snippet actions()}
				<button type="button" onclick={() => (specsOpen = true)} class="nav-link">
					{m.matching_my_specs()}
				</button>
			{/snippet}
		</AppHeader>
	</div>

	<!-- Center matching area -->
	<main
		class="relative z-10 flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 pb-4 lg:col-start-2 lg:row-start-2 lg:px-0 lg:pb-6"
	>
		<div class="min-h-0 flex-1">
			{#if !sessionStore.localReady || (!sessionStore.hydrated && !sessionStore.canBeginMatching)}
				<div
					class="flex h-full flex-col items-center justify-center gap-3 rounded-2xl border border-border/70 bg-card/55 backdrop-blur-md"
				>
					<Loader2 class="h-7 w-7 animate-spin text-primary" />
					<p class="text-sm text-muted-foreground">{m.matching_restoring_libraries()}</p>
				</div>
			{:else if !sessionStore.canBeginMatching}
				<div
					class="flex h-full flex-col items-center justify-center gap-4 rounded-2xl border border-border/70 bg-card/60 px-6 text-center shadow-xl backdrop-blur-md"
				>
					<div class="rounded-full border border-primary/40 bg-primary/15 p-4">
						<Gamepad2 class="h-9 w-9 text-secondary" />
					</div>
					<div class="max-w-md space-y-1.5">
						<h2 class="text-xl font-bold text-foreground">{m.matching_no_libraries_title()}</h2>
						<p class="text-sm text-muted-foreground">
							{m.matching_no_libraries_desc()}
						</p>
					</div>
					<a
						href="/"
						class="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-foreground shadow-md transition-colors hover:bg-primary/85"
					>
						<ArrowLeft class="h-4 w-4" />
						{m.matching_go_back_connect()}
					</a>
				</div>
			{:else}
				<div class="relative h-full w-full overflow-hidden rounded-2xl">
					<LibraryPanel
						{recommendationsOpen}
						{categoriesOpen}
						{friendsOpen}
						onOpenRecommendations={() => (recommendationsOpen = true)}
						onToggleCategories={handleToggleCategories}
						onToggleFriends={handleToggleFriends}
						onSelectGame={(game) => (selectedGame = game)}
					/>

					{#if anyDrawerOpen}
						<button
							type="button"
							aria-label={m.matching_close_panel_aria()}
							onclick={closeDrawers}
							class="absolute inset-0 z-20 rounded-2xl bg-black/45 backdrop-blur-[1px] transition-opacity"
						></button>
					{/if}

					<CategoryPanel open={categoriesOpen} onClose={() => (categoriesOpen = false)} />
					<FriendsPanel open={friendsOpen} onClose={() => (friendsOpen = false)} />
				</div>
			{/if}
		</div>
	</main>
</div>

<SpecsDialog bind:open={specsOpen} />
<RecommendationsModal bind:open={recommendationsOpen} />
<RequirementsDialog game={selectedGame} onClose={() => (selectedGame = null)} />
