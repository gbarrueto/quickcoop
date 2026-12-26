<script lang="ts">
	import { goto } from '$app/navigation';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Loader2 from '@lucide/svelte/icons/loader-circle';
	import Lock from '@lucide/svelte/icons/lock';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import X from '@lucide/svelte/icons/x';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import LobbyPanel from '$lib/components/lobby/LobbyPanel.svelte';
	import PartyCarousel, { type PartyMember } from '$lib/components/lobby/PartyCarousel.svelte';
	import { SOURCE_META } from '$lib/platforms';
	import { sourceLabel } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import type { Platform } from '$lib/types';
	import type { LibrarySource } from '$lib/domain/matching';
	import {
		getInitials,
		getProfileAvatar,
		getProfileDisplayName,
		getProfilePlatforms
	} from '$lib/domain/friends';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	$effect(() => {
		if (sessionStore.hydrated && !sessionStore.canBeginMatching) {
			void goto('/', { replaceState: true });
		}
	});

	let ownPlatforms = $derived<Platform[]>([
		...(sessionStore.steamId ? (['steam'] as const) : []),
		...(sessionStore.epicAccountId ? (['epic'] as const) : []),
		...(sessionStore.hasGamePass ? (['xbox'] as const) : []),
		...(sessionStore.importedGames.length > 0 ? (['import'] as const) : [])
	]);

	let members = $derived<PartyMember[]>([
		{
			id: 'self',
			name: m.common_you(),
			initials: getInitials(sessionStore.user?.name ?? m.common_you()),
			avatarUrl: null,
			platforms: ownPlatforms,
			counts: matchingStore.partySourceCounts.self ?? {},
			status: libraryStore.isAnyLibraryLoading ? 'loading' : 'ready',
			removable: false
		},
		...friendsStore.selectedProfiles.map<PartyMember>((profile) => {
			return {
				id: profile.profileId,
				name: getProfileDisplayName(profile),
				initials: getInitials(getProfileDisplayName(profile)),
				avatarUrl: getProfileAvatar(profile),
				platforms: getProfilePlatforms(profile),
				counts: matchingStore.partySourceCounts[profile.profileId] ?? {},
				status: friendsStore.friendStatuses.get(profile.profileId) ?? 'ready',
				removable: true
			};
		})
	]);

	let comparing = $derived(
		members.some((member) => member.id !== 'self' && member.status !== 'private' && member.status !== 'unlinked')
	);
	let checking = $derived(
		libraryStore.isAnyLibraryLoading || friendsStore.isLoadingAnySelectedFriend
	);
	let sharedCount = $derived(matchingStore.sharedGames.length);

	let legend = $derived(
		(Object.keys(SOURCE_META) as LibrarySource[]).filter((source) =>
			members.some((member) => member.status === 'ready' && (member.counts[source] ?? 0) > 0)
		)
	);

</script>

<svelte:head>
	<title>{m.lobby_page_title()}</title>
</svelte:head>

<div class="app-screen grained flex h-dvh flex-col overflow-hidden text-foreground xl:min-h-190">
	<AppHeader />

	<div
		class="mx-auto flex w-full max-w-400 min-h-0 flex-1 flex-col gap-3 px-4 pt-3 pb-4 sm:px-6 xl:gap-8 xl:px-14 xl:pt-8 xl:pb-8"
	>
		{#if !sessionStore.localReady || !sessionStore.canBeginMatching}
			<div class="flex flex-1 items-center justify-center">
				<Loader2
					class="h-6 w-6 animate-spin text-primary motion-reduce:animate-none"
					aria-label={m.common_loading()}
				/>
			</div>
		{:else}
			<main class="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row xl:items-stretch xl:gap-12">
				<section
					aria-label={m.party_carousel_aria()}
					class="flex shrink-0 items-center gap-2 overflow-x-auto [scrollbar-width:none] xl:hidden [&::-webkit-scrollbar]:hidden"
				>
					{#each members as member (member.id)}
						<div
							class="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-surface-raised py-1 pr-2.5 pl-1.5 shadow-inset-highlight"
						>
							<Avatar
								seed={member.id}
								initials={member.initials}
								url={member.avatarUrl}
								background={member.status === 'private'
									? 'var(--color-muted)'
									: member.id === 'self'
										? 'var(--color-primary)'
										: undefined}
								class="h-7 w-7 text-xs {member.status === 'private'
									? 'text-muted-foreground'
									: 'text-white'}"
							/>
							<span class="max-w-28 truncate text-sm font-medium">{member.name}</span>
							{#if member.status === 'loading'}
								<Loader2
									class="h-3.5 w-3.5 animate-spin text-foreground/60 motion-reduce:animate-none"
									aria-label={m.party_loading_library_aria()}
								/>
							{:else if member.status === 'private'}
								<Lock
									class="h-3.5 w-3.5 text-amber-200"
									aria-label={m.friends_status_private()}
								/>
							{:else if member.status === 'unlinked'}
								<UserPlus
									class="h-3.5 w-3.5 text-amber-200"
									aria-label={m.friends_status_unlinked()}
								/>
							{/if}
							{#if member.removable}
								<button
									type="button"
									onclick={() => friendsStore.toggleFriend(member.id)}
									aria-label={m.friends_remove_aria({ name: member.name })}
									class="-mr-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-foreground/65 transition-colors hover:bg-foreground/10 hover:text-foreground"
								>
									<X class="h-3.5 w-3.5" />
								</button>
							{/if}
						</div>
					{/each}
					{#if friendsStore.selectedProfiles.length > 1}
						<button
							type="button"
							onclick={() => friendsStore.clearSelectedFriends()}
							class="pill-btn is-sm is-ghost shrink-0 text-foreground/75 hover:text-foreground"
						>
							{m.common_remove_all()}
						</button>
					{/if}
				</section>

				<div
					class="hidden min-w-0 flex-[999_1_640px] flex-col items-center justify-between gap-8 pt-2 text-center xl:flex"
				>
					<div class="flex flex-col items-center gap-2.5">
						<h1 class="text-4xl leading-tight font-bold tracking-tight md:text-5xl">
							{m.lobby_heading()}
						</h1>
						<p class="max-w-130 text-[17px] text-pretty text-foreground/75">
							{m.lobby_subtitle()}
						</p>
					</div>

					<div class="flex w-full flex-1 flex-col items-center justify-center gap-5">
						<PartyCarousel
							{members}
							sharedTotal={sharedCount}
							onRemove={(id) => friendsStore.toggleFriend(id)}
						/>

						{#if legend.length > 0}
							<ul class="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-foreground/75">
								{#each legend as source (source)}
									<li class="inline-flex items-center gap-1.5">
										<span
											class="h-2.5 w-2.5 rounded-[3px]"
											style="background: {SOURCE_META[source].color}"
										></span>
										{sourceLabel(source)}
									</li>
								{/each}
							</ul>
						{/if}
					</div>

					<div class="flex flex-wrap items-center justify-center gap-x-12 gap-y-5">
						<div class="flex items-center gap-4 text-left">
							{#if checking && comparing}
								<Loader2
									class="h-8 w-8 animate-spin text-foreground/60 motion-reduce:animate-none"
									aria-hidden="true"
								/>
								<span class="text-lg font-medium">{m.lobby_checking_libraries()}</span>
							{:else}
								{#if comparing}
									<span
										class="text-[clamp(64px,7vw,92px)] leading-[0.9] font-bold tracking-[-0.05em] tabular-nums {sharedCount
											? 'text-foreground'
											: 'text-muted-foreground'}"
									>
										{sharedCount}
									</span>
								{/if}
								<span class="flex flex-col gap-1">
									<span class="text-lg font-medium">
										{#if !comparing}
											{m.lobby_add_friend_prompt()}
										{:else if sharedCount > 0}
											{m.lobby_games_in_common()}
										{:else}
											{m.lobby_no_games_in_common()}
										{/if}
									</span>
									{#if libraryStore.loadError}
										<span class="flex flex-wrap items-center gap-x-3 text-[13px] text-amber-200">
											{libraryStore.loadError}
											<button
												type="button"
												onclick={() => void libraryStore.reloadAll()}
												class="cursor-pointer font-semibold whitespace-nowrap text-foreground underline-offset-4 hover:underline"
											>
												{m.common_retry()}
											</button>
										</span>
									{:else if members.some((member) => member.status === 'private')}
										<span class="text-[13px] text-muted-foreground">
											{m.lobby_private_excluded()}
										</span>
									{/if}
								</span>
							{/if}
						</div>

						<div class="flex items-center gap-3">
							{#if friendsStore.selectedProfiles.length > 0}
								<button
									type="button"
									onclick={() => friendsStore.clearSelectedFriends()}
									class="pill-btn is-ghost h-11 px-5 text-[15px] text-foreground/75 hover:text-foreground"
								>
									{m.common_remove_all()}
								</button>
							{/if}
							<button
								type="button"
								onclick={() => void goto('/matching')}
								class="inline-flex cursor-pointer items-center gap-3 rounded-full bg-quaternary px-11 py-4.5 text-[19px] font-semibold whitespace-nowrap text-white shadow-[inset_0_1px_0_oklch(97%_0.01_268/0.2),0_4px_14px_oklch(58.8%_0.118_56/0.14)] transition-[background,box-shadow] duration-200 hover:bg-[oklch(64%_0.12_56)] hover:shadow-[inset_0_1px_0_oklch(97%_0.01_268/0.2),0_6px_18px_oklch(58.8%_0.118_56/0.22)] active:bg-quaternary active:shadow-[inset_0_1px_0_oklch(97%_0.01_268/0.2),0_4px_14px_oklch(58.8%_0.118_56/0.14)]"
							>
								{m.lobby_start_matching()}
								<ArrowRight class="h-5 w-5" />
							</button>
						</div>
					</div>
				</div>

				<div class="flex min-h-0 flex-1 flex-col xl:max-w-100 xl:flex-[1_1_340px]">
					<LobbyPanel />
				</div>

				<div class="flex shrink-0 items-center justify-between gap-3 pt-0.5 xl:hidden">
					<div class="flex min-w-0 items-center gap-2.5 text-left">
						{#if checking && comparing}
							<Loader2
								class="h-5 w-5 shrink-0 animate-spin text-foreground/60 motion-reduce:animate-none"
								aria-hidden="true"
							/>
							<span class="truncate text-sm font-medium">{m.lobby_checking_libraries()}</span>
						{:else}
							{#if comparing}
								<span
									class="shrink-0 text-3xl leading-none font-bold tracking-[-0.04em] tabular-nums {sharedCount
										? 'text-foreground'
										: 'text-muted-foreground'}"
								>
									{sharedCount}
								</span>
							{/if}
							<span class="flex min-w-0 flex-col gap-0.5">
								<span
									class={!comparing
										? 'text-[13px] leading-tight text-foreground/80'
										: 'text-sm leading-tight font-medium'}
								>
									{#if !comparing}
										{m.lobby_add_friend_prompt()}
									{:else if sharedCount > 0}
										{m.lobby_games_in_common()}
									{:else}
										{m.lobby_no_games_in_common()}
									{/if}
								</span>
								{#if libraryStore.loadError}
									<span class="flex items-center gap-2 text-xs text-amber-200">
										<span class="truncate">{libraryStore.loadError}</span>
										<button
											type="button"
											onclick={() => void libraryStore.reloadAll()}
											class="cursor-pointer font-semibold whitespace-nowrap text-foreground underline-offset-4 hover:underline"
										>
											{m.common_retry()}
										</button>
									</span>
								{:else if members.some((member) => member.status === 'private')}
									<span class="truncate text-xs text-muted-foreground">
										{m.lobby_private_excluded()}
									</span>
								{/if}
							</span>
						{/if}
					</div>

					<button
						type="button"
						onclick={() => void goto('/matching')}
						class="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full bg-quaternary px-5 py-3 text-[15px] font-semibold whitespace-nowrap text-white shadow-[inset_0_1px_0_oklch(97%_0.01_268/0.2),0_4px_14px_oklch(58.8%_0.118_56/0.14)] transition-[background,box-shadow] duration-200 hover:bg-[oklch(64%_0.12_56)] active:bg-quaternary"
					>
						{m.lobby_start_matching()}
						<ArrowRight class="h-4 w-4" />
					</button>
				</div>
			</main>
		{/if}
	</div>
</div>
