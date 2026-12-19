<script lang="ts">
	import { createMutation } from '@tanstack/svelte-query';
	import { CircleCheckBig, Info, RefreshCw } from '@lucide/svelte';
	import { api, unwrap } from '$lib/api-client';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import Modal from '$lib/components/Modal.svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES, type AccountStore } from '$lib/platforms';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import EpicSyncFlow from './EpicSyncFlow.svelte';

	let {
		open = $bindable(false),
		store,
		mode = 'primary',
		updating = null
	}: {
		open: boolean;
		store: AccountStore;
		mode?: 'primary' | 'secondary';
		/** The name of the second Epic account being read again, if any. */
		updating?: string | null;
	} = $props();

	let isWaiting = $state(false);
	let resyncing = $state(false);
	let syncNotice = $state<string | null>(null);
	let error = $state<string | null>(null);
	let activePopup: RunningAuthPopup<string> | null = null;
	let syncFlow = $state<ReturnType<typeof EpicSyncFlow> | null>(null);

	let isPrimary = $derived(mode === 'primary');
	let storeName = $derived(STORES[store].name);
	let connectedId = $derived(
		isPrimary ? (store === 'steam' ? sessionStore.steamId : sessionStore.epicAccountId) : null
	);
	let showEpicConnected = $derived(store === 'epic' && Boolean(connectedId) && !resyncing);
	let title = $derived(
		isPrimary
			? store === 'steam'
				? m.steam_connect_title()
				: m.epic_sync_title()
			: updating
				? m.second_update_title({ name: updating })
				: m.second_add_title({ store: storeName })
	);
	let logoAlt = $derived(
		isPrimary ? (store === 'steam' ? m.steam_logo_alt() : m.epic_logo_alt()) : ''
	);

	const disconnectMutation = createMutation(() => ({
		mutationFn: () =>
			store === 'steam' ? sessionStore.disconnectSteam() : sessionStore.disconnectEpic(),
		onMutate: () => {
			error = null;
		},
		onSuccess: () => {
			resyncing = false;
			syncNotice = null;
			syncFlow?.reset();
		},
		onError: (err) => {
			error =
				err instanceof Error
					? err.message
					: store === 'steam'
						? m.steam_disconnect_error()
						: m.epic_err_remove_failed();
		}
	}));

	$effect(() => () => activePopup?.cancel());

	async function syncMainEpic(code: string): Promise<string> {
		const res = await unwrap(api.epic.sync.$post({ json: { authorizationCode: code } }));
		sessionStore.setEpicSync({
			accountId: res.accountId,
			displayName: res.displayName,
			lastSyncedAt: res.lastSyncedAt,
			friendsSynced: res.friendsSynced
		});
		return res.friendsSynced
			? m.epic_synced_full({ gamesCount: res.gamesCount, friendsCount: res.friendsCount })
			: m.epic_synced_no_friends({ gamesCount: res.gamesCount });
	}

	async function startSteamAuth() {
		error = null;
		if (!isPrimary) {
			const res = await secondAccountsStore.addSteam();
			error = res.error;
			if (res.added) open = false;
			return;
		}
		activePopup?.cancel();
		const running = runAuthPopup<string>('/api/steam/login', 'steam-openid-popup', (msg) => {
			if (msg.type === 'steam-auth-success' && typeof msg.steamId === 'string' && msg.steamId) {
				return { ok: true, value: msg.steamId };
			}
			if (msg.type === 'steam-auth-error') {
				return { ok: false, fallback: m.steam_auth_error() };
			}
			return null;
		});
		activePopup = running;
		isWaiting = true;
		const res = await running.done;
		if (activePopup !== running) return;
		activePopup = null;
		isWaiting = false;
		if (res.ok) sessionStore.setSteamId(res.value);
		else if (res.error) error = res.error;
	}

	function startEpicResync() {
		syncNotice = null;
		resyncing = true;
		syncFlow?.startPopup();
	}

	function handleEpicDone(notice: string | null) {
		resyncing = false;
		if (isPrimary) syncNotice = notice;
		else open = false;
	}

	function handleClose() {
		activePopup?.cancel();
		activePopup = null;
		isWaiting = false;
		resyncing = false;
		syncNotice = null;
		error = null;
		if (!isPrimary) secondAccountsStore.error = null;
		syncFlow?.reset();
	}
</script>

<Modal bind:open maxWidthClass="max-w-xl" {title} headerStyle="banner" onClose={handleClose}>
	{#snippet icon()}
		<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
			<img
				class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
				src={STORES[store].icon}
				alt={logoAlt}
			/>
		</div>
	{/snippet}

	<div class="space-y-5 px-6 py-6">
		{#if isPrimary && connectedId && !resyncing}
			<div class="space-y-3 text-center">
				{#if store === 'steam'}
					<h3 class="font-semibold">{m.steam_sign_in_heading()}</h3>
				{/if}
				<div
					class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
				>
					<div class="flex items-center gap-2 font-medium">
						{store === 'steam' ? m.landing_steam_connected() : m.epic_synced_heading()}
						<CircleCheckBig class="h-4 w-4" />
					</div>
					{#if store === 'epic' && sessionStore.epicDisplayName}
						<span class="text-xs font-medium text-foreground">{sessionStore.epicDisplayName}</span>
					{/if}
					<span class="font-mono text-xs text-muted-foreground">
						{store === 'steam'
							? m.steam_id_label({ id: connectedId })
							: m.epic_account_id({ id: connectedId })}
					</span>
					{#if store === 'epic' && sessionStore.epicLastSyncedLabel}
						<span class="text-xs text-muted-foreground">
							{m.epic_last_synced({ time: sessionStore.epicLastSyncedLabel })}
						</span>
					{/if}
				</div>

				{#if store === 'epic'}
					{#if syncNotice}
						{#key syncNotice}
							<TimedNotice
								onexpire={() => (syncNotice = null)}
								class="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
							>
								{syncNotice}
							</TimedNotice>
						{/key}
					{:else if sessionStore.epicNeedsResync}
						<p
							class="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
						>
							{m.epic_friends_not_synced_prefix()}
							<strong class="font-semibold">{m.epic_friends_not_synced_hl()}</strong>
							{m.epic_friends_not_synced_suffix()}
						</p>
					{:else}
						<div
							class="flex items-start gap-2.5 rounded-xl border border-border bg-tertiary/10 px-4 py-3 text-left text-xs text-muted-foreground"
						>
							<Info class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
							<p>
								{m.epic_resync_tip_prefix()}
								<strong class="hl">{m.epic_resync_tip_hl()}</strong>{m.epic_resync_tip_suffix()}
							</p>
						</div>
					{/if}
				{/if}

				<div class="flex flex-col gap-2 sm:flex-row">
					{#if store === 'epic'}
						<button
							type="button"
							onclick={startEpicResync}
							disabled={disconnectMutation.isPending}
							class="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
						>
							<RefreshCw class="h-4 w-4" />
							{m.epic_resync_btn()}
						</button>
					{/if}
					<button
						type="button"
						onclick={() => disconnectMutation.mutate()}
						disabled={disconnectMutation.isPending}
						class="flex-1 cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
					>
						{#if store === 'steam'}
							{disconnectMutation.isPending
								? m.steam_disconnecting()
								: m.steam_disconnect_account()}
						{:else}
							{disconnectMutation.isPending ? m.epic_removing() : m.epic_remove_data()}
						{/if}
					</button>
				</div>

				{#if !sessionStore.user}
					<p class="text-xs text-muted-foreground">
						<strong class="hl">{m.steam_guest_save_hl()}</strong>
						{store === 'steam' ? m.steam_guest_save_rest() : m.epic_guest_save_rest()}
					</p>
				{/if}
			</div>
		{/if}

		{#if !isPrimary && !showEpicConnected}
			<p class="text-sm text-muted-foreground">
				{m.second_desc_prefix()}
				<strong class="hl-safe">{m.second_desc_hl()}</strong>.
			</p>
			<p class="text-sm text-muted-foreground">
				<strong class="hl-caution">{m.second_browser_warn({ store: storeName })}</strong>
				{store === 'steam' ? m.second_signout_steam() : m.second_signout_epic()}
			</p>
		{/if}

		{#if store === 'steam' && !connectedId}
			{@const waiting = isPrimary ? isWaiting : secondAccountsStore.busy === 'steam'}
			<div class="space-y-3 text-center">
				{#if isPrimary}
					<h3 class="font-semibold">{m.steam_sign_in_heading()}</h3>
					<p class="text-sm text-muted-foreground">
						{m.steam_public_note_prefix()}
						<strong class="hl-safe">{m.steam_public_note_hl()}</strong>
						{m.steam_public_note_suffix()}
						<a
							href="/privacy"
							class="text-primary/80 underline-offset-2 hover:text-primary hover:underline"
						>
							{m.footer_privacy()}
						</a>
					</p>
				{/if}
				<div class="flex flex-col items-center gap-3">
					<button
						type="button"
						onclick={() => void startSteamAuth()}
						disabled={waiting}
						class="inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border bg-[#171a21] transition-opacity hover:opacity-90 disabled:opacity-60"
					>
						<img
							src="/sits_01.png"
							alt={m.steam_sign_in_heading()}
							width="180"
							height="42"
							class="block h-auto w-auto"
						/>
					</button>
					{#if waiting}
						<p class="text-sm text-primary">{m.steam_waiting()}</p>
					{/if}
				</div>
			</div>
		{:else if store === 'epic' && open}
			<EpicSyncFlow
				bind:this={syncFlow}
				bind:error
				visible={!showEpicConnected}
				libraryOnly={!isPrimary}
				{resyncing}
				submit={isPrimary ? syncMainEpic : (code) => secondAccountsStore.addEpic(code)}
				onDone={handleEpicDone}
				onCancelResync={() => (resyncing = false)}
			/>
		{/if}

		{#if error}
			<p
				class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300"
			>
				{error}
			</p>
		{/if}
	</div>
</Modal>
