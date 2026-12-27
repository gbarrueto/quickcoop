<script lang="ts">
	import { untrack } from 'svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CircleCheckBig from '@lucide/svelte/icons/circle-check-big';
	import Globe from '@lucide/svelte/icons/globe';
	import House from '@lucide/svelte/icons/house';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Unplug from '@lucide/svelte/icons/unplug';
	import Users from '@lucide/svelte/icons/users';
	import { runAuthPopup } from '$lib/auth-popup';
	import { isHandheld } from '$lib/device';
	import Avatar from '$lib/components/Avatar.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { getInitials } from '$lib/domain/friends';
	import { loadLocalState, saveLocalState } from '$lib/domain/local-state';
	import { formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { queryClient, queryKeys } from '$lib/query-client.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { readSteamAccess, removeSteamAccess, steamAccess, steamAccessLevelLabel, type SteamAccessReadResult } from '$lib/stores/steam-access.svelte';
	import { type SteamAccountToConfirm, type SteamReadInput } from '$lib/steam-session';
	import SteamAccessTrack from './SteamAccessTrack.svelte';
	import SteamAccountConfirm from './SteamAccountConfirm.svelte';
	import SteamConnectChoice from './SteamConnectChoice.svelte';
	import SteamPublicLibrary from './SteamPublicLibrary.svelte';
	import SteamSessionForms from './SteamSessionForms.svelte';
	import SteamSyncStatus from './SteamSyncStatus.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	/** `home` is the sync view once Steam is linked, and the choice of access before. */
	type Step = 'home' | 'full';

	let linkedBefore = $state(false);
	let done = $state(false);
	/** The action in progress: a read by its source, or forgetting the saved read. */
	let reading = $state<'connector' | 'session' | 'forget' | null>(null);
	let actionError = $state<string | null>(null);
	let dismissedLoadErrorAt = $state(0);
	let lastRead = $state<Extract<SteamAccessReadResult, { ok: true }> | null>(null);
	let step = $state<Step>('home');
	let choice = $state<'public' | 'session'>('public');
	let disconnecting = $state(false);
	let toConfirm = $state<SteamAccountToConfirm | null>(null);
	let switchingAccount = $state(false);
	let showSteps = $state(true);

	$effect(() => {
		if (!open) return;
		// Only opening the dialog resets it: linking Steam during a read must not.
		untrack(() => resetDialog());
	});

	function resetDialog() {
		linkedBefore = sessionStore.steamId !== null;
		done = false;
		toConfirm = null;
		switchingAccount = false;
		step = 'home';
		choice = 'public';
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		showSteps = loadLocalState().showSteamSteps;
	}

	let linked = $derived(sessionStore.steamId !== null);
	let access = $derived(steamAccess.access);
	let level = $derived(steamAccess.level);
	let ownRead = $derived(libraryStore.ownSteamRead);
	let counts = $derived.by(() => {
		if (!access) return '';
		const games = formatGameCount(access.gameCount);
		if (access.friendCount === null) return games;
		const friends =
			access.friendCount === 1
				? m.library_friend_one()
				: m.library_friend_many({ count: access.friendCount });
		return m.access_counts_with_friends({ games, friends });
	});
	/** What the last read saw: the saved read, or with public access the last library load. */
	let status = $derived.by(() => {
		if (access) {
			return { games: access.gameCount, friends: access.friendCount, at: access.syncedAt };
		}
		if (ownRead && !ownRead.hidden) {
			return { games: ownRead.gameCount, friends: null, at: ownRead.readAt };
		}
		return null;
	});
	let familyNote = $derived(
		lastRead?.familyRead === 'found'
			? m.access_family_updated()
			: lastRead?.familyRead === 'none'
				? m.access_family_none()
				: null
	);
	let friendsRead = $derived(lastRead?.friendsRead ?? null);
	let inBrowser = $derived(sessionStore.user === null);
	let error = $derived(
		actionError ??
			(steamAccess.loadError && steamAccess.loadError.updatedAt > dismissedLoadErrorAt
				? steamAccess.loadError.message
				: null)
	);
	let choosing = $derived(step === 'home' && !linked);

	function goTo(next: Step) {
		step = next;
		actionError = null;
	}

	function toggleSteps() {
		showSteps = !showSteps;
		saveLocalState({ showSteamSteps: showSteps });
	}

	async function runRead(input: SteamReadInput, confirmed = false) {
		reading = input === 'connector' ? 'connector' : 'session';
		actionError = null;
		switchingAccount = false;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		const res = await readSteamAccess(input, confirmed);
		reading = null;
		if (!res.ok) {
			if ('confirm' in res) toConfirm = res.confirm;
			else actionError = res.error;
			return;
		}
		toConfirm = null;
		lastRead = res;
		done = true;
	}

	async function confirmAccount() {
		if (toConfirm) await runRead(toConfirm.credential, true);
	}

	function useOtherAccount() {
		toConfirm = null;
		actionError = null;
		switchingAccount = true;
	}

	async function removeAccess() {
		reading = 'forget';
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		const res = await removeSteamAccess();
		reading = null;
		if (!res.ok) {
			actionError = res.error;
			return;
		}
		lastRead = null;
	}

	async function disconnect() {
		disconnecting = true;
		actionError = null;
		try {
			await sessionStore.disconnectSteam();
			lastRead = null;
			choice = 'public';
		} catch {
			actionError = m.steam_disconnect_error();
		}
		disconnecting = false;
	}

	const openSignIn = () =>
		runAuthPopup<string>('/api/steam/login', 'steam-openid-popup', (msg) => {
			if (msg.type === 'steam-auth-success' && typeof msg.steamId === 'string' && msg.steamId) {
				return { ok: true, value: msg.steamId };
			}
			if (msg.type === 'steam-auth-error') return { ok: false, fallback: m.steam_auth_error() };
			return null;
		});

	async function linkSignedAccount(steamId: string | null) {
		if (steamId) sessionStore.setSteamId(steamId);
		return null;
	}

	async function checkPublicLibrary() {
		if (!sessionStore.steamId) return;
		await queryClient.invalidateQueries({ queryKey: queryKeys.steamLibrary(sessionStore.steamId) });
	}
</script>

{#snippet stepHeader(title: string)}
	<div class="flex items-center gap-2 pr-8">
		{#if step !== 'home'}
			<IconButton label={m.access_back()} icon={ArrowLeft} onclick={() => goTo('home')} />
		{/if}
		<h2 class="text-lg font-semibold">{title}</h2>
	</div>
{/snippet}

{#snippet sessionForms()}
	<SteamSessionForms
		syncing={linked}
		{showSteps}
		reading={reading === 'forget' ? null : reading}
		onread={runRead}
	/>
{/snippet}

{#snippet syncHome()}
	<div class="flex items-center gap-3 pr-8">
		{#if steamAccess.profile && sessionStore.steamId}
			<Avatar
				seed={sessionStore.steamId}
				initials={getInitials(steamAccess.profile.name)}
				url={steamAccess.profile.avatar}
				class="h-12 w-12 text-base ring-2 ring-secondary/60"
			/>
		{:else}
			<img src={STORES.steam.icon} alt="" class="h-12 w-12 rounded-full bg-foreground ring-2 ring-secondary/60" />
		{/if}
		<div class="flex min-w-0 flex-col gap-0.5">
			<h2 class="text-lg font-semibold">{m.access_sync_title()}</h2>
			<p class="text-sm text-muted-foreground">
				{steamAccess.profile
					? m.account_name_level({ name: steamAccess.profile.name, level: steamAccessLevelLabel(level) })
					: steamAccessLevelLabel(level)}
			</p>
		</div>
	</div>

	<SteamSyncStatus {status} hidden={ownRead?.hidden ?? false} />
	<SteamAccessTrack
		publicAdds={[m.access_feature_public()]}
		fullAdds={[
			m.access_feature_library(),
			m.access_feature_friends_only(),
			...(inBrowser ? [] : [m.access_feature_family()])
		]}
		full={level === 'session'}
		onfull={() => goTo('full')}
	/>

	<div class="flex flex-col gap-4 border-t border-border/60 pt-5">
		{#if level === 'session'}
			{@render sessionForms()}
		{:else}
			<SteamPublicLibrary
				{showSteps}
				facts={[
					{ kind: 'yes', text: m.access_fact_nothing_to_paste() },
					{ kind: 'no', text: m.access_fact_no_family_friends() }
				]}
				privacyStep={m.access_public_library_step2()}
				read={ownRead}
				oncheck={checkPublicLibrary}
			/>
		{/if}
	</div>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if toConfirm}
		<SteamAccountConfirm
			account={toConfirm}
			busy={reading !== null}
			{error}
			onconfirm={() => void confirmAccount()}
			onother={useOtherAccount}
		/>
	{:else if done && access}
		<div role="status" class="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
			<CircleCheckBig class="h-10 w-10 text-primary" />
			<div class="flex flex-col gap-2">
				<h2 class="text-lg font-semibold">
					{linkedBefore ? m.access_done_read_title() : m.landing_steam_connected()}
				</h2>
				<p class="text-sm text-muted-foreground">
					{#if !inBrowser && !linkedBefore && steamAccess.profile}
						{m.access_done_linked_profile({ name: steamAccess.profile.name })}
					{/if}
					{m.access_done_saved({ counts })}
					{#if !inBrowser}{familyNote ?? ''}{/if}
				</p>
				{#if friendsRead}
					<p class="text-sm text-muted-foreground">
						{friendsRead === 1
							? m.access_done_friends_saved_one()
							: m.access_done_friends_saved_many({ count: friendsRead })}
					</p>
				{/if}
			</div>
			<button type="button" onclick={() => (open = false)} class="pill-btn">
				{m.access_done_btn()}
			</button>
		</div>
	{:else if choosing}
		<SteamConnectChoice
			bind:choice
			title={m.steam_connect_title()}
			reads={[
				{
					level: 'public',
					icon: Globe,
					label: m.access_emblem_public(),
					detail: m.access_detail_public()
				},
				{
					level: 'session',
					icon: LibraryBig,
					label: m.access_feature_library(),
					detail: m.access_detail_library()
				},
				{
					level: 'session',
					icon: Users,
					label: m.access_feature_friends_only(),
					detail: m.access_detail_friends_only()
				},
				// QuickCoop keeps a Steam family only with an account.
				...(inBrowser
					? []
					: [
							{
								level: 'session' as const,
								icon: House,
								label: m.access_feature_family(),
								detail: m.access_detail_family()
							}
						])
			]}
			{openSignIn}
			onsigned={linkSignedAccount}
			onfull={() => goTo('full')}
		>
			{#snippet intro()}{m.access_intro()}{/snippet}
		</SteamConnectChoice>
	{:else}
		<div class="honeycomb flex flex-col gap-6 p-5 sm:p-6">
			{#if step === 'full'}
				{@render stepHeader(m.account_level_session())}
				{@render sessionForms()}
			{:else}
				{@render syncHome()}
			{/if}

			{#if error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
			{:else if switchingAccount}
				<p role="status" class="px-1 text-sm text-muted-foreground">{m.access_confirm_switch_hint()}</p>
			{:else if inBrowser && linked && step === 'home'}
				<p class="px-1 text-sm text-muted-foreground">
					<strong class="hl">{m.steam_guest_save_hl()}</strong>
					{m.steam_guest_save_rest()}
				</p>
			{/if}

			<!-- On a phone this step has no instructions to show and nothing to act on. -->
			<div
				class="flex items-center gap-1 border-t border-border/60 pt-4"
				class:hidden={isHandheld && step === 'full'}
			>
				{#if isHandheld && level === 'session'}
					<span class="flex-1"></span>
				{:else}
					<label class="flex flex-1 cursor-pointer items-center gap-2.5 text-sm text-muted-foreground">
						<Switch checked={showSteps} label={m.access_show_steps()} onchange={toggleSteps} />
						<span aria-hidden="true">{m.access_show_steps()}</span>
					</label>
				{/if}
				{#if access && step === 'home'}
					<IconButton
						label={m.access_forget_btn()}
						icon={Trash2}
						danger
						busy={reading === 'forget'}
						disabled={reading !== null || disconnecting}
						onclick={() => void removeAccess()}
					/>
				{/if}
				{#if inBrowser && linked && step === 'home'}
					<IconButton
						label={m.steam_disconnect_account()}
						icon={Unplug}
						danger
						busy={disconnecting}
						disabled={reading !== null || disconnecting}
						onclick={() => void disconnect()}
					/>
				{/if}
			</div>
		</div>
	{/if}
</Modal>
