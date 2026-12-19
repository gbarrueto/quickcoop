<script lang="ts">
	import { Loader2 } from '@lucide/svelte';
	import LibraryEmptyState from './LibraryEmptyState.svelte';
	import LibraryHeader from './LibraryHeader.svelte';
	import LibraryNotices from './LibraryNotices.svelte';
	import VirtualGameGrid from './VirtualGameGrid.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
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

	let scrollEl = $state<HTMLDivElement | null>(null);
</script>

<section
	class="flex h-full min-h-0 flex-col rounded-2xl border border-border/70 bg-card/85 shadow-xl"
>
	<LibraryHeader
		{recommendationsOpen}
		{categoriesOpen}
		{friendsOpen}
		{onOpenRecommendations}
		{onToggleCategories}
		{onToggleFriends}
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
				<p class="text-sm font-medium text-foreground">{m.library_loading_friends_title()}</p>
				<p class="text-xs">{m.library_loading_friends_desc()}</p>
			</div>
		{:else if matchingStore.visibleGames.length === 0}
			<LibraryEmptyState />
		{:else}
			<VirtualGameGrid games={matchingStore.visibleGames} {scrollEl} {onSelectGame} />
		{/if}
	</div>
</section>
