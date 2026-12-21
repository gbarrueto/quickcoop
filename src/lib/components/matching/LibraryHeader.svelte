<script lang="ts">
	import { ArrowLeft, Filter, Sparkles, Users } from '@lucide/svelte';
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
	let activeCategoriesCount = $derived(matchingStore.selectedCategories.length);

	const BTN_BASE =
		'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm';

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

	let drawerButtons = $derived([
		{
			id: 'categories' as const,
			label: m.categories_title(),
			Icon: Filter,
			count: activeCategoriesCount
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
	<div class="flex min-w-0 items-center gap-3">
		<a
			href="/lobby"
			class="{BTN_BASE} shrink-0 border-border/80 bg-background/40 text-foreground/85 hover:border-foreground/40 hover:text-foreground"
		>
			<ArrowLeft class="h-3.5 w-3.5" />
			<span>{m.library_change_players()}</span>
		</a>
		<div class="min-w-0">
			<h2 class="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
				{m.library_title()}
			</h2>
			<p class="truncate text-xs text-muted-foreground sm:text-sm">{countSubtitle}</p>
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
			<Users class="h-3.5 w-3.5" />
			<span>{m.library_coop_toggle()}</span>
		</button>

		<button
			type="button"
			onclick={onOpenRecommendations}
			class="{BTN_BASE} border-quaternary/60 text-quaternary-foreground {recommendationsOpen
				? 'bg-quaternary'
				: 'bg-quaternary/30 hover:bg-quaternary/55'}"
		>
			<Sparkles class="h-3.5 w-3.5" />
			<span>{m.library_recommendations()}</span>
		</button>

		{#each drawerButtons as btn (btn.id)}
			{@const isOpen = activeDrawer === btn.id}
			<button
				type="button"
				onclick={() => onToggleDrawer(btn.id)}
				aria-expanded={isOpen}
				class="{BTN_BASE} border-primary/50 text-foreground {isOpen
					? 'bg-primary'
					: 'bg-primary/15 hover:bg-primary/30'}"
			>
				<btn.Icon class="h-3.5 w-3.5" />
				<span>{btn.label}</span>
				{#if btn.count > 0}
					<span
						class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-1 text-[10px] font-bold text-background"
					>
						{btn.count}
					</span>
				{/if}
			</button>
		{/each}
	</div>
</header>
