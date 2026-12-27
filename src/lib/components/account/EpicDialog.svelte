<script lang="ts">
	import { untrack } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import Unplug from '@lucide/svelte/icons/unplug';
	import Users from '@lucide/svelte/icons/users';
	import { api, unwrap, type SecondAccount } from '$lib/api-client';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import IconButton from '$lib/components/IconButton.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import { isHandheld } from '$lib/device';
	import { epicCodeFrom } from '$lib/domain/epic-code';
	import { loadLocalState } from '$lib/domain/local-state';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccessFacts from './AccessFacts.svelte';
	import ConnectBand from './ConnectBand.svelte';
	import ConnectorOption from './ConnectorOption.svelte';
	import ShowStepsSwitch from './ShowStepsSwitch.svelte';
	import SyncHeader from './SyncHeader.svelte';
	import SyncStatus from './SyncStatus.svelte';

	let {
		open = $bindable(false),
		second = false,
		updating = null
	}: {
		open: boolean;
		/** Whether the dialog is for a second account instead of the main one. */
		second?: boolean;
		/** The second account to sync, or null to add one. */
		updating?: SecondAccount | null;
	} = $props();

	let showSteps = $state(true);
	/** Undefined while the extension has not answered. */
	let connectorReady = $state<boolean | undefined>(undefined);
	let codeShown = $state(false);
	let code = $state('');
	/** Waiting for the extension to answer with the code, or reading the account. */
	let busy = $state<'waiting' | 'syncing' | null>(null);
	let removing = $state(false);
	let error = $state<string | null>(null);
	let synced = $state(false);

	let popup: RunningAuthPopup<string> | null = null;
	/** Raised when the dialog closes, so that an answer that arrives later changes nothing in it. */
	let round = 0;

	$effect(() => {
		if (!open) return;
		untrack(() => {
			showSteps = loadLocalState().showSteamSteps;
			codeShown = false;
			code = '';
			busy = null;
			error = null;
			synced = false;
		});
		return () => {
			round += 1;
			closePopup();
		};
	});

	let account = $derived.by(() => {
		if (second) {
			return updating && { id: updating.accountId, name: updating.displayName ?? updating.accountId };
		}
		return sessionStore.epicAccountId
			? { id: sessionStore.epicAccountId, name: sessionStore.epicDisplayName }
			: null;
	});
	let status = $derived.by(() => {
		const games = second ? (updating?.gamesCount ?? null) : libraryStore.epicGameCount;
		const at = second ? (updating?.lastSyncedAt ?? null) : sessionStore.epicLastSyncedAt;
		if (games === null || at === null) return null;
		return { games, friends: second ? null : libraryStore.epicFriendCount, at };
	});
	let manual = $derived(isHandheld || codeShown || connectorReady === false);

	function closePopup() {
		popup?.cancel(true);
		popup = null;
	}

	/** Opens Epic's sign-in; with the extension, its answer is the code. */
	function openEpic(withConnector: boolean) {
		error = null;
		closePopup();
		const running = runAuthPopup<string>('/api/epic/auth/login', 'epic-oauth-popup', (msg) =>
			msg.type === 'epic-auth-code' && typeof msg.code === 'string' && msg.code
				? { ok: true, value: msg.code }
				: null
		);
		popup = running;
		if (withConnector) busy = 'waiting';
		void running.done.then((res) => {
			if (popup !== running) return;
			popup = null;
			busy = null;
			if (res.ok) void sync(res.value);
			else if (res.error) error = res.error;
			else if (withConnector) error = m.epic_err_popup_closed_early();
		});
	}

	function cancelWaiting() {
		closePopup();
		busy = null;
	}

	async function sync(pasted: string) {
		const authorizationCode = epicCodeFrom(pasted);
		if (!authorizationCode) {
			error = m.epic_err_empty_code();
			return;
		}
		const current = round;
		closePopup();
		busy = 'syncing';
		error = null;
		synced = false;
		try {
			if (second) {
				await secondAccountsStore.addEpic(authorizationCode);
			} else {
				sessionStore.setEpicSync(
					await unwrap(api.epic.sync.$post({ json: { authorizationCode } }))
				);
			}
			if (current !== round) return;
			code = '';
			if (second) open = false;
			else synced = true;
		} catch (err: unknown) {
			if (current === round) {
				error = err instanceof Error ? err.message : m.epic_err_sync_failed();
			}
		} finally {
			if (current === round) busy = null;
		}
	}

	async function removeData() {
		removing = true;
		error = null;
		synced = false;
		try {
			await sessionStore.disconnectEpic();
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : m.epic_err_remove_failed();
		}
		removing = false;
	}
</script>

{#snippet emblem(Icon: typeof Users, label: string)}
	<div class="flex w-24 flex-col items-center gap-2 text-center">
		<span class="access-emblem is-lit"><Icon class="h-6 w-6" aria-hidden="true" /></span>
		<span class="text-xs leading-snug">{label}</span>
	</div>
{/snippet}

{#snippet codeForm()}
	<form
		onsubmit={(event) => {
			event.preventDefault();
			void sync(code);
		}}
		class="flex flex-col gap-3"
		aria-labelledby="epic-code"
	>
		<h3 id="epic-code" class="text-[15px] font-semibold">{m.epic_code_heading()}</h3>
		{#if showSteps}
			<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
				<li>{m.epic_code_step1()}</li>
				<li>{m.epic_code_step2()}</li>
				<li>{m.epic_code_step3()}</li>
			</ol>
		{/if}
		<button
			type="button"
			onclick={() => openEpic(false)}
			disabled={busy !== null}
			class="pill-btn self-center"
		>
			{m.epic_open_btn()}
		</button>
		<div class="flex flex-col gap-3 sm:flex-row">
			<input
				type="text"
				bind:value={code}
				autocomplete="off"
				spellcheck="false"
				disabled={busy === 'syncing'}
				aria-label={m.epic_code_label()}
				placeholder={m.epic_code_placeholder()}
				class="h-11 min-w-0 rounded-full sm:flex-1 bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>
			<button
				type="submit"
				disabled={!code.trim() || busy !== null}
				class="pill-btn h-11 shrink-0 {connectorReady ? '' : 'is-accent'}"
			>
				{busy === 'syncing' ? m.epic_syncing() : m.epic_sync_btn()}
			</button>
		</div>
	</form>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if !account}
		<ConnectBand
			store="epic"
			title={second ? m.second_add_title({ store: STORES.epic.name }) : m.landing_connect_epic()}
			full
		/>
	{/if}
	<div class="honeycomb flex flex-col gap-6 p-5 sm:p-6">
		{#if account}
			<SyncHeader
				title={m.epic_sync_title()}
				subtitle={account.name ?? STORES.epic.name}
				account={account.name ? { id: account.id, name: account.name, avatar: null } : null}
				icon={STORES.epic.icon}
			/>
			<SyncStatus {status} hidden={false} />
		{:else}
			{#if second}
				<p class="text-center text-sm text-muted-foreground">{m.second_desc()}</p>
			{/if}
			<div class="flex justify-center gap-4">
				{@render emblem(LibraryBig, m.epic_emblem_library())}
				{#if !second}
					{@render emblem(Users, m.lobby_friends())}
				{/if}
			</div>
		{/if}

		{#if showSteps}
			<AccessFacts
				facts={account
					? [
							{ kind: 'caution', text: m.epic_fact_resync() },
							...(second ? [] : [{ kind: 'caution' as const, text: m.epic_fact_friends_both() }])
						]
					: [{ kind: 'yes', text: m.epic_fact_used_once() }]}
			/>
		{/if}

		{#if !isHandheld}
			<div class="flex flex-col gap-3 border-t border-border/60 pt-5">
				<ConnectorOption
					feature="epic"
					facts={showSteps ? [{ kind: 'yes', text: m.epic_fact_connector() }] : []}
					label={busy === 'syncing'
						? m.epic_syncing()
						: busy === 'waiting'
							? m.epic_waiting()
							: account
								? m.access_sync_with_connector()
								: m.epic_connect_with_connector()}
					disabled={busy !== null}
					bind:ready={connectorReady}
					onread={() => openEpic(true)}
				/>
				{#if busy === 'waiting'}
					<button type="button" onclick={cancelWaiting} class="pill-btn is-sm is-ghost self-center">
						{m.common_cancel()}
					</button>
				{/if}
			</div>
		{/if}

		<div class="border-t border-border/60 pt-4">
			{#if manual}
				{@render codeForm()}
			{:else}
				<button
					type="button"
					onclick={() => (codeShown = true)}
					aria-expanded="false"
					class="pill-btn is-sm is-ghost gap-1.5"
				>
					<ChevronDown class="h-3.5 w-3.5 shrink-0" />
					{m.epic_use_code_btn()}
				</button>
			{/if}
		</div>

		{#if error}
			<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
		{:else if !second && account && sessionStore.epicNeedsResync}
			<p class="px-1 text-sm text-amber-200">{m.epic_friends_not_synced()}</p>
		{:else if synced}
			<TimedNotice onexpire={() => (synced = false)} class="px-1 pb-1.5 text-sm">
				{m.epic_synced_notice()}
			</TimedNotice>
		{:else if second}
			<p class="px-1 text-sm text-muted-foreground">
				{#if account?.name}
					{m.epic_session_of({ name: account.name })}
				{:else}
					{m.second_browser_warn({ store: STORES.epic.name })}
					{m.second_signout_epic()}
				{/if}
			</p>
		{:else if account && !sessionStore.user}
			<p class="px-1 text-sm text-muted-foreground">
				<strong class="hl">{m.steam_guest_save_hl()}</strong>
				{m.steam_guest_save_rest()}
			</p>
		{/if}

		<div class="flex items-center gap-1 border-t border-border/60 pt-4">
			<ShowStepsSwitch bind:checked={showSteps} />
			{#if account && !second}
				<IconButton
					label={m.epic_remove_data()}
					icon={Unplug}
					danger
					busy={removing}
					disabled={removing || busy !== null}
					onclick={() => void removeData()}
				/>
			{/if}
		</div>
	</div>
</Modal>
