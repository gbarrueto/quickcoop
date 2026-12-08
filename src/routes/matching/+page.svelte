<script lang="ts">
	import { untrack } from 'svelte';
	import { ArrowLeft, Cpu, Gamepad2, Loader2, Sparkles, User } from '@lucide/svelte';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import CategoryPanel from '$lib/components/matching/CategoryPanel.svelte';
	import FriendsPanel from '$lib/components/matching/FriendsPanel.svelte';
	import LibraryPanel from '$lib/components/matching/LibraryPanel.svelte';
	import RecommendationsModal from '$lib/components/matching/RecommendationsModal.svelte';
	import RequirementsDialog from '$lib/components/matching/RequirementsDialog.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { GameCard } from '$lib/types';

	let categoriesOpen = $state(false);
	let friendsOpen = $state(false);
	let specsOpen = $state(false);
	let recommendationsOpen = $state(false);
	let selectedGame = $state<GameCard | null>(null);
	let activeRecommendationIndex = $state(0);

	let anyDrawerOpen = $derived(categoriesOpen || friendsOpen);
	let anyModalOpen = $derived(specsOpen || recommendationsOpen || Boolean(selectedGame));

	let carouselGames = $derived(matchingStore.recommendedGames.slice(0, 8));

	$effect(() => {
		const localReady = sessionStore.localReady;
		void sessionStore.hydrated;
		void sessionStore.user?.id;
		void sessionStore.steamId;
		void sessionStore.epicAccountId;
		void sessionStore.hasGamePass;
		void sessionStore.importedGames.length;

		if (!localReady) return;
		untrack(() => {
			void matchingStore.loadAll();
		});
	});

	$effect(() => {
		const count = carouselGames.length;
		if (count <= 1) {
			activeRecommendationIndex = 0;
			return;
		}
		if (untrack(() => activeRecommendationIndex) >= count) {
			activeRecommendationIndex = 0;
		}
		const interval = setInterval(() => {
			activeRecommendationIndex = (untrack(() => activeRecommendationIndex) + 1) % count;
		}, 8000);

		return () => clearInterval(interval);
	});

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
	<title>Prepare Matching · QuickCoop</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div
	class="relative flex h-screen w-full flex-col overflow-hidden bg-background text-foreground lg:grid lg:grid-cols-[7%_86%_7%] lg:grid-rows-[10%_90%]"
>
	<BackgroundGames games={carouselGames} activeIndex={activeRecommendationIndex} />

	<!-- Left column: vertical recommendations carousel dots/thumbnails (desktop) -->
	<aside
		aria-label="Recommendations spotlight"
		class="relative z-10 hidden flex-col items-center justify-center gap-3 px-2 lg:col-start-1 lg:row-span-2 lg:flex"
	>
		{#if carouselGames.length > 0}
			<div class="flex flex-col items-center gap-2.5">
				{#each carouselGames as rec, index (`${rec.appId}-${index}`)}
					{@const active = index === activeRecommendationIndex}
					<button
						type="button"
						onclick={() => {
							activeRecommendationIndex = index;
						}}
						title={rec.name}
						aria-label={`Spotlight ${rec.name}`}
						aria-current={active ? 'true' : undefined}
						class="group relative flex items-center justify-center transition-all"
					>
						{#if rec.imageUrl}
							<img
								src={rec.imageUrl}
								alt={rec.name}
								class="rounded-lg border object-cover transition-all duration-300 {active
									? 'h-10 w-10 scale-110 border-secondary shadow-md shadow-secondary/30'
									: 'h-7 w-7 border-border/70 opacity-60 hover:opacity-100'}"
							/>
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
				title="Open all recommendations"
				aria-label="Open all recommendations"
				class="mt-2 rounded-full border border-quaternary/50 bg-quaternary/25 p-2 text-quaternary-foreground transition-colors hover:bg-quaternary/50"
			>
				<Sparkles class="h-3.5 w-3.5" />
			</button>
		{/if}
	</aside>

	<!-- Top header -->
	<header
		class="relative z-10 flex shrink-0 items-center justify-between gap-3 px-4 py-3 lg:col-start-2 lg:row-start-1 lg:px-0 lg:py-0"
	>
		<div class="flex min-w-0 items-center gap-3">
			<h1 class="truncate text-xl font-bold tracking-tight text-secondary sm:text-2xl">
				Prepare matching
			</h1>
		</div>

		<div class="flex items-center gap-2 sm:gap-3">
			<button
				type="button"
				onclick={() => (specsOpen = true)}
				class="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card/70 px-3 py-1.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:border-secondary/60 hover:text-secondary sm:text-sm"
			>
				<Cpu class="h-3.5 w-3.5 text-secondary" />
				<span>My specs</span>
			</button>

			{#if sessionStore.user}
				<div
					class="hidden items-center gap-1.5 rounded-full border border-border/80 bg-card/70 px-3 py-1.5 text-xs font-medium text-foreground backdrop-blur-md sm:inline-flex"
				>
					<User class="h-3.5 w-3.5 text-primary" />
					<span class="max-w-32 truncate">{sessionStore.user.name}</span>
				</div>
			{:else if sessionStore.canBeginMatching}
				<div
					class="hidden items-center gap-1.5 rounded-full border border-border/80 bg-card/70 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-md sm:inline-flex"
				>
					<Gamepad2 class="h-3.5 w-3.5 text-secondary" />
					<span>Guest session</span>
				</div>
			{/if}

			<a
				href="/"
				class="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card/70 px-3 py-1.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:border-primary/60 hover:bg-card sm:text-sm"
			>
				<ArrowLeft class="h-3.5 w-3.5" />
				<span>Back</span>
			</a>
		</div>
	</header>

	<!-- Center matching area -->
	<main
		class="relative z-10 min-h-0 flex-1 overflow-hidden px-4 pb-4 lg:col-start-2 lg:row-start-2 lg:px-0 lg:pb-6"
	>
		{#if !sessionStore.localReady || (!sessionStore.hydrated && !sessionStore.canBeginMatching)}
			<div
				class="flex h-full flex-col items-center justify-center gap-3 rounded-2xl border border-border/70 bg-card/55 backdrop-blur-md"
			>
				<Loader2 class="h-7 w-7 animate-spin text-primary" />
				<p class="text-sm text-muted-foreground">Restoring your connected libraries...</p>
			</div>
		{:else if !sessionStore.canBeginMatching}
			<div
				class="flex h-full flex-col items-center justify-center gap-4 rounded-2xl border border-border/70 bg-card/60 px-6 text-center shadow-xl backdrop-blur-md"
			>
				<div class="rounded-full border border-primary/40 bg-primary/15 p-4">
					<Gamepad2 class="h-9 w-9 text-secondary" />
				</div>
				<div class="max-w-md space-y-1.5">
					<h2 class="text-xl font-bold text-foreground">No game libraries connected yet</h2>
					<p class="text-sm text-muted-foreground">
						Connect your Steam or Epic Games account, enable Xbox Game Pass, or import a game list
						to browse shared games and match with friends.
					</p>
				</div>
				<a
					href="/"
					class="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-foreground shadow-md transition-colors hover:bg-primary/85"
				>
					<ArrowLeft class="h-4 w-4" />
					Go back and connect a platform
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
						aria-label="Close open panel"
						onclick={closeDrawers}
						class="absolute inset-0 z-20 rounded-2xl bg-black/45 backdrop-blur-[1px] transition-opacity"
					></button>
				{/if}

				<CategoryPanel open={categoriesOpen} onClose={() => (categoriesOpen = false)} />
				<FriendsPanel open={friendsOpen} onClose={() => (friendsOpen = false)} />
			</div>
		{/if}
	</main>
</div>

<SpecsDialog bind:open={specsOpen} />
<RecommendationsModal bind:open={recommendationsOpen} />
<RequirementsDialog game={selectedGame} onClose={() => (selectedGame = null)} />
