<script lang="ts">
	import { List } from '@lucide/svelte';
	import Switch from '$lib/components/Switch.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
	import { PLANNED_STORES, STORES } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime.js';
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

	let accessReadOn = $derived(
		steamAccessStore.access
			? new Date(steamAccessStore.access.syncedAt).toLocaleDateString(getLocale(), {
					day: 'numeric',
					month: 'short'
				})
			: null
	);

	/** The other members of the Steam family, by name. */
	let familyNames = $derived(
		(familyStore.own?.members ?? [])
			.filter((member) => member.steamId !== sessionStore.steamId)
			.map((member) => member.name)
	);
	/** While Epic's disconnect waits for confirmation, its Update button is hidden. */
	let confirmingEpic = $state(false);
</script>

<AccountSection
	title={m.account_stores_title()}
	description={m.account_stores_desc()}
	bodyClass="flex flex-col gap-7"
>
	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center gap-3.5">
			<img src={STORES.steam.icon} alt="" class="h-7 w-7 invert" />
			<span class="flex flex-1 flex-col gap-0.5">
				<span class="text-[15px] font-semibold">{STORES.steam.name}</span>
				<span class="text-[13px] text-muted-foreground">
					{#if !sessionStore.steamId}
						{m.account_not_connected()}
					{:else if steamAccessStore.profile}
						{steamAccessStore.profile.name}
					{:else}
						{m.account_connected()}
					{/if}
				</span>
			</span>
			{#if sessionStore.steamId}
				<DisconnectControl storeName="Steam" onDisconnect={() => sessionStore.disconnectSteam()} />
			{:else}
				<button type="button" onclick={() => (accessOpen = true)} class="pill-btn">
					{m.common_connect()}
				</button>
			{/if}
		</div>
		{#if sessionStore.steamId}
			<div class="flex items-center justify-between gap-4 pl-10.5">
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm">{m.account_steam_access()}</span>
					<span class="truncate text-[13px] text-muted-foreground">
						{#if steamAccessStore.access && accessReadOn}
							{m.account_steam_access_saved({
								count: steamAccessStore.access.gameCount,
								date: accessReadOn
							})}
						{:else}
							{m.account_not_given()}
						{/if}
					</span>
				</span>
				<button
					type="button"
					onclick={() => (accessOpen = true)}
					disabled={steamAccessStore.loading}
					class="pill-btn shrink-0"
				>
					{steamAccessStore.access ? m.common_update() : m.account_give_access()}
				</button>
			</div>
			<div class="flex items-center justify-between gap-4 pl-10.5">
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm">{m.family_title()}</span>
					<span class="truncate text-[13px] text-muted-foreground">
						{#if familyStore.own}
							{m.account_family_with({ names: familyNames.join(', ') })}
						{:else}
							{m.account_not_set_up()}
						{/if}
					</span>
				</span>
				{#if familyStore.own}
					<span class="flex shrink-0 items-center gap-2">
						<button type="button" onclick={() => (familyOpen = true)} class="pill-btn">
							{m.common_edit()}
						</button>
						<Switch
							checked={familyStore.own.enabled}
							disabled={familyStore.saving}
							label={m.lobby_include_family_aria()}
							onchange={() =>
								familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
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
			</div>
			<SecondAccountRows store="steam" />
		{/if}
	</div>

	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center gap-3.5">
			<img src={STORES.epic.icon} alt="" class="h-7 w-7 invert" />
			<span class="flex flex-1 flex-col gap-0.5">
				<span class="text-[15px] font-semibold">{STORES.epic.name}</span>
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
			</span>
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
		</div>
		{#if sessionStore.epicAccountId}
			<SecondAccountRows store="epic" />
		{/if}
	</div>

	<div class="flex items-center gap-3.5">
		<img src={STORES.xbox.icon} alt="" class="h-7 w-7 invert" />
		<span class="flex flex-1 flex-col gap-0.5">
			<span class="text-[15px] font-semibold">{STORES.xbox.name}</span>
			<span class="text-[13px] text-muted-foreground">{m.account_gamepass_desc()}</span>
		</span>
		<Switch
			checked={sessionStore.hasGamePass}
			label={m.lobby_have_gamepass_aria()}
			onchange={() => sessionStore.toggleGamePass()}
		/>
	</div>

	<div class="flex items-center gap-3.5">
		<span class="flex h-7 w-7 items-center justify-center text-muted-foreground">
			<List class="h-5 w-5" />
		</span>
		<span class="flex flex-1 flex-col gap-0.5">
			<span class="text-[15px] font-semibold">{m.source_import()}</span>
			<span class="text-[13px] text-muted-foreground">
				{#if sessionStore.importedGames.length === 1}
					{m.account_imported_count_one()}
				{:else if sessionStore.importedGames.length > 1}
					{m.account_imported_count_many({ count: sessionStore.importedGames.length })}
				{:else}
					{m.account_imported_none()}
				{/if}
			</span>
		</span>
		<button type="button" onclick={() => (importOpen = true)} class="pill-btn">
			{sessionStore.importedGames.length > 0 ? m.common_edit() : m.landing_import()}
		</button>
	</div>

	{#each PLANNED_STORES as store (store)}
		<span class="pl-10.5 text-sm text-muted-foreground">{m.account_store_planned({ store })}</span>
	{/each}
</AccountSection>

<SteamConnectDialog bind:open={steamOpen} />
<SteamFamilyDialog bind:open={familyOpen} />
<SteamAccessDialog bind:open={accessOpen} onSignIn={() => (steamOpen = true)} />
<EpicConnectDialog bind:open={epicOpen} />
<ImportGamesDialog bind:open={importOpen} />
