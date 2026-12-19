<script lang="ts">
	import { Filter, Sparkles, Users } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';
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
			return m.library_loading();
		}
		const visible = matchingStore.visibleGames.length;
		const shared = matchingStore.sharedGames.length;
		const total = matchingStore.playableGames.length;

		if (selectedFriendsCount > 0) {
			const friends =
				selectedFriendsCount === 1
					? m.library_friend_one()
					: m.library_friend_many({ count: selectedFriendsCount });
			if (visible !== shared) {
				return m.library_sub_shared_filtered({ visible, shared, friends, total });
			}
			return shared === 1
				? m.library_sub_shared_one({ friends })
				: m.library_sub_shared_many({ shared, friends });
		}

		if (visible !== total) {
			return total === 1
				? m.library_sub_filtered_one({ visible })
				: m.library_sub_filtered_many({ visible, total });
		}
		return total === 1 ? m.library_sub_total_one() : m.library_sub_total_many({ total });
	});
</script>

<header
	class="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3 sm:px-5"
>
	<div class="min-w-0">
		<h2 class="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
			{m.library_title()}
		</h2>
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
			<span>{m.library_coop_toggle()}</span>
		</button>

		<button
			type="button"
			onclick={onOpenRecommendations}
			class="inline-flex items-center gap-1.5 rounded-lg border border-quaternary/60 px-3 py-1.5 text-xs font-medium text-quaternary-foreground transition-colors sm:text-sm {recommendationsOpen
				? 'bg-quaternary'
				: 'bg-quaternary/30 hover:bg-quaternary/55'}"
		>
			<Sparkles class="h-3.5 w-3.5" />
			<span>{m.library_recommendations()}</span>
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
			<span>{m.categories_title()}</span>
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
			<span>{m.lobby_friends()}</span>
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
