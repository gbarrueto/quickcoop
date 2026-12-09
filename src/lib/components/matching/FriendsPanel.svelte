<script lang="ts">
	import {
		Check,
		ChevronDown,
		ChevronUp,
		GripVertical,
		Info,
		Loader2,
		Lock,
		Search,
		Unlink,
		UserPlus,
		Users,
		X
	} from '@lucide/svelte';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import { identityKey } from '$lib/domain/matching';
	import {
		getProfileAvatar,
		getProfileDisplayName,
		matchingStore
	} from '$lib/stores/matching.svelte';
	import type { FriendProfile } from '$lib/types';

	let {
		open = false,
		onClose
	}: {
		open: boolean;
		onClose: () => void;
	} = $props();

	let searchQuery = $state('');
	let draggedProfileId = $state<string | null>(null);
	let dropTargetProfileId = $state<string | null>(null);
	let brokenAvatars = $state<Record<string, boolean>>({});

	let canDragMerge = $derived(matchingStore.canMergePlatforms);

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

	function getInitials(name: string): string {
		const parts = name.trim().split(/\s+/).filter(Boolean);
		if (parts.length === 0) return '?';
		if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
		return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
	}

	function isProfileLoading(profile: FriendProfile): boolean {
		return profile.identities.some((id) => Boolean(matchingStore.loadingFriendIds[identityKey(id)]));
	}

	function getQcoopUsername(profile: FriendProfile): string | null {
		for (const id of profile.identities) {
			if (id.qcoopUsername) return id.qcoopUsername;
		}
		return null;
	}

	function hasPrivateSteam(profile: FriendProfile): boolean {
		return profile.identities.some((id) => id.platform === 'steam' && id.isPrivate);
	}

	function hasUnlinkedEpic(profile: FriendProfile): boolean {
		return profile.identities.some((id) => id.platform === 'epic' && !id.qcoopUserId);
	}

	function handleDragStart(event: DragEvent, profileId: string) {
		if (!canDragMerge) return;
		draggedProfileId = profileId;
		event.dataTransfer?.setData('text/plain', profileId);
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
		}
	}

	function handleDragOver(event: DragEvent, targetProfileId: string) {
		if (!canDragMerge || !draggedProfileId || draggedProfileId === targetProfileId) return;
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
		dropTargetProfileId = targetProfileId;
	}

	function handleDragLeave(targetProfileId: string) {
		if (dropTargetProfileId === targetProfileId) {
			dropTargetProfileId = null;
		}
	}

	function handleDrop(event: DragEvent, targetProfileId: string) {
		event.preventDefault();
		const sourceId = draggedProfileId || event.dataTransfer?.getData('text/plain') || null;
		draggedProfileId = null;
		dropTargetProfileId = null;
		if (!sourceId || sourceId === targetProfileId) return;
		matchingStore.mergeFriends(sourceId, targetProfileId);
	}

	function handleDragEnd() {
		draggedProfileId = null;
		dropTargetProfileId = null;
	}
</script>

<aside
	aria-label="Friends drawer"
	class="absolute top-0 right-0 z-30 flex h-full w-full max-w-sm flex-col rounded-r-2xl border-l border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out {open
		? 'translate-x-0'
		: 'pointer-events-none translate-x-full'}"
>
	<header class="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
		<div class="flex items-center gap-2">
			<Users class="h-4 w-4 text-secondary" />
			<h3 class="text-sm font-semibold text-foreground">Friends</h3>
			{#if matchingStore.selectedProfiles.length > 0}
				<span
					class="rounded-full bg-secondary/20 px-2 py-0.5 text-[11px] font-semibold text-secondary"
				>
					{matchingStore.selectedProfiles.length} selected
				</span>
			{/if}
		</div>

		<div class="flex items-center gap-1.5">
			{#if matchingStore.selectedProfiles.length > 0}
				<button
					type="button"
					onclick={() => matchingStore.clearSelectedFriends()}
					class="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
				>
					Clear
				</button>
			{/if}
			<button
				type="button"
				onclick={onClose}
				aria-label="Close friends panel"
				class="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
			>
				<X class="h-4 w-4" />
			</button>
		</div>
	</header>

	<div class="space-y-2 border-b border-border/50 px-4 py-3">
		<div class="relative">
			<Search
				class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
			/>
			<input
				type="text"
				bind:value={searchQuery}
				placeholder="Search friends..."
				class="w-full rounded-lg border border-border/80 bg-input/70 py-1.5 pr-8 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
			/>
			{#if searchQuery}
				<button
					type="button"
					onclick={() => (searchQuery = '')}
					aria-label="Clear search"
					class="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{/if}
		</div>

		{#if canDragMerge}
			<p class="text-[11px] text-muted-foreground">
				Tip: Drag a friend card onto another platform's card to merge them into one person.
			</p>
		{/if}

		{#if matchingStore.mergeNotice}
			<div
				class="flex items-start justify-between gap-2 rounded-lg border border-primary/40 bg-primary/15 px-2.5 py-1.5 text-[11px] text-foreground"
			>
				<span>{matchingStore.mergeNotice}</span>
				<button
					type="button"
					onclick={() => matchingStore.clearMergeNotice()}
					aria-label="Dismiss notice"
					class="shrink-0 text-muted-foreground hover:text-foreground"
				>
					<X class="h-3 w-3" />
				</button>
			</div>
		{/if}

		{#if matchingStore.ownSteamFriendsPrivate}
			<div
				class="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200"
			>
				<Lock class="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
				<span>Your Steam friends list is private. Make it Public in Steam Privacy Settings to load Steam friends.</span>
			</div>
		{/if}

		{#if matchingStore.epicFriendsNeedResync}
			<div
				class="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200"
			>
				<span>
					Epic friends aren't synced yet. Return to the home page and click <strong>Re-sync Epic</strong>
					to load your Epic friends.
				</span>
			</div>
		{/if}
	</div>

	<div class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
		{#if matchingStore.loadingFriends}
			<div class="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
				<Loader2 class="h-5 w-5 animate-spin text-primary" />
				<span class="text-xs">Loading friends...</span>
			</div>
		{:else if filteredFriends.length === 0}
			<div class="flex flex-col items-center justify-center gap-2 py-12 text-center">
				<Users class="h-6 w-6 text-muted-foreground/70" />
				<p class="text-xs font-medium text-foreground">
					{matchingStore.friends.length === 0 ? 'No friends found' : 'No matching friends'}
				</p>
				<p class="max-w-xs text-[11px] text-muted-foreground">
					{matchingStore.friends.length === 0
						? 'Connect Steam or Epic Games with a visible friends list to match libraries.'
						: 'Try a different name filter.'}
				</p>
			</div>
		{:else}
			<div role="list" class="space-y-2">
				{#each filteredFriends as profile (profile.profileId)}
				{@const displayName = getProfileDisplayName(profile)}
				{@const avatarUrl = getProfileAvatar(profile)}
				{@const avatarBroken = brokenAvatars[profile.profileId]}
				{@const qcoopUsername = getQcoopUsername(profile)}
				{@const isMerged = profile.identities.length > 1}
				{@const isLoading = isProfileLoading(profile)}
				{@const steamPrivate = hasPrivateSteam(profile)}
				{@const epicUnlinked = hasUnlinkedEpic(profile)}
				{@const isDropTarget = dropTargetProfileId === profile.profileId}
				{@const isDragged = draggedProfileId === profile.profileId}

				<div
					role="listitem"
					draggable={canDragMerge}
					ondragstart={(e) => handleDragStart(e, profile.profileId)}
					ondragover={(e) => handleDragOver(e, profile.profileId)}
					ondragleave={() => handleDragLeave(profile.profileId)}
					ondrop={(e) => handleDrop(e, profile.profileId)}
					ondragend={handleDragEnd}
					class="rounded-xl border transition-all {isDropTarget
						? 'border-secondary bg-secondary/15 ring-2 ring-secondary/50'
						: profile.selected
							? 'border-primary bg-primary/15'
							: 'border-border/70 bg-background/50 hover:border-border'} {isDragged
						? 'opacity-55'
						: ''}"
				>
					<div class="flex items-start gap-2.5 p-2.5">
						{#if canDragMerge}
							<div
								class="mt-2 cursor-grab text-muted-foreground/60 hover:text-muted-foreground"
								title="Drag to merge across platforms"
							>
								<GripVertical class="h-3.5 w-3.5" />
							</div>
						{/if}

						<button
							type="button"
							onclick={() => matchingStore.toggleFriend(profile.profileId)}
							aria-pressed={profile.selected}
							class="flex min-w-0 flex-1 items-start gap-2.5 text-left"
						>
							<div class="relative shrink-0">
								{#if avatarUrl && !avatarBroken}
									<img
										src={avatarUrl}
										alt={displayName}
										loading="lazy"
										onerror={() => {
											brokenAvatars = { ...brokenAvatars, [profile.profileId]: true };
										}}
										class="h-9 w-9 rounded-full border border-border/80 object-cover"
									/>
								{:else}
									<div
										class="flex h-9 w-9 items-center justify-center rounded-full border border-border/80 bg-muted text-xs font-semibold text-foreground"
									>
										{getInitials(displayName)}
									</div>
								{/if}

								<span
									class="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border transition-colors {profile.selected
										? 'border-primary bg-primary text-foreground'
										: 'border-border bg-card text-transparent'}"
								>
									<Check class="h-2.5 w-2.5" />
								</span>
							</div>

							<div class="min-w-0 flex-1 space-y-1">
								<div class="flex items-center gap-1.5">
									<span class="truncate text-xs font-semibold text-foreground sm:text-sm">
										{displayName}
									</span>
									{#if qcoopUsername}
										<span
											class="shrink-0 rounded-full border border-secondary/40 bg-secondary/15 px-1.5 py-0.5 text-[10px] font-medium text-secondary"
											title={`QuickCoop user: ${qcoopUsername}`}
										>
											QCoop
										</span>
									{/if}
								</div>

								<div class="flex flex-wrap items-center gap-1">
									{#each profile.identities as identity (identityKey(identity))}
										<PlatformBadge platform={identity.platform} />
									{/each}
									{#if isLoading}
										<span class="inline-flex items-center gap-1 text-[10px] text-primary">
											<Loader2 class="h-2.5 w-2.5 animate-spin" />
											Loading...
										</span>
									{/if}
								</div>

								{#if steamPrivate}
									<div
										class="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200"
									>
										<Lock class="h-2.5 w-2.5 shrink-0" />
										<span>Private Steam profile</span>
									</div>
								{/if}

								{#if epicUnlinked}
									<div
										class="inline-flex items-center gap-1 rounded-md border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-200"
									>
										<UserPlus class="h-2.5 w-2.5 shrink-0" />
										<span>Not on QuickCoop yet</span>
									</div>
								{/if}
							</div>
						</button>

						{#if isMerged}
							<div class="flex flex-col items-end gap-1">
								<button
									type="button"
									onclick={() => matchingStore.toggleFriendExpanded(profile.profileId)}
									aria-label={profile.expanded ? 'Collapse merged accounts' : 'Expand merged accounts'}
									class="rounded-md p-1 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
								>
									{#if profile.expanded}
										<ChevronUp class="h-3.5 w-3.5" />
									{:else}
										<ChevronDown class="h-3.5 w-3.5" />
									{/if}
								</button>
								<button
									type="button"
									onclick={() => matchingStore.unmergeFriend(profile.profileId)}
									title="Unmerge linked accounts"
									aria-label="Unmerge linked accounts"
									class="rounded-md p-1 text-muted-foreground hover:bg-destructive/20 hover:text-red-300"
								>
									<Unlink class="h-3.5 w-3.5" />
								</button>
							</div>
						{/if}
					</div>

					{#if isMerged && profile.expanded}
						<div class="space-y-1.5 border-t border-border/50 bg-background/35 px-3 py-2 text-[11px]">
							<div class="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
								<span>Linked identities</span>
								<button
									type="button"
									onclick={() => matchingStore.unmergeFriend(profile.profileId)}
									class="inline-flex items-center gap-1 normal-case text-red-300 hover:underline"
								>
									<Unlink class="h-2.5 w-2.5" />
									Unmerge
								</button>
							</div>
							{#each profile.identities as identity (identityKey(identity))}
								{@const notice = matchingStore.friendNotices[identityKey(identity)]}
								<div class="flex flex-col gap-0.5 rounded-md bg-card/60 px-2 py-1">
									<div class="flex items-center justify-between gap-2">
										<span class="truncate font-medium text-foreground">{identity.displayName}</span>
										<PlatformBadge platform={identity.platform} />
									</div>
									{#if identity.qcoopUsername}
										<span class="text-[10px] text-secondary">@{identity.qcoopUsername}</span>
									{/if}
									{#if notice}
										<span class="inline-flex items-center gap-1 text-[10px] text-amber-200">
											<Info class="h-2.5 w-2.5 shrink-0" />
											{notice}
										</span>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
				{/each}
			</div>
		{/if}
	</div>
</aside>
