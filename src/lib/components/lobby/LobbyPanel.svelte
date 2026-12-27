<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Plug from '@lucide/svelte/icons/plug';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import { formatDayMonth, formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore, type GlobalDialog } from '$lib/stores/session.svelte';
	import { steamAccess } from '$lib/stores/steam-access.svelte';

	let accountsExpanded = $state(false);

	/** What is known of a connected store; `warning` marks a state to fix. */
	type StoreState = { text: string; warning?: boolean };

	function readState(games: number, at: number): StoreState {
		return { text: m.lobby_store_read({ games: formatGameCount(games), date: formatDayMonth(at) }) };
	}

	/** Null while the store's first load is running. */
	let steamState = $derived.by<StoreState | null>(() => {
		if (!sessionStore.steamId) return { text: m.account_not_connected() };
		const saved = steamAccess.access;
		if (saved) return readState(saved.gameCount, saved.syncedAt);
		const own = libraryStore.ownSteamRead;
		if (!own) return libraryStore.steamLoading ? null : { text: m.lobby_connected() };
		return own.hidden
			? { text: m.account_steam_hidden(), warning: true }
			: readState(own.gameCount, own.readAt);
	});
	let epicState = $derived.by<StoreState | null>(() => {
		if (!sessionStore.epicAccountId) return { text: m.account_not_connected() };
		if (sessionStore.epicNeedsResync) return { text: m.lobby_needs_update(), warning: true };
		const games = libraryStore.epicGameCount;
		const at = sessionStore.epicLastSyncedAt;
		if (games !== null && at !== null) return readState(games, at);
		return libraryStore.epicLoading ? null : { text: m.lobby_connected() };
	});
</script>

{#snippet storeRow(icon: string, label: string, control: Snippet, state?: StoreState | null)}
	<div class="flex min-h-11 items-center justify-between gap-3 px-1">
		<span class="flex min-w-0 items-center gap-3">
			<img src={icon} alt="" class="h-5.5 w-5.5 invert" />
			<span class="flex min-w-0 flex-col">
				<span class="text-sm font-medium">{label}</span>
				{#if state === null}
					<LoadingRegion label={m.party_loading_library_aria()} class="py-0.5">
						<span class="skeleton h-3 w-26"></span>
					</LoadingRegion>
				{:else if state}
					<span
						class="truncate text-xs {state.warning ? 'text-amber-200' : 'text-muted-foreground'}"
					>
						{state.text}
					</span>
				{/if}
			</span>
		</span>
		{@render control()}
	</div>
{/snippet}

{#snippet syncButton(name: string, accountId: string | null, dialog: GlobalDialog)}
	<IconButton
		label={accountId ? m.account_update_target({ name }) : m.account_connect_target({ name })}
		icon={accountId ? RefreshCw : Plug}
		onclick={() => (sessionStore.activeDialog = dialog)}
	/>
{/snippet}

<aside
	class="flex min-h-0 flex-1 flex-col gap-4 rounded-3xl bg-surface-raised p-4 shadow-panel xl:gap-8 xl:p-6"
>
	<section aria-labelledby="lobby-accounts" class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-4 px-1 xl:pb-1.5">
			<button
				type="button"
				onclick={() => (accountsExpanded = !accountsExpanded)}
				aria-expanded={accountsExpanded}
				aria-controls="lobby-accounts-list"
				class="flex cursor-pointer items-center gap-2 text-[15px] font-semibold text-foreground/80 hover:text-foreground xl:hidden"
			>
				<span>{m.lobby_your_accounts()}</span>
				<span class="flex items-center gap-1.5 opacity-75">
					{#if sessionStore.steamId}
						<img src={STORES.steam.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
					{#if sessionStore.epicAccountId}
						<img src={STORES.epic.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
					{#if sessionStore.hasGamePass}
						<img src={STORES.xbox.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
				</span>
				{#if (steamState?.warning || epicState?.warning) && !accountsExpanded}
					<span class="h-1.5 w-1.5 rounded-full bg-amber-200" aria-hidden="true"></span>
				{/if}
				<ChevronDown
					class="h-4 w-4 text-foreground/60 transition-transform duration-200 {accountsExpanded
						? 'rotate-180'
						: ''}"
				/>
			</button>
			<h2 id="lobby-accounts" class="hidden text-[15px] font-semibold text-foreground/80 xl:block">
				{m.lobby_your_accounts()}
			</h2>
			<a
				href={sessionStore.user ? '/account' : '/?connect'}
				class="text-[13px] text-foreground/80 hover:text-foreground">{m.lobby_manage()}</a
			>
		</div>

		<div
			id="lobby-accounts-list"
			class={accountsExpanded ? 'flex flex-col gap-1' : 'hidden xl:flex xl:flex-col xl:gap-2'}
		>
			{#snippet steamControl()}
				{@render syncButton(STORES.steam.name, sessionStore.steamId, 'steam-access')}
			{/snippet}
			{@render storeRow(STORES.steam.icon, STORES.steam.name, steamControl, steamState)}

			{#snippet epicControl()}
				{@render syncButton(STORES.epic.name, sessionStore.epicAccountId, 'epic')}
			{/snippet}
			{@render storeRow(STORES.epic.icon, STORES.epic.shortName, epicControl, epicState)}

			{#snippet xboxControl()}
				<Switch
					checked={sessionStore.hasGamePass}
					label={m.lobby_have_gamepass_aria()}
					onchange={() => sessionStore.toggleGamePass()}
				/>
			{/snippet}
			{@render storeRow(STORES.xbox.icon, STORES.xbox.shortName, xboxControl)}
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-2.5 xl:gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">
			{m.lobby_friends()}
		</h2>

		<FriendList />
	</section>
</aside>
