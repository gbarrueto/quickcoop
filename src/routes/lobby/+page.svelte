<script lang="ts">
	import { goto } from '$app/navigation';
	import { ArrowRight, Loader2 } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import LobbyPanel from '$lib/components/lobby/LobbyPanel.svelte';
	import PartyCarousel, { type PartyMember } from '$lib/components/lobby/PartyCarousel.svelte';
	import { SOURCE_META } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import type { Platform } from '$lib/types';
	import type { LibrarySource } from '$lib/domain/matching';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';
	import { familyStore } from '$lib/stores/family.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let steamModalOpen = $state(false);
	let epicModalOpen = $state(false);

	$effect(() => libraryStore.followSession());
	$effect(() => gameVisibilityStore.followSession());
	$effect(() => familyStore.followSession());
	$effect(() => secondAccountsStore.followSession());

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
				platforms: profile.identities
					.map((id) => id.platform)
					.filter((platform): platform is Platform => platform === 'steam' || platform === 'epic'),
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

	function sourceLabel(source: LibrarySource): string {
		if (source === 'family') return m.source_family();
		if (source === 'import') return m.source_import();
		return SOURCE_META[source].label;
	}
</script>

<svelte:head>
	<title>{m.lobby_page_title()}</title>
</svelte:head>

<div class="app-screen grained flex min-h-dvh flex-col text-foreground xl:h-dvh xl:min-h-190">
	<div
		class="mx-auto flex w-full max-w-400 min-h-0 flex-1 flex-col gap-8 px-5 pt-7 pb-8 sm:px-10 lg:px-14"
	>
		<AppHeader />

		{#if !sessionStore.localReady || !sessionStore.canBeginMatching}
			<div class="flex flex-1 items-center justify-center">
				<Loader2
					class="h-6 w-6 animate-spin text-primary motion-reduce:animate-none"
					aria-label={m.common_loading()}
				/>
			</div>
		{:else}
			<div class="flex min-h-0 flex-1 flex-wrap items-stretch gap-12 xl:flex-nowrap">
				<main
					class="flex min-w-0 flex-[999_1_640px] flex-col items-center justify-between gap-8 pt-2 text-center"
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
												onclick={() => void libraryStore.loadAll(true)}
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
				</main>

				<div class="flex max-h-[80dvh] max-w-100 flex-[1_1_340px] flex-col xl:max-h-none">
					<LobbyPanel
						onConnectSteam={() => (steamModalOpen = true)}
						onOpenEpic={() => (epicModalOpen = true)}
					/>
				</div>
			</div>
		{/if}
	</div>
</div>

<SteamConnectDialog bind:open={steamModalOpen} />
<EpicConnectDialog bind:open={epicModalOpen} />
