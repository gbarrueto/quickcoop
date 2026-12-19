<script lang="ts">
	import { ChevronDown, CircleCheckBig } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { formatShortDate } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { CONNECTOR_STORE_URL, detectConnector, type ConnectorInfo } from '$lib/qcoop-connector';
	import { sessionStore } from '$lib/stores/session.svelte';
	import {
		readSteamAccess,
		removeSteamAccess,
		steamAccess,
		type SteamAccessReadResult
	} from '$lib/stores/steam-access.svelte';

	let {
		open = $bindable(false),
		onSignIn
	}: {
		open: boolean;
		onSignIn?: () => void;
	} = $props();

	let linkedBefore = $state(false);
	let done = $state(false);
	let reading = $state(false);
	let actionError = $state<string | null>(null);
	let dismissedLoadErrorAt = $state(0);
	let lastRead = $state<Extract<SteamAccessReadResult, { ok: true }> | null>(null);
	let connector = $state<ConnectorInfo | null | undefined>(undefined);
	let connectorReads = $derived(Boolean(connector?.features.includes('steam-access')));
	let shown = $state<'none' | 'session' | 'apiKey'>('none');
	let credential = $state('');

	$effect(() => {
		if (!open) return;
		linkedBefore = sessionStore.steamId !== null;
		done = false;
		shown = 'none';
		credential = '';
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
	});

	function findConnector() {
		if (!connectorReads) void detectConnector().then((c) => (connector = c));
	}

	$effect(() => {
		if (!open) return;
		void detectConnector().then((c) => (connector = c));
		window.addEventListener('focus', findConnector);
		return () => window.removeEventListener('focus', findConnector);
	});

	let linked = $derived(sessionStore.steamId !== null);
	let access = $derived(steamAccess.access);
	let readOn = $derived(access ? formatShortDate(access.syncedAt) : null);
	let counts = $derived.by(() => {
		if (!access) return '';
		const games =
			access.gameCount === 1
				? m.access_games_one()
				: m.access_games_many({ count: access.gameCount });
		if (access.friendCount === null) return games;
		const friends =
			access.friendCount === 1
				? m.library_friend_one()
				: m.library_friend_many({ count: access.friendCount });
		return m.access_counts_with_friends({ games, friends });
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

	function showForm(kind: 'session' | 'apiKey') {
		shown = kind;
		credential = '';
	}

	async function runRead(input: Parameters<typeof readSteamAccess>[0]) {
		reading = true;
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		const res = await readSteamAccess(input);
		reading = false;
		if (!res.ok) {
			actionError = res.error;
			return;
		}
		lastRead = res;
		done = true;
	}

	async function readWithConnector() {
		await runRead('connector');
	}

	async function readCredential(event: SubmitEvent, kind: 'session' | 'apiKey') {
		event.preventDefault();
		const value = credential.trim();
		if (!value) return;
		await runRead(kind === 'session' ? { sessionKey: value } : { apiKey: value });
		credential = '';
	}

	async function removeAccess() {
		reading = true;
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		const res = await removeSteamAccess();
		reading = false;
		if (!res.ok) {
			actionError = res.error;
			return;
		}
		lastRead = null;
	}

	function signInInstead() {
		open = false;
		onSignIn?.();
	}
</script>

{#snippet credentialForm(
	kind: 'session' | 'apiKey',
	headingId: string,
	heading: string,
	ariaLabel: string,
	placeholder: string,
	body: typeof sessionBody
)}
	<form
		onsubmit={(e) => void readCredential(e, kind)}
		class="flex flex-col gap-4"
		aria-labelledby={headingId}
	>
		<h3 id={headingId} class="text-[15px] font-semibold">{heading}</h3>
		{@render body()}
		<div class="flex flex-col gap-3 sm:flex-row">
			<input
				type="password"
				bind:value={credential}
				autocomplete="off"
				spellcheck="false"
				aria-label={ariaLabel}
				{placeholder}
				class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>
			<button
				type="submit"
				disabled={!credential.trim() || reading}
				class="pill-btn h-11 shrink-0"
			>
				{reading ? m.access_reading() : m.access_read_account()}
			</button>
		</div>
	</form>
{/snippet}

{#snippet sessionBody()}
	<p class="text-sm text-muted-foreground">
		{m.access_session_desc_prefix()}
		<strong class="hl-caution">{m.access_session_desc_hl1()}</strong>{m.access_session_desc_mid()}
		<strong class="hl-safe">{m.access_connector_desc_hl2()}</strong>.
	</p>
	<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
		<li>
			{m.access_session_step1_prefix()}
			<a
				href="https://store.steampowered.com"
				target="_blank"
				rel="noopener noreferrer"
				class="text-link">{m.access_session_step1_link()}</a
			>
			{m.access_session_step1_suffix()}
		</li>
		<li>
			{m.access_session_step2_lead({ key: 'F12' })}
			<strong class="hl">Application, Cookies, store.steampowered.com</strong>.
			<HelpLink topic="session-key" />
		</li>
		<li>
			{m.access_session_step3_prefix()} <strong class="hl">steamLoginSecure</strong>.
		</li>
	</ol>
{/snippet}

{#snippet apiKeyBody()}
	<p class="text-sm text-muted-foreground">
		{m.access_apikey_desc_prefix()}
		<strong class="hl">{m.access_apikey_desc_hl1()}</strong>{m.access_apikey_desc_mid1()}
		<strong class="hl-caution">{m.access_apikey_desc_hl2()}</strong>{m.access_apikey_desc_mid2()}
		<strong class="hl-safe">{m.access_apikey_desc_hl3()}</strong>.
	</p>
	<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
		<li>
			{m.access_session_step1_prefix()}
			<a
				href="https://steamcommunity.com/dev/apikey"
				target="_blank"
				rel="noopener noreferrer"
				class="text-link">{m.access_apikey_step1_link()}</a
			>{m.access_apikey_step1_suffix()}
			<HelpLink topic="web-api-key" />
		</li>
		<li>
			{m.access_apikey_step2_prefix()}
			<strong class="hl">quickcoop.me</strong>{m.access_apikey_step2_suffix()}
		</li>
		<li>{m.access_apikey_step3_text({ key: 'Key' })}</li>
	</ol>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if done && access}
		<div role="status" class="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
			<CircleCheckBig class="h-10 w-10 text-primary" />
			<div class="flex flex-col gap-2">
				<h2 class="text-lg font-semibold">
					{linkedBefore ? m.access_done_read_title() : m.landing_steam_connected()}
				</h2>
				{#if inBrowser}
					<p class="text-sm text-muted-foreground">
						{m.access_done_browser_prefix()} <strong class="hl">{counts}</strong>
						<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_done_browser_suffix()}
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							{friendsRead === 1
								? m.access_done_friends_browser_one()
								: m.access_done_friends_browser_many({ count: friendsRead })}
						</p>
					{/if}
				{:else}
					<p class="text-sm text-muted-foreground">
						{#if !linkedBefore && steamAccess.profile}
							{m.access_done_linked_profile({ name: steamAccess.profile.name })}
						{/if}
						{m.access_done_browser_prefix()} <strong class="hl">{counts}</strong>{m.access_done_account_mid()}
						<strong class="hl-safe">{m.access_done_private_hl()}</strong>{m.access_done_account_suffix()}
						{familyNote ?? ''}
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							{friendsRead === 1
								? m.access_done_friends_account_one_prefix()
								: m.access_done_friends_account_many_prefix({ count: friendsRead })}
							<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_done_friends_account_suffix()}
						</p>
					{/if}
				{/if}
			</div>
			<button type="button" onclick={() => (open = false)} class="pill-btn">
				{m.access_done_btn()}
			</button>
		</div>
	{:else}
		<div class="flex flex-col gap-6 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<h2 class="text-lg font-semibold">
					{linked ? m.account_steam_access() : m.steam_connect_title()}
				</h2>
				<p class="text-sm text-muted-foreground">
					{#if inBrowser}
						{m.access_desc_browser_prefix()}
						<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_desc_browser_mid()}
					{:else}
						{m.access_desc_account_prefix()}
					{/if}
					<strong class="hl">{m.access_done_private_hl()}</strong>{m.access_done_account_suffix()}
				</p>
				{#if access && readOn}
					<p class="text-sm text-muted-foreground">
						{m.access_last_read({ date: readOn, counts })}
					</p>
				{/if}
			</div>

			<div class="flex flex-col gap-6">
				<section class="flex flex-col gap-3" aria-labelledby="steam-access-connector">
					<h3 id="steam-access-connector" class="text-[15px] font-semibold">
						{m.access_connector_heading()}
					</h3>
					{#if connector === undefined}
						<p class="text-sm text-muted-foreground">{m.access_connector_searching()}</p>
					{:else if connectorReads}
						<p class="text-sm text-muted-foreground">
							{m.access_connector_desc_prefix()}
							<strong class="hl">{m.access_connector_desc_hl1()}</strong>{m.access_connector_desc_mid()}
							<strong class="hl-safe">{m.access_connector_desc_hl2()}</strong>.
						</p>
						<button
							type="button"
							onclick={readWithConnector}
							disabled={reading}
							class="h-11 shrink-0 cursor-pointer self-center rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
						>
							{reading ? m.access_reading_steam() : m.access_read_with_connector()}
						</button>
					{:else}
						<p class="text-sm text-muted-foreground">
							{#if connector}
								{m.access_connector_outdated_prefix()}
								<strong class="hl">{m.access_connector_outdated_hl()}</strong>
								{m.access_connector_outdated_suffix()}
							{:else}
								{m.access_connector_install_prefix()}
								<strong class="hl">QCoop Connector</strong>
								{m.access_connector_install_suffix()}
							{/if}
							<HelpLink topic="qcoop-connector" />
						</p>
						<a
							href={CONNECTOR_STORE_URL}
							target="_blank"
							rel="noopener noreferrer"
							class="pill-btn self-center"
						>
							{connector ? m.access_connector_update_btn() : m.access_connector_install_btn()}
						</a>
					{/if}
				</section>

				{#if shown === 'session'}
					{@render credentialForm(
						'session',
						'steam-access-session',
						m.access_session_heading(),
						m.access_session_input_aria(),
						m.access_session_input_placeholder(),
						sessionBody
					)}
				{:else if shown === 'apiKey'}
					{@render credentialForm(
						'apiKey',
						'steam-access-api-key',
						m.access_apikey_heading(),
						m.access_apikey_input_aria(),
						m.access_apikey_input_placeholder(),
						apiKeyBody
					)}
				{/if}

				{#each [{ kind: 'session' as const, label: m.access_use_session_btn(), show: shown !== 'session' }, { kind: 'apiKey' as const, label: m.access_use_apikey_btn(), show: linked && shown !== 'apiKey' }] as opt (opt.kind)}
					{#if opt.show}
						<button
							type="button"
							onclick={() => showForm(opt.kind)}
							aria-expanded="false"
							class="pill-btn is-sm is-ghost gap-1.5 self-start"
						>
							<ChevronDown class="h-3.5 w-3.5" />
							{opt.label}
						</button>
					{/if}
				{/each}

				{#if error}
					<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
				{/if}
			</div>

			{#if !linked && onSignIn}
				<div class="flex flex-col gap-2 border-t border-border/60 pt-5">
					<p class="text-sm text-muted-foreground">
						{m.access_or_signin_desc()}
						<HelpLink topic="privacy" />
					</p>
					<button type="button" onclick={signInInstead} class="pill-btn is-sm self-start">
						{m.access_signin_instead()}
					</button>
				</div>
			{/if}

			{#if access}
				<button
					type="button"
					onclick={() => void removeAccess()}
					disabled={reading}
					class="pill-btn is-danger is-ghost self-start"
				>
					{m.access_forget_btn()}
				</button>
			{/if}
		</div>
	{/if}
</Modal>
