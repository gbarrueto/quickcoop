<script lang="ts">
	import type { Snippet } from 'svelte';
	import Import from '~icons/ph/download-simple-bold';
	import List from '~icons/ph/list-bullets-bold';
	import Plug from '~icons/ph/plug-fill';
	import RefreshCw from '~icons/ph/arrows-clockwise-bold';
	import Settings2 from '~icons/ph/sliders-horizontal-bold';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import SteamFamilyControl from '$lib/components/family/SteamFamilyControl.svelte';
	import { formatGamesUpdated } from '$lib/format';
	import { PLANNED_STORES, STORES } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccess, steamAccessLevelLabel } from '$lib/stores/steam-access.svelte';
	import AccountSection from './AccountSection.svelte';
	import DisconnectControl from './DisconnectControl.svelte';
	import SecondAccountRows from './SecondAccountRows.svelte';

	let confirmingSteam = $state(false);
	let confirmingEpic = $state(false);

	let steamLevel = $derived(steamAccessLevelLabel(steamAccess.level));
	let familyNames = $derived(
		(familyStore.own?.members ?? [])
			.filter((member) => member.steamId !== sessionStore.steamId)
			.map((member) => member.name)
	);
	let familySubtitle = $derived.by(() => {
		const members = m.account_family_with({ names: familyNames.join(', ') });
		const hidden = familyStore.own?.enabled ? familyStore.privateMembers.length : 0;
		if (hidden === 0) return members;
		const libraries =
			hidden === 1
				? m.lobby_private_library_one()
				: m.lobby_private_library_many({ count: hidden });
		return `${members} · ${libraries}`;
	});
	let importSubtitle = $derived(
		sessionStore.importedGames.length === 1
			? m.account_imported_count_one()
			: sessionStore.importedGames.length > 1
				? m.account_imported_count_many({ count: sessionStore.importedGames.length })
				: m.account_imported_none()
	);
</script>

{#snippet storeRow(
	icon: string | null,
	name: string,
	subtitle: string | Snippet,
	actions: Snippet,
	extra?: Snippet
)}
	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center gap-3.5">
			{#if icon}
				<img src={icon} alt="" class="h-7 w-7 invert" />
			{:else}
				<span class="flex h-7 w-7 items-center justify-center text-muted-foreground">
					<List class="h-5 w-5" />
				</span>
			{/if}
			<span class="flex flex-1 flex-col gap-0.5">
				<span class="text-[15px] font-semibold">{name}</span>
				{#if typeof subtitle === 'string'}
					<span class="text-[13px] text-muted-foreground">{subtitle}</span>
				{:else}
					{@render subtitle()}
				{/if}
			</span>
			<span class="flex shrink-0 items-center gap-1">{@render actions()}</span>
		</div>
		{@render extra?.()}
	</div>
{/snippet}

{#snippet subRow(title: string, subtitle: string, action: Snippet)}
	<div class="flex items-center justify-between gap-4 pl-10.5">
		<span class="flex min-w-0 flex-col gap-0.5">
			<span class="text-sm">{title}</span>
			<span class="truncate text-[13px] text-muted-foreground">{subtitle}</span>
		</span>
		<span class="flex shrink-0 items-center gap-1">{@render action()}</span>
	</div>
{/snippet}

{#snippet loadingLine()}
	<LoadingRegion label={m.party_loading_library_aria()} class="py-0.5">
		<span class="skeleton h-3.5 w-48"></span>
	</LoadingRegion>
{/snippet}

{#snippet steamSub()}
	{#if !sessionStore.steamId}
		<span class="text-[13px] text-muted-foreground">{m.account_not_connected()}</span>
	{:else}
		{@const own = libraryStore.ownSteamRead}
		{#if steamAccess.loading}
			{@render loadingLine()}
		{:else}
		<span class="text-[13px] text-muted-foreground">
			{steamAccess.profile
				? m.account_name_level({ name: steamAccess.profile.name, level: steamLevel })
				: steamLevel}
		</span>
		{#if steamAccess.access}
			<span class="text-[13px] text-muted-foreground">
				{formatGamesUpdated(steamAccess.access.gameCount, steamAccess.access.syncedAt)}
			</span>
		{:else if own?.hidden}
			<span class="text-[13px] text-amber-200">{m.account_steam_hidden()}</span>
		{:else if own}
			<span class="text-[13px] text-muted-foreground">
				{formatGamesUpdated(own.gameCount, own.readAt)}
			</span>
		{:else if libraryStore.steamLoading}
			{@render loadingLine()}
		{/if}
		{/if}
	{/if}
{/snippet}

{#snippet steamActions()}
	{#if !confirmingSteam}
		<IconButton
			label={sessionStore.steamId
				? m.account_update_target({ name: STORES.steam.name })
				: m.account_connect_target({ name: STORES.steam.name })}
			icon={sessionStore.steamId ? RefreshCw : Plug}
			attention={steamAccess.level === 'public' ? m.account_access_incomplete() : undefined}
			onclick={() => (sessionStore.activeDialog = 'steam-access')}
		/>
	{/if}
	{#if sessionStore.steamId}
		<DisconnectControl
			storeName="Steam"
			bind:confirming={confirmingSteam}
			onDisconnect={() => sessionStore.disconnectSteam()}
		/>
	{/if}
{/snippet}

{#snippet familyAction()}
	<SteamFamilyControl />
{/snippet}

{#snippet steamExtra()}
	{#if sessionStore.steamId}
		{@render subRow(
			m.family_title(),
			familyStore.own
				? familySubtitle
				: m.account_not_set_up(),
			familyAction
		)}
		{#if familyStore.error}
			<p role="alert" class="pl-10.5 text-[13px] text-red-300">{familyStore.error}</p>
		{/if}
		<SecondAccountRows store="steam" />
	{/if}
{/snippet}

{#snippet epicSub()}
	{#if !sessionStore.epicAccountId}
		<span class="text-[13px] text-muted-foreground">{m.account_not_connected()}</span>
	{:else if sessionStore.epicNeedsResync}
		<span class="text-[13px] text-amber-200">{m.lobby_needs_update()}</span>
	{:else}
		{#if sessionStore.epicDisplayName}
			<span class="text-[13px] text-muted-foreground">{sessionStore.epicDisplayName}</span>
		{/if}
		{#if sessionStore.epicLastSyncedAt !== null && libraryStore.epicGameCount !== null}
			<span class="text-[13px] text-muted-foreground">
				{formatGamesUpdated(libraryStore.epicGameCount, sessionStore.epicLastSyncedAt)}
			</span>
		{:else if libraryStore.epicLoading}
			{@render loadingLine()}
		{/if}
	{/if}
{/snippet}

{#snippet epicActions()}
	{#if !confirmingEpic}
		<IconButton
			label={sessionStore.epicAccountId
				? m.account_update_target({ name: STORES.epic.name })
				: m.account_connect_target({ name: STORES.epic.name })}
			icon={sessionStore.epicAccountId ? RefreshCw : Plug}
			onclick={() => (sessionStore.activeDialog = 'epic')}
		/>
	{/if}
	{#if sessionStore.epicAccountId}
		<DisconnectControl
			storeName="Epic"
			bind:confirming={confirmingEpic}
			onDisconnect={() => sessionStore.disconnectEpic()}
		/>
	{/if}
{/snippet}

{#snippet epicExtra()}
	{#if sessionStore.epicAccountId}
		<SecondAccountRows store="epic" />
	{/if}
{/snippet}

{#snippet xboxActions()}
	<Switch
		checked={sessionStore.hasGamePass}
		label={m.lobby_have_gamepass_aria()}
		onchange={() => sessionStore.toggleGamePass()}
	/>
{/snippet}

{#snippet importActions()}
	<IconButton
		label={sessionStore.importedGames.length > 0 ? m.import_edit() : m.import_open()}
		icon={sessionStore.importedGames.length > 0 ? Settings2 : Import}
		onclick={() => (sessionStore.activeDialog = 'import')}
	/>
{/snippet}

<AccountSection
	title={m.account_stores_title()}
	bodyClass="flex flex-col gap-7"
>
	{@render storeRow(STORES.steam.icon, STORES.steam.name, steamSub, steamActions, steamExtra)}
	{@render storeRow(STORES.epic.icon, STORES.epic.name, epicSub, epicActions, epicExtra)}
	{@render storeRow(STORES.xbox.icon, STORES.xbox.name, m.account_gamepass_desc(), xboxActions)}
	{@render storeRow(null, m.source_import(), importSubtitle, importActions)}

	{#each PLANNED_STORES as store (store)}
		<span class="pl-10.5 text-sm text-muted-foreground">{m.account_store_planned({ store })}</span>
	{/each}
</AccountSection>
