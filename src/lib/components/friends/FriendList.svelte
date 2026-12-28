<script lang="ts">
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import Check from '@lucide/svelte/icons/check';
	import Link2 from '@lucide/svelte/icons/link-2';
	import Lock from '@lucide/svelte/icons/lock';
	import Plus from '@lucide/svelte/icons/plus';
	import Send from '@lucide/svelte/icons/send';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import Users from '@lucide/svelte/icons/users';
	import X from '@lucide/svelte/icons/x';
	import IconButton from '$lib/components/IconButton.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import LinkAccountDialog from '$lib/components/friends/LinkAccountDialog.svelte';
	import FriendRowsSkeleton from './FriendRowsSkeleton.svelte';
	import FriendIdentity from './FriendIdentity.svelte';
	import { identityKey } from '$lib/domain/matching';
	import { getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import type { FriendProfile } from '$lib/types';

	/** With `pageScroll` the list is part of the page; without it, it scrolls inside its panel. */
	let { pageScroll = false }: { pageScroll?: boolean } = $props();

	let searchQuery = $state('');
	let linkingKey = $state<string | null>(null);
	let listOuterWidth = $state(0);
	let listInnerWidth = $state(0);
	/** Width the list's scrollbar takes from its content: 0 where scrollbars overlay. */
	let scrollbarWidth = $derived(Math.max(0, listOuterWidth - listInnerWidth));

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

	async function copyInviteLink() {
		try {
			await navigator.clipboard.writeText(new URL('/', location.origin).href);
			friendsStore.mergeNotice = { text: m.notice_link_copied(), done: true };
		} catch {
			friendsStore.mergeNotice = { text: m.friends_invite_copy_error(), done: false };
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col gap-3">
	<div class={pageScroll ? 'sticky top-[calc(var(--app-header-h)+0.75rem)] z-10 max-xl:top-[calc(var(--app-header-h)+4.5rem)]' : ''}>
		<SearchField
			bind:value={searchQuery}
			label={m.friends_search_label()}
			solid={pageScroll}
		/>
	</div>

	{#if friendsStore.mergeNotice}
		{#key friendsStore.mergeNotice}
			<TimedNotice
				timed={friendsStore.mergeNotice.done}
				role={friendsStore.mergeNotice.done ? 'status' : 'alert'}
				onexpire={() => friendsStore.clearMergeNotice()}
				class="flex items-start justify-between gap-2 px-1 text-xs text-foreground/80 {friendsStore
					.mergeNotice.done
					? 'pb-1.5'
					: ''}"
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
	{:else if libraryStore.ownSteamFriendsPrivate}
		<p class="px-1 text-xs text-amber-200">
			{m.friends_steam_private_prefix()}
			<strong class="font-semibold">{m.friends_steam_private_hl()}</strong>
			{m.friends_steam_private_suffix()} <HelpLink topic="privacy" />
		</p>
	{:else if libraryStore.epicFriendsNeedResync}
		<p class="px-1 text-xs text-amber-200">{m.friends_epic_needs_resync()}</p>
	{/if}

	<!-- The scrollbar moves into the panel's padding, so the row buttons line up with the controls above the list. -->
	<div
		bind:offsetWidth={listOuterWidth}
		bind:clientWidth={listInnerWidth}
		style:margin-right="-{scrollbarWidth}px"
		class="-ml-2 flex flex-col gap-0.5 pl-2 {pageScroll
			? ''
			: 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}"
	>
		{#if libraryStore.isAnyFriendsLoading && friendsStore.friends.length === 0}
			<FriendRowsSkeleton />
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
				{@const unlinked = state === 'unlinked'}
				<div
					class="flex items-center gap-3 rounded-2xl py-2 pr-1 pl-2 transition-colors {unlinked
						? ''
						: 'hover:bg-foreground/5'}"
				>
					<div
						class="flex min-w-0 flex-1 items-center gap-3 {unlinked ? 'opacity-55 grayscale' : ''}"
					>
						<FriendIdentity {profile}>
							{#snippet status()}
								{#if state === 'private'}
									<span class="inline-flex items-center gap-1.5 text-xs text-amber-200">
										<Lock class="h-2.75 w-2.75" />{m.friends_status_private()}
									</span>
								{:else if unlinked}
									<span class="inline-flex items-center gap-1.5 text-xs">
										<UserPlus class="h-2.75 w-2.75" />{m.friends_status_unlinked()}
									</span>
								{/if}
							{/snippet}
						</FriendIdentity>
					</div>
					{#if unlinked}
						<IconButton
							label={m.friends_invite_aria({ name })}
							icon={Send}
							onclick={copyInviteLink}
						/>
					{:else if friendsStore.friends.length > 1}
						<IconButton
							label={m.friends_link_accounts_aria({ name })}
							icon={Link2}
							onclick={() => (linkingKey = identityKey(profile.identities[0]))}
						/>
					{/if}
					<!-- A friend chosen before their account became unreadable can still be removed. -->
					{#if !unlinked || profile.selected}
						<IconButton
							label={profile.selected ? m.friends_remove_aria({ name }) : m.friends_add_aria({ name })}
							icon={profile.selected ? Check : Plus}
							selected={profile.selected}
							busy={profile.selected && state === 'loading'}
							onclick={() => friendsStore.toggleFriend(profile.profileId)}
						/>
					{/if}
				</div>
			{/each}
		{/if}
	</div>
</div>

<LinkAccountDialog bind:accountKey={linkingKey} />
