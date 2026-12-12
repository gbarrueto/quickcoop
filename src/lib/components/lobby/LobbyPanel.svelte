<script lang="ts">
	import { Loader2, Lock, Search, UserPlus, Users } from '@lucide/svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { PLATFORM_ICONS } from '$lib/components/lobby/PartyCarousel.svelte';
	import { hashIdFromString, identityKey } from '$lib/domain/matching';
	import {
		getInitials,
		getProfileAvatar,
		getProfileDisplayName,
		matchingStore
	} from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { FriendProfile } from '$lib/types';

	let {
		onConnectSteam,
		onOpenEpic
	}: {
		onConnectSteam: () => void;
		onOpenEpic: () => void;
	} = $props();

	let searchQuery = $state('');
	let brokenAvatars = $state<Record<string, boolean>>({});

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
</script>

<aside class="flex min-h-0 flex-1 flex-col gap-8 rounded-3xl bg-surface-raised p-6 shadow-panel">
	<section aria-labelledby="lobby-accounts" class="flex flex-col gap-2">
		<div class="flex items-baseline justify-between gap-4 px-1 pb-1.5">
			<h2 id="lobby-accounts" class="text-[15px] font-semibold text-foreground/80">Your accounts</h2>
			<a href="/account" class="text-[13px] text-foreground/80 hover:text-foreground">Manage</a>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.steam.src} alt="" class="h-5.5 w-5.5 invert" />
				{#if sessionStore.steamId}
					Steam Family
					<span class="text-xs font-normal text-muted-foreground">Soon</span>
				{:else}
					Steam
				{/if}
			</span>
			{#if sessionStore.steamId}
				<Switch checked={false} disabled label="Include the Steam family library" />
			{:else}
				<button type="button" onclick={onConnectSteam} class="panel-btn">Connect</button>
			{/if}
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.xbox.src} alt="" class="h-5.5 w-5.5 invert" />
				Game Pass
			</span>
			<Switch
				checked={sessionStore.hasGamePass}
				label="I have Game Pass"
				onchange={() => sessionStore.toggleGamePass()}
			/>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.epic.src} alt="" class="h-5.5 w-5.5 invert" />
				Epic
				{#if sessionStore.epicNeedsResync}
					<span class="text-xs font-normal text-amber-200">Needs update</span>
				{/if}
			</span>
			<button type="button" onclick={onOpenEpic} class="panel-btn">
				{sessionStore.epicAccountId ? 'Update' : 'Connect'}
			</button>
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">Friends</h2>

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

		{#if matchingStore.ownSteamFriendsPrivate}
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
					{@const avatarUrl = getProfileAvatar(profile)}
					{@const state = friendState(profile)}
					<div
						class="flex items-center gap-3 rounded-2xl py-2 pr-1.5 pl-2 transition-colors hover:bg-foreground/5"
					>
						<span
							aria-hidden="true"
							class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white shadow-inset-highlight"
							style="background: oklch(44% 0.13 {hashIdFromString(profile.profileId) % 360})"
						>
							{#if avatarUrl && !brokenAvatars[profile.profileId]}
								<img
									src={avatarUrl}
									alt=""
									loading="lazy"
									class="h-full w-full object-cover"
									onerror={() =>
										(brokenAvatars = { ...brokenAvatars, [profile.profileId]: true })}
								/>
							{:else}
								{getInitials(name)}
							{/if}
						</span>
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
	</section>
</aside>

<style>
	.panel-btn {
		height: 2.125rem;
		cursor: pointer;
		border-radius: 9999px;
		padding: 0 0.875rem;
		font-size: 13px;
		white-space: nowrap;
		background: color-mix(in oklch, var(--foreground) 10%, transparent);
		transition: background 0.2s;
	}

	.panel-btn:hover {
		background: color-mix(in oklch, var(--foreground) 16%, transparent);
	}

	.panel-btn:active {
		background: color-mix(in oklch, var(--foreground) 22%, transparent);
	}

	.friend-list {
		scrollbar-width: thin;
	}
</style>
