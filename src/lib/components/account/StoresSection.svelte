<script lang="ts">
	import type { Snippet } from 'svelte';
	import { List } from '@lucide/svelte';
	import Switch from '$lib/components/Switch.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
	import { formatShortDate } from '$lib/format';
	import { PLANNED_STORES, STORES } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';
	import AccountSection from './AccountSection.svelte';
	import DisconnectControl from './DisconnectControl.svelte';
	import SecondAccountRows from './SecondAccountRows.svelte';
	import SteamAccessDialog from './SteamAccessDialog.svelte';

	let steamOpen = $state(false);
	let epicOpen = $state(false);
	let importOpen = $state(false);
	let familyOpen = $state(false);
	let accessOpen = $state(false);
	let confirmingEpic = $state(false);

	let accessReadOn = $derived(
		steamAccessStore.access ? formatShortDate(steamAccessStore.access.syncedAt, false) : null
	);
	let familyNames = $derived(
		(familyStore.own?.members ?? [])
			.filter((member) => member.steamId !== sessionStore.steamId)
			.map((member) => member.name)
	);
	let steamSubtitle = $derived(
		!sessionStore.steamId
			? m.account_not_connected()
			: steamAccessStore.profile
				? steamAccessStore.profile.name
				: m.account_connected()
	);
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
			{@render actions()}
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
		{@render action()}
	</div>
{/snippet}

{#snippet steamActions()}
	{#if sessionStore.steamId}
		<DisconnectControl storeName="Steam" onDisconnect={() => sessionStore.disconnectSteam()} />
	{:else}
		<button type="button" onclick={() => (accessOpen = true)} class="pill-btn">
			{m.common_connect()}
		</button>
	{/if}
{/snippet}

{#snippet steamAccessAction()}
	<button
		type="button"
		onclick={() => (accessOpen = true)}
		disabled={steamAccessStore.loading}
		class="pill-btn shrink-0"
	>
		{steamAccessStore.access ? m.common_update() : m.account_give_access()}
	</button>
{/snippet}

{#snippet familyAction()}
	{#if familyStore.own}
		<span class="flex shrink-0 items-center gap-2">
			<button type="button" onclick={() => (familyOpen = true)} class="pill-btn">
				{m.common_edit()}
			</button>
			<Switch
				checked={familyStore.own.enabled}
				disabled={familyStore.saving}
				label={m.lobby_include_family_aria()}
				onchange={() => familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
			/>
		</span>
	{:else}
		<button
			type="button"
			onclick={() => (familyOpen = true)}
			disabled={familyStore.loadingOwn}
			class="pill-btn"
		>
			{m.lobby_set_up()}
		</button>
	{/if}
{/snippet}

{#snippet steamExtra()}
	{#if sessionStore.steamId}
		{@render subRow(
			m.account_steam_access(),
			steamAccessStore.access && accessReadOn
				? m.account_steam_access_saved({
						count: steamAccessStore.access.gameCount,
						date: accessReadOn
					})
				: m.account_not_given(),
			steamAccessAction
		)}
		{@render subRow(
			m.family_title(),
			familyStore.own
				? m.account_family_with({ names: familyNames.join(', ') })
				: m.account_not_set_up(),
			familyAction
		)}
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
		{#if sessionStore.epicLastSyncedLabel}
			<span class="text-[13px] text-muted-foreground">
				{m.account_updated_at({ time: sessionStore.epicLastSyncedLabel })}
			</span>
		{/if}
	{/if}
{/snippet}

{#snippet epicActions()}
	{#if !confirmingEpic}
		<button type="button" onclick={() => (epicOpen = true)} class="pill-btn">
			{sessionStore.epicAccountId ? m.common_update() : m.common_connect()}
		</button>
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
	<button type="button" onclick={() => (importOpen = true)} class="pill-btn">
		{sessionStore.importedGames.length > 0 ? m.common_edit() : m.landing_import()}
	</button>
{/snippet}

<AccountSection
	title={m.account_stores_title()}
	description={m.account_stores_desc()}
	bodyClass="flex flex-col gap-7"
>
	{@render storeRow(STORES.steam.icon, STORES.steam.name, steamSubtitle, steamActions, steamExtra)}
	{@render storeRow(STORES.epic.icon, STORES.epic.name, epicSub, epicActions, epicExtra)}
	{@render storeRow(STORES.xbox.icon, STORES.xbox.name, m.account_gamepass_desc(), xboxActions)}
	{@render storeRow(null, m.source_import(), importSubtitle, importActions)}

	{#each PLANNED_STORES as store (store)}
		<span class="pl-10.5 text-sm text-muted-foreground">{m.account_store_planned({ store })}</span>
	{/each}
</AccountSection>

<SteamConnectDialog bind:open={steamOpen} />
<SteamFamilyDialog bind:open={familyOpen} />
<SteamAccessDialog bind:open={accessOpen} onSignIn={() => (steamOpen = true)} />
<EpicConnectDialog bind:open={epicOpen} />
<ImportGamesDialog bind:open={importOpen} />
