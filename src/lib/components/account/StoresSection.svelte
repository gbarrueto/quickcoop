<script lang="ts">
	import { List } from '@lucide/svelte';
	import Switch from '$lib/components/Switch.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
	import { PLANNED_STORES, STORES } from '$lib/platforms';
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
			? new Date(steamAccessStore.access.syncedAt).toLocaleDateString(undefined, {
					day: 'numeric',
					month: 'short'
				})
			: null
	);

	/** The other members of the Steam family, by name. */
	let familyNames = $derived(
		(familyStore.own?.members ?? [])
			.filter((m) => m.steamId !== sessionStore.steamId)
			.map((m) => m.name)
	);
	/** While Epic's disconnect waits for confirmation, its Update button is hidden. */
	let confirmingEpic = $state(false);
</script>

<AccountSection title="Stores" description="Where your games come from." bodyClass="flex flex-col gap-7">
	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center gap-3.5">
			<img src={STORES.steam.icon} alt="" class="h-7 w-7 invert" />
			<span class="flex flex-1 flex-col gap-0.5">
				<span class="text-[15px] font-semibold">{STORES.steam.name}</span>
				<span class="text-[13px] text-muted-foreground">
					{#if !sessionStore.steamId}
						Not connected
					{:else if steamAccessStore.profile}
						{steamAccessStore.profile.name}
					{:else}
						Connected
					{/if}
				</span>
			</span>
			{#if sessionStore.steamId}
				<DisconnectControl storeName="Steam" onDisconnect={() => sessionStore.disconnectSteam()} />
			{:else}
				<button type="button" onclick={() => (accessOpen = true)} class="pill-btn">
					Connect
				</button>
			{/if}
		</div>
		{#if sessionStore.steamId}
			<div class="flex items-center justify-between gap-4 pl-10.5">
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm">Steam access</span>
					<span class="truncate text-[13px] text-muted-foreground">
						{#if steamAccessStore.access}
							{steamAccessStore.access.gameCount} games saved, read {accessReadOn}
						{:else}
							Not given
						{/if}
					</span>
				</span>
				<button
					type="button"
					onclick={() => (accessOpen = true)}
					disabled={steamAccessStore.loading}
					class="pill-btn shrink-0"
				>
					{steamAccessStore.access ? 'Update' : 'Give access'}
				</button>
			</div>
			<div class="flex items-center justify-between gap-4 pl-10.5">
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm">Steam family</span>
					<span class="truncate text-[13px] text-muted-foreground">
						{#if familyStore.own}
							With {familyNames.join(', ')}
						{:else}
							Not set up
						{/if}
					</span>
				</span>
				{#if familyStore.own}
					<span class="flex shrink-0 items-center gap-2">
						<button type="button" onclick={() => (familyOpen = true)} class="pill-btn">Edit</button>
						<Switch
							checked={familyStore.own.enabled}
							disabled={familyStore.saving}
							label="Include the Steam family library"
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
						Set up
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
				<span class="text-[13px] text-muted-foreground">Not connected</span>
			{:else if sessionStore.epicNeedsResync}
				<span class="text-[13px] text-amber-200">Needs update</span>
			{:else}
				{#if sessionStore.epicDisplayName}
					<span class="text-[13px] text-muted-foreground">{sessionStore.epicDisplayName}</span>
				{/if}
				{#if sessionStore.epicLastSyncedLabel}
					<span class="text-[13px] text-muted-foreground">Updated {sessionStore.epicLastSyncedLabel}</span>
				{/if}
			{/if}
		</span>
		{#if !confirmingEpic}
			<button type="button" onclick={() => (epicOpen = true)} class="pill-btn">
				{sessionStore.epicAccountId ? 'Update' : 'Connect'}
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
			<span class="text-[13px] text-muted-foreground">Counts the PC catalog as games you own</span>
		</span>
		<Switch
			checked={sessionStore.hasGamePass}
			label="I have Game Pass"
			onchange={() => sessionStore.toggleGamePass()}
		/>
	</div>

	<div class="flex items-center gap-3.5">
		<span class="flex h-7 w-7 items-center justify-center text-muted-foreground">
			<List class="h-5 w-5" />
		</span>
		<span class="flex flex-1 flex-col gap-0.5">
			<span class="text-[15px] font-semibold">Imported list</span>
			<span class="text-[13px] text-muted-foreground">
				{sessionStore.importedGames.length > 0
					? `${sessionStore.importedGames.length} games`
					: 'No games imported'}
			</span>
		</span>
		<button type="button" onclick={() => (importOpen = true)} class="pill-btn">
			{sessionStore.importedGames.length > 0 ? 'Edit' : 'Import'}
		</button>
	</div>

	{#each PLANNED_STORES as store (store)}
		<span class="pl-10.5 text-sm text-muted-foreground">{store} (planned)</span>
	{/each}
</AccountSection>

<SteamConnectDialog bind:open={steamOpen} />
<SteamFamilyDialog bind:open={familyOpen} />
<SteamAccessDialog bind:open={accessOpen} onSignIn={() => (steamOpen = true)} />
<EpicConnectDialog bind:open={epicOpen} />
<ImportGamesDialog bind:open={importOpen} />
