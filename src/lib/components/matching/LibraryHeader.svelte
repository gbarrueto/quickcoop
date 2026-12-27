<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Filter from '@lucide/svelte/icons/funnel';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Users from '@lucide/svelte/icons/users';
	import IconButton from '$lib/components/IconButton.svelte';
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

	let selectedFriendsCount = $derived(friendsStore.selectedProfiles.length);
	let activeFiltersCount = $derived(
		matchingStore.selectedCategories.length + matchingStore.activeSources.length
	);

	const BTN_BASE =
		'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm';

	let loading = $derived(libraryStore.loadingLibraries || friendsStore.isLoadingAnySelectedFriend);
	let countSubtitle = $derived.by(() => {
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

	let drawerButtons = $derived([
		{
			id: 'categories' as const,
			label: m.categories_title(),
			Icon: Filter,
			count: activeFiltersCount
		},
		{
			id: 'friends' as const,
			label: m.lobby_friends(),
			Icon: Users,
			count: selectedFriendsCount
		}
	]);
</script>

<header
	class="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3 sm:px-5"
>
	<div class="flex min-w-0 items-center gap-2">
		<IconButton href="/lobby" label={m.library_change_players()} icon={ArrowLeft} />
		<div class="min-w-0">
			<h2 class="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
				{m.library_title()}
			</h2>
			{#if loading}
				<span aria-hidden="true" class="skeleton my-0.5 h-3 w-48 sm:my-0.75 sm:h-3.5"></span>
			{:else}
				<p class="truncate text-xs text-muted-foreground sm:text-sm">{countSubtitle}</p>
			{/if}
		</div>
	</div>

	<div class="flex flex-wrap items-center gap-2">
		<button
			type="button"
			onclick={() => (matchingStore.coopOnly = !matchingStore.coopOnly)}
			aria-pressed={matchingStore.coopOnly}
			class="{BTN_BASE} {matchingStore.coopOnly
				? 'border-secondary bg-secondary/20 text-secondary shadow-xs'
				: 'border-border/80 bg-background/40 text-foreground/85 hover:border-secondary/60 hover:text-foreground'}"
		>
			<Users class="hidden h-3.5 w-3.5 sm:block" />
			<span>{m.library_coop_toggle()}</span>
		</button>

		<div class="flex items-center">
			<IconButton
				label={m.library_recommendations()}
				icon={Sparkles}
				selected={recommendationsOpen}
				onclick={onOpenRecommendations}
			/>
			<SortSelect />
			{#each drawerButtons as btn (btn.id)}
				<IconButton
					label={btn.label}
					icon={btn.Icon}
					count={btn.count}
					selected={activeDrawer === btn.id}
					aria-expanded={activeDrawer === btn.id}
					onclick={() => onToggleDrawer(btn.id)}
				/>
			{/each}
		</div>
	</div>
</header>
