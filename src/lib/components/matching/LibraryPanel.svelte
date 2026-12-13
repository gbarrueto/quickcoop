<script lang="ts">
	import {
		AlertTriangle,
		Filter,
		Gamepad2,
		Info,
		Loader2,
		RefreshCw,
		Sparkles,
		Star,
		Users
	} from '@lucide/svelte';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { createVirtualizer } from '@tanstack/svelte-virtual';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import { coverImageUrl, coverSrcset } from '$lib/domain/covers';
	import { formatGamePrice } from '$lib/domain/matching';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';

	let {
		recommendationsOpen = false,
		categoriesOpen = false,
		friendsOpen = false,
		onOpenRecommendations,
		onToggleCategories,
		onToggleFriends,
		onSelectGame
	}: {
		recommendationsOpen?: boolean;
		categoriesOpen?: boolean;
		friendsOpen?: boolean;
		onOpenRecommendations: () => void;
		onToggleCategories: () => void;
		onToggleFriends: () => void;
		onSelectGame: (game: GameCard) => void;
	} = $props();

	/** Cards whose cover failed to load, by `platform:storeGameId`. */
	const brokenImages = new SvelteSet<string>();

	/** Cover width for one card; `sizes` follows the grid's 2 / 3 / 4 / 5 columns. */
	const COVER_WIDTH = 480;
	const COVER_SIZES = '(min-width: 1536px) 20vw, (min-width: 1280px) 25vw, (min-width: 640px) 33vw, 50vw';

	let innerWidth = $state(0);
	let scrollEl = $state<HTMLDivElement | null>(null);
	let listEl = $state<HTMLDivElement | null>(null);

	/** Same breakpoints as the grid classes: 2 / sm 3 / xl 4 / 2xl 5 columns. */
	let columns = $derived(innerWidth >= 1536 ? 5 : innerWidth >= 1280 ? 4 : innerWidth >= 640 ? 3 : 2);

	/** Only the visible rows of cards are mounted; large libraries stay light to scroll. */
	let rows = $derived.by(() => {
		const games = matchingStore.visibleGames;
		const result: GameCard[][] = [];
		for (let i = 0; i < games.length; i += columns) result.push(games.slice(i, i + columns));
		return result;
	});

	// Every card has the same height (two-line title, one-line tags), so every row does too:
	// one row is measured whenever the width changes, instead of each row as it mounts, which
	// would force a layout on every scroll step.
	let listWidth = $state(0);
	let rowHeight = $state(280);

	// Covers are decoded only once the scroll slows down: a fast flick through a big library
	// would otherwise decode and upload every cover it passes. Rows mounted meanwhile show a
	// skeleton, and a row that leaves the screen loses its cover again.
	const FAST_SCROLL_PX_PER_S = 2500;
	const SETTLE_MS = 150;
	let fastScroll = $state(false);
	let lastOffset = 0;
	let lastTime = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	const rowsWithCovers = new SvelteSet<number>();

	function trackScrollSpeed(offset: number) {
		const now = performance.now();
		const speed = (Math.abs(offset - lastOffset) / Math.max(now - lastTime, 1)) * 1000;
		lastOffset = offset;
		lastTime = now;
		clearTimeout(settleTimer);
		if (speed > FAST_SCROLL_PX_PER_S) {
			fastScroll = true;
			settleTimer = setTimeout(() => (fastScroll = false), SETTLE_MS);
		} else {
			fastScroll = false;
		}
	}

	const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
		count: 0,
		getScrollElement: () => scrollEl,
		estimateSize: () => rowHeight,
		overscan: 3,
		onChange: (instance) => trackScrollSpeed(instance.scrollOffset ?? 0)
	});

	$effect(() => {
		const mounted = new Set($virtualizer.getVirtualItems().map((row) => row.index));
		const showCovers = !fastScroll;
		untrack(() => {
			for (const index of rowsWithCovers) if (!mounted.has(index)) rowsWithCovers.delete(index);
			if (showCovers) for (const index of mounted) rowsWithCovers.add(index);
		});
	});

	$effect(() => () => clearTimeout(settleTimer));

	$effect(() => {
		const options = {
			count: rows.length,
			estimateSize: () => rowHeight,
			scrollMargin: listEl?.offsetTop ?? 0
		};
		// Read the store untracked: setOptions republishes it, which would rerun this effect.
		const instance = untrack(() => $virtualizer);
		instance.setOptions(options);
		instance.measure();
	});

	$effect(() => {
		if (!listWidth || rows.length === 0) return;
		void columns;
		void tick().then(() => {
			const height = listEl?.querySelector<HTMLElement>('[data-index]')?.offsetHeight;
			if (height && height !== rowHeight) rowHeight = height;
		});
	});

	let selectedFriendsCount = $derived(matchingStore.selectedProfiles.length);
	let activeCategoriesCount = $derived(matchingStore.selectedCategories.length);

	let countSubtitle = $derived.by(() => {
		if (matchingStore.loadingLibraries) {
			return 'Loading your connected libraries...';
		}
		const visible = matchingStore.visibleGames.length;
		const shared = matchingStore.sharedGames.length;
		const total = matchingStore.allUserGames.length;

		if (selectedFriendsCount > 0) {
			const friendLabel =
				selectedFriendsCount === 1 ? '1 friend' : `${selectedFriendsCount} friends`;
			if (visible !== shared) {
				return `${visible} of ${shared} shared games with ${friendLabel} (${total} total)`;
			}
			return `${shared} shared ${shared === 1 ? 'game' : 'games'} with ${friendLabel}`;
		}

		if (visible !== total) {
			return `Showing ${visible} of ${total} ${total === 1 ? 'game' : 'games'}`;
		}
		return `${total} ${total === 1 ? 'game' : 'games'} across connected platforms`;
	});

	function getDisplayTags(game: GameCard): string[] {
		const source = game.tags.length > 0 ? game.tags : (game.coopModes ?? []);
		return source.slice(0, 2);
	}
</script>

<section
	class="flex h-full min-h-0 flex-col rounded-2xl border border-border/70 bg-card/85 shadow-xl"
>
	<header
		class="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3 sm:px-5"
	>
		<div class="min-w-0">
			<h2 class="text-lg font-semibold tracking-tight text-foreground sm:text-xl">Your library</h2>
			<p class="truncate text-xs text-muted-foreground sm:text-sm">{countSubtitle}</p>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<button
				type="button"
				onclick={() => matchingStore.toggleCoopOnly()}
				aria-pressed={matchingStore.coopOnly}
				class="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm {matchingStore.coopOnly
					? 'border-secondary bg-secondary/20 text-secondary shadow-xs'
					: 'border-border/80 bg-background/40 text-foreground/85 hover:border-secondary/60 hover:text-foreground'}"
			>
				<Users class="h-3.5 w-3.5" />
				<span>Co-op / Multiplayer</span>
			</button>

			<button
				type="button"
				onclick={onOpenRecommendations}
				class="inline-flex items-center gap-1.5 rounded-lg border border-quaternary/60 px-3 py-1.5 text-xs font-medium text-quaternary-foreground transition-colors sm:text-sm {recommendationsOpen
					? 'bg-quaternary'
					: 'bg-quaternary/30 hover:bg-quaternary/55'}"
			>
				<Sparkles class="h-3.5 w-3.5" />
				<span>Recommendations</span>
			</button>

			<button
				type="button"
				onclick={onToggleCategories}
				aria-expanded={categoriesOpen}
				class="inline-flex items-center gap-1.5 rounded-lg border border-primary/50 px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm {categoriesOpen
					? 'bg-primary text-foreground'
					: 'bg-primary/15 text-foreground hover:bg-primary/30'}"
			>
				<Filter class="h-3.5 w-3.5" />
				<span>Categories</span>
				{#if activeCategoriesCount > 0}
					<span
						class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-1 text-[10px] font-bold text-background"
					>
						{activeCategoriesCount}
					</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={onToggleFriends}
				aria-expanded={friendsOpen}
				class="inline-flex items-center gap-1.5 rounded-lg border border-primary/50 px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm {friendsOpen
					? 'bg-primary text-foreground'
					: 'bg-primary/15 text-foreground hover:bg-primary/30'}"
			>
				<Users class="h-3.5 w-3.5" />
				<span>Friends</span>
				{#if selectedFriendsCount > 0}
					<span
						class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-1 text-[10px] font-bold text-background"
					>
						{selectedFriendsCount}
					</span>
				{/if}
			</button>
		</div>
	</header>

	<div class="flex flex-col gap-2 px-4 pt-3 sm:px-5 empty:hidden">
		{#if matchingStore.indexingNotice}
			{@const notice = matchingStore.indexingNotice}
			<div
				role="status"
				aria-live="polite"
				class="flex items-start gap-2.5 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2.5 text-xs text-foreground"
			>
				<Loader2 class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-secondary" />
				<div>
					<p class="font-medium text-foreground">
						Some of your games aren't in our catalog yet
					</p>
					<p class="mt-0.5 text-muted-foreground">
						{#if notice.batchSize < notice.newGames}
							Fetching details for {notice.batchSize} of {notice.newGames} new titles — this first load
							can take a few extra seconds. Next time will be faster.
						{:else}
							Fetching details for {notice.newGames} new titles — this first load can take a few extra
							seconds. Next time will be faster.
						{/if}
					</p>
				</div>
			</div>
		{/if}

		{#if matchingStore.ownSteamPrivate}
			<div
				class="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
			>
				<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
				<div>
					<p class="font-medium text-amber-100">Your Steam game library is set to Private</p>
					<p class="mt-0.5 text-amber-200/85">
						To match Steam games, open Steam Profile &rarr; Edit Profile &rarr; Privacy Settings and
						set <strong>Game details</strong> to <strong>Public</strong>, then refresh.
					</p>
				</div>
			</div>
		{/if}

		{#if matchingStore.loadError}
			<div
				class="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/15 px-3.5 py-2 text-xs text-red-200"
			>
				<div class="flex items-center gap-2">
					<AlertTriangle class="h-4 w-4 shrink-0" />
					<span>{matchingStore.loadError}</span>
				</div>
				<button
					type="button"
					onclick={() => matchingStore.loadAll(true)}
					class="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-300/30 bg-red-500/20 px-2 py-1 text-[11px] font-medium hover:bg-red-500/30"
				>
					<RefreshCw class="h-3 w-3" />
					Retry
				</button>
			</div>
		{/if}

		{#if matchingStore.selectedFriendNotices.length > 0}
			<div
				class="flex items-start gap-2.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-100"
			>
				<Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
				<div class="space-y-0.5">
					{#each matchingStore.selectedFriendNotices as notice (`${notice.profileId}-${notice.message}`)}
						<p>
							<span class="font-semibold">{notice.name}:</span>
							{notice.message}
						</p>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	<div bind:this={scrollEl} class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
		{#if matchingStore.loadingLibraries}
			<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
				{#each Array.from({ length: 10 }) as _, idx (idx)}
					<div
						class="h-48 animate-pulse rounded-xl border border-border/50 bg-muted/35"
					></div>
				{/each}
			</div>
		{:else if matchingStore.isLoadingAnySelectedFriend}
			<div class="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-muted-foreground">
				<Loader2 class="h-7 w-7 animate-spin text-primary" />
				<p class="text-sm font-medium text-foreground">Loading selected friend libraries...</p>
				<p class="text-xs">Comparing owned games across connected accounts</p>
			</div>
		{:else if matchingStore.visibleGames.length === 0}
			<div class="flex h-full min-h-56 flex-col items-center justify-center gap-3 text-center">
				<div class="rounded-full border border-border/70 bg-muted/40 p-3.5">
					<Gamepad2 class="h-7 w-7 text-muted-foreground" />
				</div>
				<div class="max-w-md space-y-1">
					{#if matchingStore.allUserGames.length === 0}
						<h3 class="text-base font-semibold text-foreground">No games loaded yet</h3>
						<p class="text-xs text-muted-foreground">
							{matchingStore.ownSteamPrivate
								? 'Your Steam game details are private, so no Steam titles could be retrieved.'
								: 'No games were returned from your connected accounts yet.'}
						</p>
					{:else if selectedFriendsCount > 0 && matchingStore.sharedGames.length === 0}
						<h3 class="text-base font-semibold text-foreground">No shared games found</h3>
						<p class="text-xs text-muted-foreground">
							None of your games matched all currently selected friends. Check if a friend's Steam
							profile is private or try selecting fewer friends.
						</p>
					{:else}
						<h3 class="text-base font-semibold text-foreground">No games match your filters</h3>
						<p class="text-xs text-muted-foreground">
							Try disabling the Co-op / Multiplayer toggle or clearing your selected categories.
						</p>
					{/if}
				</div>
				<div class="flex flex-wrap items-center justify-center gap-2">
					{#if matchingStore.selectedCategories.length > 0 || matchingStore.coopOnly}
						<button
							type="button"
							onclick={() => matchingStore.clearCategoryFilters()}
							class="rounded-lg border border-primary/50 bg-primary/20 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-primary/35"
						>
							Clear filters
						</button>
					{/if}
					{#if selectedFriendsCount > 0}
						<button
							type="button"
							onclick={() => matchingStore.clearSelectedFriends()}
							class="rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted/70"
						>
							Clear selected friends
						</button>
					{/if}
				</div>
			</div>
		{:else}
			<div
				bind:this={listEl}
				bind:clientWidth={listWidth}
				class="relative w-full"
				style:height="{$virtualizer.getTotalSize()}px"
			>
				{#each $virtualizer.getVirtualItems() as row (row.key)}
					{@const showCover = rowsWithCovers.has(row.index)}
					<div
						data-index={row.index}
						class="absolute top-0 left-0 grid w-full gap-3 pb-3"
						style:grid-template-columns="repeat({columns}, minmax(0, 1fr))"
						style:transform="translateY({row.start - $virtualizer.options.scrollMargin}px)"
					>
				{#each rows[row.index] ?? [] as game (`${game.platform}-${game.storeGameId}-${game.appId}`)}
					{@const formattedPrice = formatGamePrice(game.price)}
					{@const displayTags = getDisplayTags(game)}
					{@const imageKey = `${game.platform}:${game.storeGameId}`}
					<button
						type="button"
						onclick={() => onSelectGame(game)}
						class="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-background/55 text-left transition-colors [contain:layout_paint_style] hover:border-primary/70 hover:bg-background/80 focus-visible:outline-2 focus-visible:outline-ring"
					>
						<div class="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
							{#if game.imageUrl && !showCover}
								<div
									aria-hidden="true"
									class="h-full w-full animate-pulse bg-muted/60 motion-reduce:animate-none"
								></div>
							{:else if game.imageUrl && !brokenImages.has(imageKey)}
								<img
									src={coverImageUrl(game.imageUrl, COVER_WIDTH)}
									srcset={coverSrcset(game.imageUrl, COVER_WIDTH)}
									sizes={COVER_SIZES}
									alt={game.name}
									loading="lazy"
									decoding="async"
									onerror={() => brokenImages.add(imageKey)}
									class="h-full w-full object-cover"
								/>
							{:else}
								<div class="flex h-full w-full items-center justify-center bg-muted/50 text-muted-foreground">
									<Gamepad2 class="h-8 w-8 opacity-60" />
								</div>
							{/if}

							<div class="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/75 to-transparent"></div>

							<div class="absolute top-2 left-2">
								<PlatformBadge platform={game.platform} />
							</div>

							{#if game.rating !== null}
								<div
									class="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full border border-secondary/40 bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-secondary"
									title="Review score"
								>
									<Star class="h-2.5 w-2.5 fill-secondary text-secondary" />
									<span>{Math.round(game.rating)}%</span>
								</div>
							{/if}

							{#if formattedPrice}
								<span
									class="absolute right-2 bottom-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
								>
									{formattedPrice}
								</span>
							{/if}
						</div>

						<div class="flex flex-1 flex-col justify-between gap-2 p-2.5">
							<h3
								class="line-clamp-2 min-h-[2lh] text-xs font-semibold leading-snug text-foreground group-hover:text-secondary sm:text-sm"
								title={game.name}
							>
								{game.name}
							</h3>

							<div class="flex h-5 min-w-0 gap-1 overflow-hidden">
								{#each displayTags as tag (tag)}
									<span
										class="min-w-0 truncate rounded-md border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[10px] text-muted-foreground"
										>
										{tag}
									</span>
								{/each}
							</div>
						</div>
					</button>
				{/each}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</section>

<svelte:window bind:innerWidth />
