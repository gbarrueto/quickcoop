<script lang="ts">
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import { Link2, Loader2, Lock, UserPlus, Users, X } from '@lucide/svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import LinkAccountDialog from '$lib/components/friends/LinkAccountDialog.svelte';
	import FriendIdentity from './FriendIdentity.svelte';
	import { identityKey } from '$lib/domain/matching';
	import { getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import type { FriendProfile } from '$lib/types';

	let searchQuery = $state('');
	let linkingKey = $state<string | null>(null);

	let filteredFriends = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return friendsStore.friends;
		return friendsStore.friends.filter((profile) =>
			profile.identities.some(
				(id) =>
					id.displayName.toLowerCase().includes(q) ||
					(id.qcoopUsername && id.qcoopUsername.toLowerCase().includes(q))
			)
		);
	});

	const statusOf = (profile: FriendProfile) => friendsStore.friendStatuses.get(profile.profileId);

</script>

<div class="flex min-h-0 flex-1 flex-col gap-3">
	<SearchField bind:value={searchQuery} label={m.friends_search_label()} />

	{#if friendsStore.mergeNotice?.done}
		{#key friendsStore.mergeNotice}
			<TimedNotice
				onexpire={() => friendsStore.clearMergeNotice()}
				class="flex items-start justify-between gap-2 px-1 pb-1.5 text-xs text-foreground/80"
			>
				{friendsStore.mergeNotice.text}
				<button
					type="button"
					onclick={() => friendsStore.clearMergeNotice()}
					aria-label={m.friends_dismiss()}
					class="cursor-pointer text-muted-foreground hover:text-foreground"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			</TimedNotice>
		{/key}
	{:else if friendsStore.mergeNotice}
		<p role="alert" class="flex items-start justify-between gap-2 px-1 text-xs text-foreground/80">
			{friendsStore.mergeNotice.text}
			<button
				type="button"
				onclick={() => friendsStore.clearMergeNotice()}
				aria-label={m.friends_dismiss()}
				class="cursor-pointer text-muted-foreground hover:text-foreground"
			>
				<X class="h-3.5 w-3.5" />
			</button>
		</p>
	{:else if libraryStore.ownSteamFriendsPrivate}
		<p class="px-1 text-xs text-amber-200">
			{m.friends_steam_private_prefix()}
			<strong class="font-semibold">{m.friends_steam_private_hl()}</strong>
			{m.friends_steam_private_suffix()} <HelpLink topic="privacy" />
		</p>
	{:else if libraryStore.epicFriendsNeedResync}
		<p class="px-1 text-xs text-amber-200">{m.friends_epic_needs_resync()}</p>
	{/if}

	<div class="-mx-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2">
		{#if libraryStore.loadingFriends}
			<div class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
				<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" />{m.friends_loading()}
			</div>
		{:else if filteredFriends.length === 0}
			<div class="flex flex-col items-center gap-2 py-10 text-center">
				<Users class="h-5 w-5 text-muted-foreground" />
				<p class="max-w-60 text-[13px] text-muted-foreground">
					{friendsStore.friends.length === 0
						? m.friends_empty_connect()
						: m.friends_empty_search()}
				</p>
			</div>
		{:else}
			{#each filteredFriends as profile (profile.profileId)}
				{@const name = getProfileDisplayName(profile)}
				{@const state = statusOf(profile)}
				<div
					class="flex items-center gap-3 rounded-2xl py-2 pr-1.5 pl-2 transition-colors hover:bg-foreground/5"
				>
					<FriendIdentity {profile}>
						{#snippet status()}
							{#if state === 'private'}
								<span class="inline-flex items-center gap-1.5 text-xs text-amber-200">
									<Lock class="h-2.75 w-2.75" />{m.friends_status_private()}
								</span>
							{:else if state === 'unlinked'}
								<span class="inline-flex items-center gap-1.5 text-xs text-amber-200">
									<UserPlus class="h-2.75 w-2.75" />{m.friends_status_unlinked()}
								</span>
							{/if}
						{/snippet}
					</FriendIdentity>
					{#if friendsStore.friends.length > 1}
						<button
							type="button"
							onclick={() => (linkingKey = identityKey(profile.identities[0]))}
							aria-label={m.friends_link_accounts_aria({ name })}
							title={m.friends_link_accounts_title()}
							class="pill-btn is-icon"
						>
							<Link2 class="h-4 w-4" />
						</button>
					{/if}
					<button
						type="button"
						onclick={() => friendsStore.toggleFriend(profile.profileId)}
						aria-pressed={profile.selected}
						aria-label={profile.selected ? m.friends_remove_aria({ name }) : m.friends_add_aria({ name })}
						class="flex h-9 min-w-18 shrink-0 cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors {profile.selected
							? 'bg-secondary text-background active:brightness-95'
							: 'bg-foreground/10 text-foreground hover:bg-foreground/15 active:bg-foreground/20'}"
					>
						{#if profile.selected && state === 'loading'}
							<Loader2 class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
						{:else}
							{profile.selected ? m.friends_added() : m.friends_add()}
						{/if}
					</button>
				</div>
			{/each}
		{/if}
	</div>
</div>

<LinkAccountDialog bind:accountKey={linkingKey} />
