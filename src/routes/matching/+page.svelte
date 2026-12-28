<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import Filter from '~icons/ph/funnel-fill';
	import Cpu from '~icons/ph/cpu-fill';
	import Sparkles from '~icons/ph/sparkle-fill';
	import Users from '~icons/ph/users-fill';
	import X from '~icons/ph/x-bold';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import BackgroundGames from '$lib/components/BackgroundGames.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import BorrowedChip from '$lib/components/matching/BorrowedChip.svelte';
	import CategoryPanel from '$lib/components/matching/CategoryPanel.svelte';
	import CopiesChip from '$lib/components/matching/CopiesChip.svelte';
	import OwnershipBar from '$lib/components/matching/OwnershipBar.svelte';
	import PartyChips from '$lib/components/matching/PartyChips.svelte';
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
		if (showIndex) return tracker.follow(sections.map((section) => section.id));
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
	let lastViewKey: string | null = null;
	$effect(() => {
		// Not on arrival, when the browser may be going back to where the player was.
		if (lastViewKey !== null && lastViewKey !== viewKey) {
			tracker.release();
			scrollTo({ top: 0, behavior: 'instant' });
		}
		lastViewKey = viewKey;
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
		class="fixed top-(--app-header-h) bottom-0 z-[26] flex w-full flex-col border-border bg-card shadow-2xl transition-[transform,visibility] duration-300 ease-out motion-reduce:transition-none {side ===
		'left'
			? 'left-0 max-w-xs border-r'
			: 'right-0 max-w-sm border-l'} {open
			? 'translate-x-0'
			: `pointer-events-none invisible ${side === 'left' ? '-translate-x-full' : 'translate-x-full'}`}"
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

{#snippet loan(game: GameCard)}
	{@const borrowers = matchingStore.borrowersOf(game)}
	{#if borrowers.length > 0 && friendsStore.selectedProfiles.length > 0}
		<BorrowedChip names={borrowers.map((member) => member.name)} />
	{/if}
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
		{...options}
		onSelectGame={(game) => (selectedGame = game)}
	/>
{/snippet}

<svelte:head>
	<title>{m.matching_page_title()}</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="app-screen relative min-h-screen bg-background text-foreground">
	<!-- A layer of its own, still while the page scrolls over it. -->
	<div class="fixed inset-0 will-change-transform">
		<BackgroundGames
			games={carouselGames}
			activeIndex={carousel.index}
			tintClass="bg-linear-to-b from-background/70 to-background/90"
		/>
	</div>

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

	{#if !sessionStore.localReady || !sessionStore.canBeginMatching}
		<MatchingSkeleton />
	{:else}
		<LibraryHeader
			{recommendationsOpen}
			{activeDrawer}
			onOpenRecommendations={() => (recommendationsOpen = true)}
			onToggleDrawer={toggleDrawer}
		/>

		<div class="relative lg:grid lg:grid-cols-[7%_86%_7%]">
			<aside
				aria-label={m.matching_spotlight_aria()}
				class="matching-rail items-center justify-center gap-3 px-2"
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

			<main class="relative px-4 pt-5 pb-16 sm:px-6 lg:px-0">
				<LibraryNotices />

				{#if showIndex}
					<div class="mb-4 border-b border-border/60 lg:hidden">
						<SectionIndex
							{sections}
							active={tracker.active}
							orientation="horizontal"
							onselect={goToSection}
						/>
					</div>
				{/if}

				{#if refreshing}
					<p
						role="status"
						class="skeleton-region pointer-events-none fixed inset-x-0 top-(--matching-top) z-20 mx-auto w-fit rounded-full bg-popover px-4 py-2 text-sm font-medium shadow-panel"
					>
						{m.library_loading_friends_title()}
					</p>
				{/if}
				{#if libraryStore.loadingLibraries}
					<GameGridSkeleton label={m.library_loading()} />
				{:else if refreshing && shown.shared.length === 0}
					<GameGridSkeleton label={m.library_loading_friends_title()} />
				{:else}
					<div
						inert={refreshing}
						class="flex min-h-[60vh] flex-col gap-4 transition-opacity duration-300 {refreshing
							? 'opacity-40'
							: ''}"
					>
						{#if shown.shared.length === 0}
							<div id={SHARED_ID} class="flex scroll-mt-(--matching-top) flex-1 flex-col"><LibraryEmptyState /></div>
						{:else}
							<div id={SHARED_ID} class="scroll-mt-(--matching-top)">{@render gameGrid(shown.shared, { overlay: loan })}</div>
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
			</main>

			{#if showIndex}
				<div class="matching-rail justify-center px-2">
					<SectionIndex
						{sections}
						active={tracker.active}
						orientation="vertical"
						onselect={goToSection}
					/>
				</div>
			{/if}
		</div>

		{#if activeDrawer}
			<button
				type="button"
				aria-label={m.matching_close_panel_aria()}
				onclick={() => (activeDrawer = null)}
				class="fixed inset-0 z-[25] bg-black/50"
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
				<PartyChips />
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
	{/if}
</div>

<RecommendationsModal bind:open={recommendationsOpen} />
<RequirementsDialog game={selectedGame} onClose={() => (selectedGame = null)} />
