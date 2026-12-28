<script lang="ts">
	import AlertTriangle from '~icons/ph/warning-fill';
	import EyeOff from '~icons/ph/eye-slash-fill';
	import Info from '~icons/ph/info-fill';
	import Loader2 from '~icons/ph/circle-notch-bold';
	import RefreshCw from '~icons/ph/arrows-clockwise-bold';
	import X from '~icons/ph/x-bold';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { steamGuidePath } from '$lib/components/help/steam-guide-topics';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	const TONES = {
		error: {
			box: 'items-center gap-2 border-destructive/40 bg-[color-mix(in_oklch,var(--color-destructive)_22%,var(--color-background))] py-2 text-red-200',
			icon: '',
			Icon: AlertTriangle
		},
		warn: {
			box: 'items-start gap-2.5 border-amber-400/40 bg-[color-mix(in_oklch,var(--color-amber-500)_14%,var(--color-background))] py-2.5 text-amber-200',
			icon: 'mt-0.5 text-amber-300',
			Icon: AlertTriangle
		},
		info: {
			box: 'items-start gap-2.5 border-sky-400/35 bg-[color-mix(in_oklch,var(--color-sky-500)_16%,var(--color-background))] py-2 text-sky-100',
			icon: 'mt-0.5 text-sky-300',
			Icon: Info
		},
		loading: {
			box: 'items-start gap-2.5 border-primary/60 bg-surface-raised py-2.5 text-foreground',
			icon: 'mt-0.5 animate-spin text-secondary',
			Icon: Loader2
		}
	} as const;

	let privateFriends = $derived(
		friendsStore.selectedFriendNotices.some((notice) => notice.kind === 'private')
	);

	type ActiveNotice = {
		kind: 'visibility' | 'load' | 'private' | 'friends' | 'indexing';
		tone: keyof typeof TONES;
		role: 'alert' | 'status' | undefined;
	};

	let activeNotice = $derived.by<ActiveNotice | null>(() => {
		if (gameVisibilityStore.error || sessionStore.specsError) {
			return { kind: 'visibility', tone: 'error', role: 'alert' };
		}
		if (libraryStore.loadError) {
			return { kind: 'load', tone: 'error', role: undefined };
		}
		if (libraryStore.ownSteamPrivate) {
			return { kind: 'private', tone: 'warn', role: undefined };
		}
		if (friendsStore.selectedFriendNotices.length > 0) {
			return { kind: 'friends', tone: 'info', role: undefined };
		}
		if (libraryStore.indexingNotice) {
			return { kind: 'indexing', tone: 'loading', role: 'status' };
		}
		return null;
	});

	/** It goes away without the player doing anything about their accounts. */
	let passing = $derived(
		activeNotice !== null && ['visibility', 'load', 'indexing'].includes(activeNotice.kind)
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
	{#if sessionStore.user || sessionStore.steamId}
		<button
			type="button"
			onclick={() => (sessionStore.activeDialog = 'steam-access')}
			class="pill-btn is-sm mt-2"
		>
			{m.notice_read_with_access()}
		</button>
	{/if}
{/snippet}

{#snippet noticeBox(activeNotice: ActiveNotice)}
	{@const tone = TONES[activeNotice.tone]}
		<div
			role={activeNotice.role}
			aria-live={activeNotice.role === 'status' ? 'polite' : undefined}
			class="flex rounded-xl border px-3.5 text-xs {tone.box} {activeNotice.kind === 'load'
				? 'justify-between'
				: ''}"
		>
			<tone.Icon class="h-4 w-4 shrink-0 {tone.icon}" />
			{#if activeNotice.kind === 'visibility'}
				<span>{gameVisibilityStore.error ?? sessionStore.specsError}</span>
			{:else if activeNotice.kind === 'load'}
				<span class="flex-1">{libraryStore.loadError}</span>
				<button
					type="button"
					onclick={() => libraryStore.reloadAll()}
					class="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-300/30 bg-red-500/20 px-2 py-1 text-[11px] font-medium hover:bg-red-500/30"
				>
					<RefreshCw class="h-3 w-3" />
					{m.common_retry()}
				</button>
			{:else if activeNotice.kind === 'private'}
				<div>
					<p class="font-medium text-amber-100">{m.notice_steam_private_title()}</p>
					<p class="mt-0.5 text-amber-200/85">
						{m.notice_steam_private_desc()}
						<HelpLink topic="privacy" />
					</p>
					{@render readWithAccess()}
				</div>
			{:else if activeNotice.kind === 'friends'}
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
			{:else if libraryStore.indexingNotice}
				{@const notice = libraryStore.indexingNotice}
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
			{/if}
		</div>
{/snippet}

<!-- What comes and goes by itself floats over the page, so the games do not move. -->
<div
	class="pointer-events-none fixed inset-x-4 bottom-5 z-[24] mx-auto flex max-w-xl flex-col gap-2 *:pointer-events-auto *:shadow-panel"
>
	{#if gameVisibilityStore.lastHidden}
		{@const hidden = gameVisibilityStore.lastHidden}
		{#key hidden.matchKey}
			<TimedNotice
				onexpire={() => (gameVisibilityStore.lastHidden = null)}
				class="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-3.5 py-2 text-xs text-foreground"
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
	{:else if activeNotice && passing}
		{@render noticeBox(activeNotice)}
	{/if}
</div>

{#if activeNotice && !passing}
	<div class="pb-4">{@render noticeBox(activeNotice)}</div>
{/if}
