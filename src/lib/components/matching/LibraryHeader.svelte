<script lang="ts">
	import Filter from '~icons/ph/funnel-fill';
	import Sparkles from '~icons/ph/sparkle-fill';
	import Users from '~icons/ph/users-fill';
	import IconButton from '$lib/components/IconButton.svelte';
	import PartyBar from './PartyBar.svelte';
	import SortSelect from './SortSelect.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';

	type DrawerId = 'categories' | 'friends';

	let {
		recommendationsOpen = false,
		activeDrawer = null,
		onOpenRecommendations,
		onToggleDrawer
	}: {
		recommendationsOpen?: boolean;
		activeDrawer?: DrawerId | null;
		onOpenRecommendations: () => void;
		onToggleDrawer: (drawer: DrawerId) => void;
	} = $props();

	/** Friends in the comparison; one whose games cannot be read is in the group but not in it. */
	let comparedFriends = $derived(matchingStore.partyMembers.length - 1);
	let activeFiltersCount = $derived(
		matchingStore.selectedCategories.length + matchingStore.activeSources.length
	);

	let loading = $derived(libraryStore.loadingLibraries || friendsStore.isLoadingAnySelectedFriend);
	let countSubtitle = $derived.by(() => {
		const visible = matchingStore.visibleGames.length;
		const shared = matchingStore.sharedGames.length;
		const total = matchingStore.playableGames.length;

		if (comparedFriends > 0) {
			const friends =
				comparedFriends === 1
					? m.library_friend_one()
					: m.library_friend_many({ count: comparedFriends });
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

<header class="matching-bar">
	<div class="matching-bar-row">
		<div class="min-w-0">
			<h1 class="truncate text-xl font-bold tracking-tight sm:text-2xl">
				{comparedFriends > 0 ? m.matching_shared_title() : m.library_title()}
			</h1>
			{#if loading}
				<span aria-hidden="true" class="skeleton my-0.5 h-3 w-48 max-w-full sm:my-0.75 sm:h-3.5"></span>
			{:else}
				<p class="truncate text-xs text-muted-foreground sm:text-sm">{countSubtitle}</p>
			{/if}
		</div>

		<div class="ml-auto shrink-0">
			<PartyBar open={activeDrawer === 'friends'} ontoggle={() => onToggleDrawer('friends')} />
		</div>

		<div class="flex items-center gap-2 max-md:w-full max-md:justify-between">
			<button
				type="button"
				onclick={() => (matchingStore.coopOnly = !matchingStore.coopOnly)}
				aria-pressed={matchingStore.coopOnly}
				class="pill-btn is-sm h-9 gap-1.5 {matchingStore.coopOnly
					? 'bg-secondary font-semibold text-background hover:not-disabled:bg-secondary'
					: ''}"
			>
				<Users class="h-3.5 w-3.5" aria-hidden="true" />
				{m.library_coop_toggle()}
			</button>
			<div class="flex items-center">
				<IconButton
					label={m.library_recommendations()}
					icon={Sparkles}
					selected={recommendationsOpen}
					onclick={onOpenRecommendations}
				/>
				<SortSelect />
				<IconButton
					label={m.categories_title()}
					icon={Filter}
					count={activeFiltersCount}
					selected={activeDrawer === 'categories'}
					aria-expanded={activeDrawer === 'categories'}
					onclick={() => onToggleDrawer('categories')}
				/>
			</div>
		</div>
	</div>
</header>
