<script lang="ts">
	import { Filter, Sparkles, Users } from '@lucide/svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';

	let {
		recommendationsOpen = false,
		categoriesOpen = false,
		friendsOpen = false,
		onOpenRecommendations,
		onToggleCategories,
		onToggleFriends
	}: {
		recommendationsOpen?: boolean;
		categoriesOpen?: boolean;
		friendsOpen?: boolean;
		onOpenRecommendations: () => void;
		onToggleCategories: () => void;
		onToggleFriends: () => void;
	} = $props();

	let selectedFriendsCount = $derived(friendsStore.selectedProfiles.length);
	let activeCategoriesCount = $derived(matchingStore.selectedCategories.length);

	let countSubtitle = $derived.by(() => {
		if (libraryStore.loadingLibraries) {
			return 'Loading your connected libraries...';
		}
		const visible = matchingStore.visibleGames.length;
		const shared = matchingStore.sharedGames.length;
		const total = matchingStore.playableGames.length;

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
</script>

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
