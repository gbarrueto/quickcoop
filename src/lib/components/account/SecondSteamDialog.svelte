<script lang="ts">
	import { untrack } from 'svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CircleCheckBig from '@lucide/svelte/icons/circle-check-big';
	import Globe from '@lucide/svelte/icons/globe';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import type { SecondAccount } from '$lib/api-client';
	import { errorMessage } from '$lib/api-errors';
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
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { steamAccessLevelLabel } from '$lib/stores/steam-access.svelte';
	import { type SteamAccountToConfirm, type SteamReadInput } from '$lib/steam-session';
	import SteamAccessTrack from './SteamAccessTrack.svelte';
	import SteamAccountConfirm from './SteamAccountConfirm.svelte';
	import SteamConnectChoice from './SteamConnectChoice.svelte';
	import SteamPublicLibrary from './SteamPublicLibrary.svelte';
	import SteamSessionForms from './SteamSessionForms.svelte';
	import SteamSyncStatus from './SteamSyncStatus.svelte';

	let {
		open = $bindable(false),
		updating = null
	}: {
		open: boolean;
		/** The account to sync, or null to add one. */
		updating?: SecondAccount | null;
	} = $props();

	let accountId = $state<string | null>(null);
	/** `home` is the sync view of an added account, and the choice of access before. */
	let step = $state<'home' | 'full'>('home');
	let choice = $state<'public' | 'session'>('public');
	let reading = $state<'connector' | 'session' | null>(null);
	let error = $state<string | null>(null);
	let toConfirm = $state<SteamAccountToConfirm | null>(null);
	let switchingAccount = $state(false);
	let done = $state<{ added: boolean; games: number } | null>(null);
	let showSteps = $state(true);

	$effect(() => {
		if (!open) return;
		untrack(() => {
			accountId = updating?.id ?? null;
			step = 'home';
			choice = 'public';
			error = null;
			toConfirm = null;
			switchingAccount = false;
			done = null;
			showSteps = loadLocalState().showSteamSteps;
		});
	});

	let account = $derived(
		secondAccountsStore.of('steam').find((entry) => entry.id === accountId) ?? null
	);
	let name = $derived(account ? (account.displayName ?? account.accountId) : '');
	let status = $derived(account ? secondAccountsStore.steamStatus(account) : null);
	let full = $derived(account?.steamReadAt != null);

	function goTo(next: 'home' | 'full') {
		step = next;
		error = null;
		switchingAccount = false;
	}

	function toggleSteps() {
		showSteps = !showSteps;
		saveLocalState({ showSteamSteps: showSteps });
	}

	async function showSignedAccount(steamId: string | null): Promise<string | null> {
		try {
			accountId = (await secondAccountsStore.finishSteamSignIn(steamId))?.id ?? null;
			return null;
		} catch (err: unknown) {
			return errorMessage(err, m.store_err_second_load());
		}
	}

	async function runRead(input: SteamReadInput, confirmed = false) {
		const added = account === null;
		reading = input === 'connector' ? 'connector' : 'session';
		error = null;
		switchingAccount = false;
		const res = await secondAccountsStore.readSteam(input, account, confirmed);
		reading = null;
		if (!res.ok) {
			if ('confirm' in res) toConfirm = res.confirm;
			else error = res.error;
			return;
		}
		toConfirm = null;
		accountId = res.id;
		done = { added, games: res.gamesCount };
	}

	async function checkPublicLibrary() {
		if (!account) return;
		await queryClient.invalidateQueries({ queryKey: queryKeys.steamLibrary(account.accountId) });
	}
</script>

{#snippet sessionForms()}
	<SteamSessionForms syncing={account !== null} {showSteps} {reading} onread={runRead} />
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if toConfirm}
		<SteamAccountConfirm
			account={toConfirm}
			busy={reading !== null}
			{error}
			onconfirm={() => toConfirm && void runRead(toConfirm.credential, true)}
			onother={() => {
				toConfirm = null;
				error = null;
				switchingAccount = true;
			}}
		/>
	{:else if done}
		<div role="status" class="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
			<CircleCheckBig class="h-10 w-10 text-primary" />
			<div class="flex flex-col gap-2">
				<h2 class="text-lg font-semibold">
					{done.added ? m.second_notice_added({ name }) : m.second_notice_updated({ name })}
				</h2>
				<p class="text-sm text-muted-foreground">
					{m.access_done_saved({ counts: formatGameCount(done.games) })}
				</p>
			</div>
			<button type="button" onclick={() => (open = false)} class="pill-btn">
				{m.access_done_btn()}
			</button>
		</div>
	{:else if step === 'home' && !account}
		<SteamConnectChoice
			bind:choice
			title={m.second_add_title({ store: STORES.steam.name })}
			reads={[
				{
					level: 'public',
					icon: Globe,
					label: m.access_emblem_public(),
					detail: m.second_detail_public()
				},
				{
					level: 'session',
					icon: LibraryBig,
					label: m.access_feature_library(),
					detail: m.second_detail_library()
				}
			]}
			publicHint={`${m.second_browser_warn({ store: STORES.steam.name })} ${m.second_signout_steam()}`}
			openSignIn={() => secondAccountsStore.openSteamSignIn()}
			onsigned={showSignedAccount}
			onfull={() => goTo('full')}
		>
			{#snippet intro()}
				{m.second_desc_prefix()}
				<strong class="hl-safe">{m.second_desc_hl()}</strong>.
			{/snippet}
		</SteamConnectChoice>
	{:else}
		<div class="honeycomb flex flex-col gap-6 p-5 sm:p-6">
			{#if step === 'full'}
				<div class="flex items-center gap-2 pr-8">
					<IconButton label={m.access_back()} icon={ArrowLeft} onclick={() => goTo('home')} />
					<h2 class="text-lg font-semibold">{m.account_level_session()}</h2>
				</div>
				{@render sessionForms()}
			{:else if account}
				<div class="flex items-center gap-3 pr-8">
					<Avatar
						seed={account.accountId}
						initials={getInitials(name)}
						url={null}
						class="h-12 w-12 text-base ring-2 ring-secondary/60"
					/>
					<div class="flex min-w-0 flex-col gap-0.5">
						<h2 class="text-lg font-semibold">{m.access_sync_title()}</h2>
						<p class="text-sm text-muted-foreground">
							{m.account_name_level({
								name,
								level: steamAccessLevelLabel(full ? 'session' : 'public')
							})}
						</p>
					</div>
				</div>

				<SteamSyncStatus
					status={status && !status.hidden
						? { games: status.games, friends: null, at: status.at }
						: null}
					hidden={status?.hidden ?? false}
				/>
				<SteamAccessTrack
					publicAdds={[m.second_feature_public()]}
					fullAdds={[m.access_feature_library()]}
					{full}
					onfull={() => goTo('full')}
				/>

				<div class="flex flex-col gap-4 border-t border-border/60 pt-5">
					{#if full}
						{@render sessionForms()}
					{:else}
						<SteamPublicLibrary
							{showSteps}
							facts={[{ kind: 'yes', text: m.access_fact_nothing_to_paste() }]}
							privacyStep={m.second_public_library_step2()}
							read={status
								? { hidden: status.hidden, gameCount: status.hidden ? 0 : status.games }
								: null}
							oncheck={checkPublicLibrary}
						/>
					{/if}
				</div>
			{/if}

			{#if error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
			{:else if switchingAccount}
				<p role="status" class="px-1 text-sm text-muted-foreground">
					{m.access_confirm_switch_hint()}
				</p>
			{:else if (step === 'full' || full) && !isHandheld}
				<p class="px-1 text-sm text-muted-foreground">
					{account ? m.second_session_of({ name }) : m.second_session_other()}
				</p>
			{/if}

			{#if !(isHandheld && (step === 'full' || full))}
				<label
					class="flex cursor-pointer items-center gap-2.5 border-t border-border/60 pt-4 text-sm text-muted-foreground"
				>
					<Switch checked={showSteps} label={m.access_show_steps()} onchange={toggleSteps} />
					<span aria-hidden="true">{m.access_show_steps()}</span>
				</label>
			{/if}
		</div>
	{/if}
</Modal>
