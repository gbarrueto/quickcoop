<script lang="ts">
	import { Gamepad2 } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';

	let selectedFriendsCount = $derived(friendsStore.selectedProfiles.length);
</script>

<div class="flex h-full min-h-56 flex-col items-center justify-center gap-3 text-center">
	<div class="rounded-full border border-border/70 bg-muted/40 p-3.5">
		<Gamepad2 class="h-7 w-7 text-muted-foreground" />
	</div>
	<div class="max-w-md space-y-1">
		{#if libraryStore.allUserGames.length === 0}
			<h3 class="text-base font-semibold text-foreground">{m.library_empty_no_games_title()}</h3>
			<p class="text-xs text-muted-foreground">
				{#if libraryStore.ownSteamPrivate}
					{m.library_empty_private_desc()}
					<HelpLink topic="privacy" />
				{:else}
					{m.library_empty_none_returned()}
				{/if}
			</p>
		{:else if selectedFriendsCount > 0 && matchingStore.sharedGames.length === 0}
			<h3 class="text-base font-semibold text-foreground">{m.library_empty_no_shared_title()}</h3>
			<p class="text-xs text-muted-foreground">
				{m.library_empty_no_shared_prefix()}
				<strong class="hl">{m.library_empty_no_shared_hl1()}</strong>
				{m.library_empty_no_shared_mid()}
				<strong class="hl">{m.library_empty_no_shared_hl2()}</strong>{m.library_empty_no_shared_suffix()}
			</p>
		{:else}
			<h3 class="text-base font-semibold text-foreground">{m.library_empty_filtered_title()}</h3>
			<p class="text-xs text-muted-foreground">
				{m.library_empty_filtered_prefix()}
				<strong class="hl">{m.library_coop_toggle()}</strong>
				{m.library_empty_filtered_suffix()}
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
				{m.categories_clear_filters()}
			</button>
		{/if}
		{#if selectedFriendsCount > 0}
			<button
				type="button"
				onclick={() => friendsStore.clearSelectedFriends()}
				class="rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted/70"
			>
				{m.library_clear_friends()}
			</button>
		{/if}
	</div>
</div>
