<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ArrowLeft, Filter, Gamepad2, Loader2, Sparkles, Users, X } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import CategoryPanel from '$lib/components/matching/CategoryPanel.svelte';
	import LibraryEmptyState from '$lib/components/matching/LibraryEmptyState.svelte';
	import LibraryHeader from '$lib/components/matching/LibraryHeader.svelte';
	import LibraryNotices from '$lib/components/matching/LibraryNotices.svelte';
	import RecommendationsModal from '$lib/components/matching/RecommendationsModal.svelte';
	import RequirementsDialog from '$lib/components/matching/RequirementsDialog.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import VirtualGameGrid from '$lib/components/matching/VirtualGameGrid.svelte';
	import { familyStore } from '$lib/stores/family.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { Rotation } from '$lib/rotation.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { GameCard } from '$lib/types';

	let activeDrawer = $state<'categories' | 'friends' | null>(null);
	let specsOpen = $state(false);
	let recommendationsOpen = $state(false);
	let selectedGame = $state<GameCard | null>(null);
	let scrollEl = $state<HTMLDivElement | null>(null);

	let anyModalOpen = $derived(specsOpen || recommendationsOpen || Boolean(selectedGame));
	let carouselGames = $derived(matchingStore.recommendedGames.slice(0, 8));
	const carousel = new Rotation(() => carouselGames.length, 8000);

	$effect(() => libraryStore.followSession());
	$effect(() => gameVisibilityStore.followSession());
	$effect(() => familyStore.followSession());
	$effect(() => secondAccountsStore.followSession());

	function toggleDrawer(drawer: 'categories' | 'friends') {
		activeDrawer = activeDrawer === drawer ? null : drawer;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && activeDrawer && !anyModalOpen) {
			activeDrawer = null;
		}
	}
</script>

{#snippet drawerPanel(
	side: 'left' | 'right',
	open: boolean,
	ariaLabel: string,
	closeAria: string,
	title: string,
	Icon: typeof Filter,
	body: Snippet,
	headerExtra?: Snippet,
	headerActions?: Snippet
)}
	<aside
		aria-label={ariaLabel}
		class="absolute top-0 z-30 flex h-full w-full flex-col border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out {side ===
		'left'
			? 'left-0 max-w-xs rounded-l-2xl border-r'
			: 'right-0 max-w-sm rounded-r-2xl border-l'} {open
			? 'translate-x-0'
			: `pointer-events-none ${side === 'left' ? '-translate-x-full' : 'translate-x-full'}`}"
	>
		<header class="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
			<div class="flex items-center gap-2">
				<Icon class="h-4 w-4 text-secondary" />
				<h3 class="text-sm font-semibold text-foreground">{title}</h3>
				{@render headerExtra?.()}
			</div>

			<div class="flex items-center gap-1.5">
				{@render headerActions?.()}
				<button
					type="button"
					onclick={() => (activeDrawer = null)}
					aria-label={closeAria}
					class="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
		</header>

		{@render body()}
	</aside>
{/snippet}

<svelte:head>
	<title>{m.matching_page_title()}</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div
	class="relative flex h-screen w-full flex-col overflow-hidden bg-background text-foreground lg:grid lg:grid-cols-[7%_86%_7%] lg:grid-rows-[10%_90%]"
>
	<BackgroundGames games={carouselGames} activeIndex={carousel.index} />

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
					<section
						class="flex h-full min-h-0 flex-col rounded-2xl border border-border/70 bg-card/85 shadow-xl"
					>
						<LibraryHeader
							{recommendationsOpen}
							{activeDrawer}
							onOpenRecommendations={() => (recommendationsOpen = true)}
							onToggleDrawer={toggleDrawer}
						/>

						<LibraryNotices />

						<div bind:this={scrollEl} class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
							{#if libraryStore.loadingLibraries}
								<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
									{#each Array.from({ length: 10 }) as _, idx (idx)}
										<div class="h-48 animate-pulse rounded-xl border border-border/50 bg-muted/35"></div>
									{/each}
								</div>
							{:else if friendsStore.isLoadingAnySelectedFriend}
								<div
									class="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-muted-foreground"
								>
									<Loader2 class="h-7 w-7 animate-spin text-primary" />
									<p class="text-sm font-medium text-foreground">
										{m.library_loading_friends_title()}
									</p>
									<p class="text-xs">{m.library_loading_friends_desc()}</p>
								</div>
							{:else if matchingStore.visibleGames.length === 0}
								<LibraryEmptyState />
							{:else}
								<VirtualGameGrid
									games={matchingStore.visibleGames}
									{scrollEl}
									onSelectGame={(game) => (selectedGame = game)}
								/>
							{/if}
						</div>
					</section>

					{#if activeDrawer}
						<button
							type="button"
							aria-label={m.matching_close_panel_aria()}
							onclick={() => (activeDrawer = null)}
							class="absolute inset-0 z-20 rounded-2xl bg-black/45 backdrop-blur-[1px] transition-opacity"
						></button>
					{/if}

					{#snippet categoriesBody()}
						<CategoryPanel />
					{/snippet}
					{@render drawerPanel(
						'left',
						activeDrawer === 'categories',
						m.categories_drawer_aria(),
						m.categories_close_aria(),
						m.categories_title(),
						Filter,
						categoriesBody
					)}

					{#snippet friendsExtra()}
						{#if friendsStore.selectedProfiles.length > 0}
							<span
								class="rounded-full bg-secondary/20 px-2 py-0.5 text-[11px] font-semibold text-secondary"
							>
								{friendsStore.selectedProfiles.length === 1
									? m.friends_selected_one()
									: m.friends_selected_count({ count: friendsStore.selectedProfiles.length })}
							</span>
						{/if}
					{/snippet}
					{#snippet friendsActions()}
						{#if friendsStore.selectedProfiles.length > 0}
							<button
								type="button"
								onclick={() => friendsStore.clearSelectedFriends()}
								class="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
							>
								{m.friends_clear()}
							</button>
						{/if}
					{/snippet}
					{#snippet friendsBody()}
						<div class="flex min-h-0 flex-1 flex-col p-4">
							<FriendList />
						</div>
					{/snippet}
					{@render drawerPanel(
						'right',
						activeDrawer === 'friends',
						m.friends_drawer_aria(),
						m.friends_close_aria(),
						m.lobby_friends(),
						Users,
						friendsBody,
						friendsExtra,
						friendsActions
					)}
				</div>
			{/if}
		</div>
	</main>
</div>

<SpecsDialog bind:open={specsOpen} />
<RecommendationsModal bind:open={recommendationsOpen} />
<RequirementsDialog game={selectedGame} onClose={() => (selectedGame = null)} />
