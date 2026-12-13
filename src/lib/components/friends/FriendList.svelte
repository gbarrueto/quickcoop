<script lang="ts">
	import { Link2, Loader2, Lock, Search, Unlink, UserPlus, Users, X } from '@lucide/svelte';
	import FriendAvatar from '$lib/components/friends/FriendAvatar.svelte';
	import LinkAccountDialog from '$lib/components/friends/LinkAccountDialog.svelte';
	import { PLATFORM_ICONS } from '$lib/components/lobby/PartyCarousel.svelte';
	import { identityKey, isAccountLinked } from '$lib/domain/matching';
	import { getProfileDisplayName, matchingStore } from '$lib/stores/matching.svelte';
	import type { FriendProfile } from '$lib/types';

	let searchQuery = $state('');
	let linking = $state<FriendProfile | null>(null);

	let filteredFriends = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return matchingStore.friends;
		return matchingStore.friends.filter((profile) =>
			profile.identities.some(
				(id) =>
					id.displayName.toLowerCase().includes(q) ||
					(id.qcoopUsername && id.qcoopUsername.toLowerCase().includes(q))
			)
		);
	});

	function friendState(profile: FriendProfile): 'private' | 'unlinked' | null {
		if (profile.identities.some((id) => id.platform === 'steam' && id.isPrivate)) return 'private';
		if (profile.identities.every((id) => id.platform === 'epic' && !id.qcoopUserId)) {
			return 'unlinked';
		}
		return null;
	}

	function isLoading(profile: FriendProfile): boolean {
		return profile.identities.some((id) => Boolean(matchingStore.loadingFriendIds[identityKey(id)]));
	}

	/** Stores that still have friends with a single account, i.e. something to link to. */
	let linkablePlatforms = $derived(
		new Set(
			matchingStore.friends
				.filter((profile) => profile.identities.length === 1)
				.map((profile) => profile.identities[0].platform)
		)
	);

	/** A friend with one store account can be linked to a friend's account on the other store. */
	function canLink(profile: FriendProfile): boolean {
		const [only] = profile.identities;
		if (!matchingStore.canMergePlatforms || profile.identities.length !== 1) return false;
		if (only.platform === 'steam') return linkablePlatforms.has('epic');
		if (only.platform === 'epic') return linkablePlatforms.has('steam');
		return false;
	}
</script>

<div class="flex min-h-0 flex-1 flex-col gap-3">
	<label class="relative flex">
		<span class="sr-only">Search friends</span>
		<Search
			class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
		/>
		<input
			type="search"
			bind:value={searchQuery}
			placeholder="Search by name"
			class="h-11 flex-1 rounded-full bg-background/70 pr-4 pl-10 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
		/>
	</label>

	{#if matchingStore.mergeNotice}
		<p class="flex items-start justify-between gap-2 px-1 text-xs text-foreground/80">
			{matchingStore.mergeNotice}
			<button
				type="button"
				onclick={() => matchingStore.clearMergeNotice()}
				aria-label="Dismiss"
				class="cursor-pointer text-muted-foreground hover:text-foreground"
			>
				<X class="h-3.5 w-3.5" />
			</button>
		</p>
	{:else if matchingStore.ownSteamFriendsPrivate}
		<p class="px-1 text-xs text-amber-200">
			Your Steam friends list is private. Make it public in Steam to see Steam friends here.
		</p>
	{:else if matchingStore.epicFriendsNeedResync}
		<p class="px-1 text-xs text-amber-200">Update your Epic games to load your Epic friends.</p>
	{/if}

	<div class="friend-list -mx-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2">
		{#if matchingStore.loadingFriends}
			<div class="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
				<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" />Loading friends
			</div>
		{:else if filteredFriends.length === 0}
			<div class="flex flex-col items-center gap-2 py-10 text-center">
				<Users class="h-5 w-5 text-muted-foreground" />
				<p class="max-w-60 text-[13px] text-muted-foreground">
					{matchingStore.friends.length === 0
						? 'Connect Steam or Epic with a visible friends list to add friends.'
						: 'No friends match that name.'}
				</p>
			</div>
		{:else}
			{#each filteredFriends as profile (profile.profileId)}
				{@const name = getProfileDisplayName(profile)}
				{@const state = friendState(profile)}
				{@const qcoopUsername = profile.identities.find((id) => id.qcoopUsername)?.qcoopUsername}
				{@const manuallyLinked = profile.identities.length > 1 && !isAccountLinked(profile)}
				<div
					class="flex items-center gap-3 rounded-2xl py-2 pr-1.5 pl-2 transition-colors hover:bg-foreground/5"
				>
					<FriendAvatar {profile} />
					<div class="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
						<span class="flex items-center gap-2">
							<span class="truncate text-[15px] font-medium">{name}</span>
							{#each profile.identities as identity (identityKey(identity))}
								{#if identity.platform === 'steam' || identity.platform === 'epic'}
									<img
										src={PLATFORM_ICONS[identity.platform].src}
										alt={PLATFORM_ICONS[identity.platform].alt}
										class="h-3.25 w-3.25 shrink-0 opacity-75 invert"
									/>
								{/if}
							{/each}
							{#if qcoopUsername}
								<span
									title={`QuickCoop user: ${qcoopUsername}`}
									class="shrink-0 rounded-full bg-secondary/15 px-1.5 py-0.5 text-[11px] leading-none font-medium text-secondary"
								>
									QCoop
								</span>
							{/if}
						</span>
						{#if state === 'private'}
							<span class="inline-flex items-center gap-1.5 text-xs text-amber-200">
								<Lock class="h-2.75 w-2.75" />Private profile
							</span>
						{:else if state === 'unlinked'}
							<span class="inline-flex items-center gap-1.5 text-xs text-amber-200">
								<UserPlus class="h-2.75 w-2.75" />Not on QuickCoop
							</span>
						{/if}
					</div>
					{#if canLink(profile)}
						<button
							type="button"
							onclick={() => (linking = profile)}
							aria-label={`Link ${name}'s ${profile.identities[0].platform === 'steam' ? 'Epic Games' : 'Steam'} account`}
							title="Link account"
							class="icon-btn"
						>
							<Link2 class="h-4 w-4" />
						</button>
					{:else if manuallyLinked}
						<button
							type="button"
							onclick={() => matchingStore.unmergeFriend(profile.profileId)}
							aria-label={`Unlink ${name}'s accounts`}
							title="Unlink accounts"
							class="icon-btn"
						>
							<Unlink class="h-4 w-4" />
						</button>
					{/if}
					<button
						type="button"
						onclick={() => matchingStore.toggleFriend(profile.profileId)}
						aria-pressed={profile.selected}
						aria-label={`${profile.selected ? 'Remove' : 'Add'} ${name}`}
						class="flex h-9 min-w-18 shrink-0 cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors {profile.selected
							? 'bg-secondary text-background active:brightness-95'
							: 'bg-foreground/10 text-foreground hover:bg-foreground/15 active:bg-foreground/20'}"
					>
						{#if profile.selected && isLoading(profile)}
							<Loader2 class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
						{:else}
							{profile.selected ? 'Added' : 'Add'}
						{/if}
					</button>
				</div>
			{/each}
		{/if}
	</div>
</div>

<LinkAccountDialog bind:profile={linking} />

<style>
	.friend-list {
		scrollbar-width: thin;
	}

	.icon-btn {
		display: flex;
		height: 2.25rem;
		width: 2.25rem;
		flex-shrink: 0;
		cursor: pointer;
		align-items: center;
		justify-content: center;
		border-radius: 9999px;
		color: color-mix(in oklch, var(--foreground) 70%, transparent);
		transition:
			color 150ms ease,
			background 150ms ease;
	}

	.icon-btn:hover {
		color: var(--foreground);
		background: color-mix(in oklch, var(--foreground) 10%, transparent);
	}

	.icon-btn:active {
		background: color-mix(in oklch, var(--foreground) 16%, transparent);
	}
</style>
