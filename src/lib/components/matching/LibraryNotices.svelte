<script lang="ts">
	import { AlertTriangle, EyeOff, Info, Loader2, RefreshCw, X } from '@lucide/svelte';
	import SteamAccessDialog from '$lib/components/account/SteamAccessDialog.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { steamGuidePath } from '$lib/components/help/steam-guide-topics';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';

	let accessOpen = $state(false);
	let privateFriends = $derived(
		friendsStore.selectedFriendNotices.some((notice) => notice.kind === 'private')
	);

	const LINK_COPIED_MS = 2500;
	let linkCopied = $state(false);
	let linkCopiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyPrivacyGuideLink() {
		try {
			await navigator.clipboard.writeText(new URL(steamGuidePath('privacy'), location.origin).href);
		} catch {
			// The browser refused the clipboard: the button keeps its label.
			return;
		}
		linkCopied = true;
		clearTimeout(linkCopiedTimer);
		linkCopiedTimer = setTimeout(() => (linkCopied = false), LINK_COPIED_MS);
	}

	$effect(() => () => clearTimeout(linkCopiedTimer));
</script>

{#snippet readWithAccess()}
	{#if steamAccessStore.canGiveAccess}
		<button type="button" onclick={() => (accessOpen = true)} class="pill-btn is-sm mt-2">
			{m.notice_read_with_access()}
		</button>
	{/if}
{/snippet}

<div class="flex flex-col gap-2 px-4 pt-3 sm:px-5 empty:hidden">
	{#if gameVisibilityStore.lastHidden}
		{@const hidden = gameVisibilityStore.lastHidden}
		{#key hidden.matchKey}
			<TimedNotice
				onexpire={() => (gameVisibilityStore.lastHidden = null)}
				class="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/60 px-3.5 py-2 text-xs text-foreground"
			>
				<span class="flex min-w-0 items-center gap-2">
					<EyeOff class="h-4 w-4 shrink-0 text-muted-foreground" />
					{m.notice_game_hidden()}
				</span>
				<span class="flex shrink-0 items-center gap-1">
					<button
						type="button"
						onclick={() => gameVisibilityStore.show(hidden.matchKey)}
						class="pill-btn is-sm"
					>
						{m.notice_undo()}
					</button>
					<button
						type="button"
						onclick={() => (gameVisibilityStore.lastHidden = null)}
						aria-label={m.friends_dismiss()}
						class="pill-btn is-icon size-[2.125rem]"
					>
						<X class="h-3.5 w-3.5" />
					</button>
				</span>
			</TimedNotice>
		{/key}
	{:else if gameVisibilityStore.error}
		<div
			role="alert"
			class="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/15 px-3.5 py-2 text-xs text-red-200"
		>
			<AlertTriangle class="h-4 w-4 shrink-0" />
			<span>{gameVisibilityStore.error}</span>
		</div>
	{:else if libraryStore.loadError}
		<div
			class="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/15 px-3.5 py-2 text-xs text-red-200"
		>
			<div class="flex items-center gap-2">
				<AlertTriangle class="h-4 w-4 shrink-0" />
				<span>{libraryStore.loadError}</span>
			</div>
			<button
				type="button"
				onclick={() => libraryStore.loadAll(true)}
				class="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-300/30 bg-red-500/20 px-2 py-1 text-[11px] font-medium hover:bg-red-500/30"
			>
				<RefreshCw class="h-3 w-3" />
				{m.common_retry()}
			</button>
		</div>
	{:else if libraryStore.ownSteamPrivate}
		<div
			class="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
		>
			<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
			<div>
				<p class="font-medium text-amber-100">{m.notice_steam_private_title()}</p>
				<p class="mt-0.5 text-amber-200/85">
					{m.notice_steam_private_prefix()}
					<strong class="font-semibold">{m.notice_steam_private_hl1()}</strong>
					{m.notice_steam_private_mid()}
					<strong class="font-semibold">{m.notice_steam_private_hl2()}</strong>
					{m.notice_steam_private_suffix()}
					<HelpLink topic="privacy" />
				</p>
				{@render readWithAccess()}
			</div>
		</div>
	{:else if friendsStore.selectedFriendNotices.length > 0}
		<div
			class="flex items-start gap-2.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-100"
		>
			<Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
			<div class="space-y-0.5">
				{#each friendsStore.selectedFriendNotices as notice (`${notice.profileId}-${notice.kind ?? notice.message}`)}
					<p>
						<span class="font-semibold">{notice.name}:</span>
						{#if notice.kind === 'private'}
							{m.store_friend_private_msg()}
						{:else if notice.kind === 'unlinked'}
							{m.store_friend_unlinked_msg()}
						{:else}
							{notice.message}
						{/if}
					</p>
				{/each}
				{#if privateFriends}
					<p class="text-sky-100/85">
						{m.notice_friends_private_hint()}
						<HelpLink topic="privacy" />
					</p>
					<div class="flex flex-wrap items-center gap-2">
						<button type="button" onclick={copyPrivacyGuideLink} class="pill-btn is-sm mt-2">
							{linkCopied ? m.notice_link_copied() : m.notice_copy_guide_link()}
						</button>
						{@render readWithAccess()}
					</div>
				{/if}
			</div>
		</div>
	{:else if libraryStore.indexingNotice}
		{@const notice = libraryStore.indexingNotice}
		<div
			role="status"
			aria-live="polite"
			class="flex items-start gap-2.5 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2.5 text-xs text-foreground"
		>
			<Loader2 class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-secondary" />
			<div>
				<p class="font-medium text-foreground">{m.notice_indexing_title()}</p>
				<p class="mt-0.5 text-muted-foreground">
					{#if notice.batchSize < notice.newGames}
						{m.notice_indexing_batch({ batchSize: notice.batchSize, newGames: notice.newGames })}
					{:else}
						{m.notice_indexing_all({ newGames: notice.newGames })}
					{/if}
				</p>
			</div>
		</div>
	{/if}
</div>

<SteamAccessDialog bind:open={accessOpen} />
