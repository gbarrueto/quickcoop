<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import Filter from '@lucide/svelte/icons/funnel';
	import Cpu from '@lucide/svelte/icons/cpu';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Users from '@lucide/svelte/icons/users';
	import X from '@lucide/svelte/icons/x';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import CategoryPanel from '$lib/components/matching/CategoryPanel.svelte';
	import CopiesChip from '$lib/components/matching/CopiesChip.svelte';
	import OwnershipBar from '$lib/components/matching/OwnershipBar.svelte';
	import PartyLegend from '$lib/components/matching/PartyLegend.svelte';
	import GameGridSkeleton from '$lib/components/matching/GameGridSkeleton.svelte';
	import MatchingSkeleton from '$lib/components/matching/MatchingSkeleton.svelte';
	import LibraryEmptyState from '$lib/components/matching/LibraryEmptyState.svelte';
	import LibraryHeader from '$lib/components/matching/LibraryHeader.svelte';
	import LibrarySection from '$lib/components/matching/LibrarySection.svelte';
	import LibraryNotices from '$lib/components/matching/LibraryNotices.svelte';
	import RecommendationsModal from '$lib/components/matching/RecommendationsModal.svelte';
	import RequirementsDialog from '$lib/components/matching/RequirementsDialog.svelte';
	import SectionIndex from '$lib/components/matching/SectionIndex.svelte';
	import VirtualGameGrid from '$lib/components/matching/VirtualGameGrid.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { Rotation } from '$lib/rotation.svelte';
	import { SectionTracker } from '$lib/section-tracker.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { GameCard } from '$lib/types';

	let activeDrawer = $state<'categories' | 'friends' | null>(null);
	let recommendationsOpen = $state(false);
	/** The games of someone just added are on their way: what is on screen stays, dimmed. */
	let refreshing = $derived(friendsStore.isLoadingAnySelectedFriend);
	/** What the grids show: without the libraries still loading, the new lists would be wrong. */
	let settled: {
		shared: GameCard[];
		free: GameCard[];
		unavailable: typeof matchingStore.visibleUnavailableGames;
	} = { shared: [], free: [], unavailable: [] };
	let shown = $derived.by(() => {
		if (!refreshing) {
			settled = {
				shared: matchingStore.visibleGames,
				free: matchingStore.visibleFreeGames,
				unavailable: matchingStore.visibleUnavailableGames
			};
		}
		return settled;
	});
	let selectedGame = $state.raw<GameCard | null>(null);
	let freeOpen = $state(true);
	let unavailableOpen = $state(false);
	let scrollEl = $state<HTMLDivElement | null>(null);

	let anyModalOpen = $derived(
		sessionStore.activeDialog === 'specs' || recommendationsOpen || Boolean(selectedGame)
	);
	let highlightedMember = $state<string | null>(null);
	let unavailable = $derived(
		new Map(shown.unavailable.map((entry) => [entry.game, entry]))
	);

	const SHARED_ID = 'matching-shared';
	const FREE_ID = 'matching-free';
	const UNAVAILABLE_ID = 'matching-unavailable';

	const tracker = new SectionTracker();
	let sections = $derived(
		friendsStore.isLoadingAnySelectedFriend || libraryStore.loadingLibraries
			? []
			: [
					{ id: SHARED_ID, label: m.matching_shared_title() },
					...(shown.free.length > 0
						? [{ id: FREE_ID, label: m.matching_free_title() }]
						: []),
					...(unavailable.size > 0
						? [{ id: UNAVAILABLE_ID, label: m.matching_unavailable_title() }]
						: [])
				]
	);
	let showIndex = $derived(sections.length > 1);
	$effect(() => {
		if (scrollEl && showIndex) {
			return tracker.follow(
				scrollEl,
				sections.map((section) => section.id)
			);
		}
	});

	// A string, so that a library that finishes loading does not count as a new choice.
	let viewKey = $derived(
		JSON.stringify([
			matchingStore.sort,
			matchingStore.activeSources,
			matchingStore.selectedCategories,
			matchingStore.categoryFilterMode,
			matchingStore.coopOnly
		])
	);
	$effect(() => {
		void viewKey;
		tracker.release();
		scrollEl?.scrollTo({ top: 0 });
	});

	/** With a player highlighted, only the games they lack keep their full strength. */
	function hiddenByHighlight(game: GameCard): boolean {
		if (!highlightedMember) return false;
		return matchingStore
			.partyFor(game)
			.some((entry) => entry.member.id === highlightedMember && entry.has);
	}

	function goToSection(id: string) {
		if (id === FREE_ID) freeOpen = true;
		if (id === UNAVAILABLE_ID) unavailableOpen = true;
		void tracker.goTo(id);
	}

	let carouselGames = $derived(matchingStore.recommendedGames.slice(0, 8));
	const carousel = new Rotation(() => carouselGames.length, 8000);

	$effect(() => {
		if (sessionStore.hydrated && !sessionStore.canBeginMatching) {
			void goto('/', { replaceState: true });
		}
	});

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
		inert={!open}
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

{#snippet ownership(game: GameCard)}
	<OwnershipBar {game} />
{/snippet}

{#snippet copies(game: GameCard)}
	{@const entry = unavailable.get(game)}
	{#if entry}
		<CopiesChip copies={entry.copies} needed={entry.needed} />
	{/if}
{/snippet}

{#snippet gameGrid(
	games: GameCard[],
	options: Partial<
		Pick<ComponentProps<typeof VirtualGameGrid>, 'overlay' | 'showPrice' | 'isDimmed'>
	> = {}
)}
	<VirtualGameGrid
		{games}
		{scrollEl}
		{...options}
		onSelectGame={(game) => (selectedGame = game)}
	/>
{/snippet}

<svelte:head>
	<title>{m.matching_page_title()}</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div
	class="relative flex h-screen w-full flex-col overflow-hidden bg-background text-foreground"
>
	<BackgroundGames games={carouselGames} activeIndex={carousel.index} />

	<AppHeader wide>
		{#snippet actions()}
			<button
				type="button"
				onclick={() => (sessionStore.activeDialog = 'specs')}
				aria-label={m.matching_my_specs()}
				class="nav-link"
			>
				<Cpu class="h-5 w-5 sm:hidden" aria-hidden="true" />
				<span class="hidden sm:inline">{m.matching_my_specs()}</span>
			</button>
		{/snippet}
	</AppHeader>

	<div
		class="relative z-10 flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[7%_86%_7%] lg:grid-rows-[minmax(0,1fr)]"
	>
		<aside
			aria-label={m.matching_spotlight_aria()}
			class="relative z-10 hidden flex-col items-center justify-center gap-3 px-2 lg:col-start-1 lg:flex"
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

		<main
			class="relative z-10 flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-4 pt-3 pb-4 lg:col-start-2 lg:px-0 lg:pt-6 lg:pb-6"
		>
			<div class="min-h-0 flex-1">
				{#if !sessionStore.localReady || !sessionStore.canBeginMatching}
					<MatchingSkeleton />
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

							{#if showIndex}
								<div class="border-b border-border/60 px-4 sm:px-5 lg:hidden">
									<SectionIndex
										{sections}
										active={tracker.active}
										orientation="horizontal"
										onselect={goToSection}
									/>
								</div>
							{/if}

							<div class="relative flex min-h-0 flex-1 flex-col">
							{#if refreshing}
								<div class="refresh-sweep" aria-hidden="true"></div>
								<p
									role="status"
									class="skeleton-region pointer-events-none absolute inset-x-0 top-4 z-20 mx-auto w-fit rounded-full bg-popover px-4 py-2 text-sm font-medium shadow-panel"
								>
									{m.library_loading_friends_title()}
								</p>
							{/if}
							<div bind:this={scrollEl} class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
								{#if libraryStore.loadingLibraries}
									<GameGridSkeleton label={m.library_loading()} />
								{:else if refreshing && shown.shared.length === 0}
									<GameGridSkeleton label={m.library_loading_friends_title()} />
								{:else}
									<div
										inert={refreshing}
										class="flex min-h-full flex-col gap-4 transition-opacity duration-300 {refreshing
											? 'opacity-40'
											: ''}"
									>
										{#if shown.shared.length === 0}
											<div id={SHARED_ID} class="flex flex-1 flex-col"><LibraryEmptyState /></div>
										{:else}
											<div id={SHARED_ID}>{@render gameGrid(shown.shared)}</div>
										{/if}

										{#if shown.free.length > 0}
											<LibrarySection
												id={FREE_ID}
												title={m.matching_free_title()}
												count={shown.free.length}
												description={m.matching_free_desc()}
												bind:open={freeOpen}
											>
												{#snippet aside()}
													<PartyLegend bind:highlighted={highlightedMember} />
												{/snippet}
												{@render gameGrid(shown.free, {
													overlay: ownership,
													showPrice: false,
													isDimmed: hiddenByHighlight
												})}
											</LibrarySection>
										{/if}

										{#if unavailable.size > 0}
											<LibrarySection
												id={UNAVAILABLE_ID}
												title={m.matching_unavailable_title()}
												count={unavailable.size}
												description={m.matching_unavailable_desc()}
												bind:open={unavailableOpen}
											>
												{@render gameGrid([...unavailable.keys()], { overlay: copies })}
											</LibrarySection>
										{/if}
									</div>
								{/if}
							</div>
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

		{#if showIndex}
			<div class="relative z-10 hidden items-center px-2 lg:col-start-3 lg:flex">
					<SectionIndex
						{sections}
						active={tracker.active}
						orientation="vertical"
						onselect={goToSection}
					/>
			</div>
		{/if}
	</div>
</div>

<RecommendationsModal bind:open={recommendationsOpen} />
<RequirementsDialog game={selectedGame} onClose={() => (selectedGame = null)} />
