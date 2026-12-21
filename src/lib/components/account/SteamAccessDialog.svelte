<script lang="ts">
	import { untrack } from 'svelte';
	import { ChevronDown, CircleCheckBig } from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { getInitials } from '$lib/domain/friends';
	import Modal from '$lib/components/Modal.svelte';
	import { formatDateTime, formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { CONNECTOR_STORE_URL, detectConnector, type ConnectorInfo } from '$lib/qcoop-connector';
	import { queryClient, queryKeys } from '$lib/query-client.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import {
		readSteamAccess,
		removeSteamAccess,
		steamAccess,
		steamAccessLevelLabel,
		type SteamAccessReadResult,
		type SteamAccountToConfirm
	} from '$lib/stores/steam-access.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	const STEAM_STORE_URL = 'https://store.steampowered.com/';

	type CredentialKind = 'session' | 'apiKey';
	const CREDENTIAL_FORMS: Record<
		CredentialKind,
		{
			headingId: string;
			heading: () => string;
			ariaLabel: () => string;
			placeholder: () => string;
			toggleLabel: () => string;
		}
	> = {
		session: {
			headingId: 'steam-access-session',
			heading: m.access_session_heading,
			ariaLabel: m.access_session_input_aria,
			placeholder: m.access_session_input_placeholder,
			toggleLabel: m.access_use_session_btn
		},
		apiKey: {
			headingId: 'steam-access-api-key',
			heading: m.access_apikey_heading,
			ariaLabel: m.access_apikey_input_aria,
			placeholder: m.access_apikey_input_placeholder,
			toggleLabel: m.access_use_apikey_btn
		}
	};

	let linkedBefore = $state(false);
	let done = $state(false);
	let reading = $state(false);
	let checking = $state(false);
	let actionError = $state<string | null>(null);
	let dismissedLoadErrorAt = $state(0);
	let lastRead = $state<Extract<SteamAccessReadResult, { ok: true }> | null>(null);
	let connector = $state<ConnectorInfo | null | undefined>(undefined);
	let connectorReads = $derived(Boolean(connector?.features.includes('steam-access')));
	let shown = $state<'none' | 'session' | 'apiKey'>('none');
	let credential = $state('');
	let toConfirm = $state<SteamAccountToConfirm | null>(null);
	let switchingAccount = $state(false);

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
		shown = 'none';
		credential = '';
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
	}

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
	let level = $derived(steamAccess.level);
	let ownRead = $derived(libraryStore.ownSteamRead);
	let readOn = $derived(access ? formatDateTime(access.syncedAt) : null);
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

	async function runRead(input: Parameters<typeof readSteamAccess>[0], confirmed = false) {
		reading = true;
		actionError = null;
		switchingAccount = false;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		const res = await readSteamAccess(input, confirmed);
		reading = false;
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

	async function checkPublicLibrary() {
		if (!sessionStore.steamId) return;
		checking = true;
		await queryClient.invalidateQueries({ queryKey: queryKeys.steamLibrary(sessionStore.steamId) });
		checking = false;
	}

	function signInInstead() {
		sessionStore.activeDialog = 'steam';
	}
</script>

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

{#snippet credentialForm(kind: CredentialKind)}
	{@const form = CREDENTIAL_FORMS[kind]}
	<form
		onsubmit={(e) => void readCredential(e, kind)}
		class="flex flex-col gap-4"
		aria-labelledby={form.headingId}
	>
		{#if kind === 'session'}
			<h4 id={form.headingId} class="text-sm font-semibold">{form.heading()}</h4>
			{@render sessionBody()}
		{:else}
			{@render apiKeyBody()}
		{/if}
		<div class="flex flex-col gap-3 sm:flex-row">
			<input
				type="password"
				bind:value={credential}
				autocomplete="off"
				spellcheck="false"
				aria-label={form.ariaLabel()}
				placeholder={form.placeholder()}
				class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>
			<button type="submit" disabled={!credential.trim() || reading} class="pill-btn h-11 shrink-0">
				{reading ? m.access_reading() : m.access_read_account()}
			</button>
		</div>
	</form>
{/snippet}

{#snippet formToggle(kind: CredentialKind)}
	<button
		type="button"
		onclick={() => showForm(kind)}
		aria-expanded="false"
		class="pill-btn is-sm is-ghost gap-1.5 self-start"
	>
		<ChevronDown class="h-3.5 w-3.5" />
		{CREDENTIAL_FORMS[kind].toggleLabel()}
	</button>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if toConfirm}
		<div class="flex flex-col items-center gap-5 p-6 text-center sm:p-8">
			<h2 class="pr-6 text-lg font-semibold">{m.access_confirm_title()}</h2>
			<div class="flex flex-col items-center gap-3">
				<Avatar
					seed={toConfirm.steamId}
					initials={getInitials(toConfirm.name)}
					url={toConfirm.avatar}
					class="h-20 w-20 text-2xl"
				/>
				<p class="text-base font-semibold">{toConfirm.name}</p>
				<p class="text-sm text-muted-foreground">{m.access_confirm_desc()}</p>
			</div>
			{#if error}
				<p role="alert" class="text-[13px] text-red-300">{error}</p>
			{/if}
			<div class="flex flex-col items-center gap-2">
				<button
					type="button"
					onclick={() => void confirmAccount()}
					disabled={reading}
					class="pill-btn is-accent"
				>
					{reading ? m.access_reading_steam() : m.access_confirm_yes()}
				</button>
				<a
					href={STEAM_STORE_URL}
					target="_blank"
					rel="noopener noreferrer"
					onclick={useOtherAccount}
					class="pill-btn is-ghost"
				>
					{m.access_confirm_other()}
				</a>
			</div>
		</div>
	{:else if done && access}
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
				<p class="text-sm text-muted-foreground">{m.access_intro()}</p>
				{#if linked}
					<p class="text-sm text-muted-foreground">
						{m.access_current_level({ level: steamAccessLevelLabel(level) })}
						{#if access && readOn}
							{m.access_last_read({ date: readOn, counts })}
						{/if}
					</p>
				{/if}
			</div>

			<section class="flex flex-col gap-5" aria-labelledby="steam-access-full">
				<div class="flex flex-col gap-1.5">
					<h3 id="steam-access-full" class="text-[15px] font-semibold">
						{m.account_level_session()}
					</h3>
					<p class="text-sm text-muted-foreground">{m.access_full_desc()}</p>
				</div>

				<div class="flex flex-col gap-3">
					<h4 class="text-sm font-semibold">{m.access_connector_heading()}</h4>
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
							class="pill-btn is-accent self-center"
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
				</div>

				{#if shown === 'session'}
					{@render credentialForm('session')}
				{:else}
					{@render formToggle('session')}
				{/if}
			</section>

			{#if !linked}
				<section
					class="flex flex-col gap-3 border-t border-border/60 pt-5"
					aria-labelledby="steam-access-public"
				>
					<h3 id="steam-access-public" class="text-[15px] font-semibold">
						{m.account_level_public()}
					</h3>
					<p class="text-sm text-muted-foreground">
						{m.access_public_desc()}
						<HelpLink topic="privacy" />
					</p>
					<button type="button" onclick={signInInstead} class="pill-btn is-sm self-start">
						{m.access_signin_instead()}
					</button>
				</section>
			{:else if level !== 'session'}
				<section
					class="flex flex-col gap-5 border-t border-border/60 pt-5"
					aria-labelledby="steam-access-complete"
				>
					<h3 id="steam-access-complete" class="text-[15px] font-semibold">
						{m.access_complete_heading()}
					</h3>

					<div class="flex flex-col gap-3">
						<h4 class="text-sm font-semibold">{m.access_public_library_heading()}</h4>
						<p class="text-sm text-muted-foreground">
							{m.access_public_library_desc()}
							<HelpLink topic="privacy" />
						</p>
						<div class="flex flex-wrap items-center gap-3">
							<button
								type="button"
								onclick={() => void checkPublicLibrary()}
								disabled={checking}
								class="pill-btn is-sm"
							>
								{m.access_check_again()}
							</button>
							{#if ownRead && !checking}
								<p role="status" class="text-sm text-muted-foreground">
									{ownRead.hidden
										? m.access_public_library_hidden()
										: m.access_public_library_shown({ games: formatGameCount(ownRead.gameCount) })}
								</p>
							{/if}
						</div>
					</div>

					<div class="flex flex-col gap-3">
						<h4 id={CREDENTIAL_FORMS.apiKey.headingId} class="text-sm font-semibold">
							{CREDENTIAL_FORMS.apiKey.heading()}
						</h4>
						<p class="text-sm text-muted-foreground">
							{m.access_apikey_desc_prefix()}
							<strong class="hl">{m.access_apikey_desc_hl1()}</strong>{m.access_apikey_desc_mid1()}
							<strong class="hl-caution">{m.access_apikey_desc_hl2()}</strong>{m.access_apikey_desc_mid2()}
							<strong class="hl-safe">{m.access_apikey_desc_hl3()}</strong>.
						</p>
						{#if shown === 'apiKey'}
							{@render credentialForm('apiKey')}
						{:else}
							{@render formToggle('apiKey')}
						{/if}
					</div>
				</section>
			{/if}

			{#if error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
			{:else if switchingAccount}
				<p role="status" class="px-1 text-sm text-muted-foreground">{m.access_confirm_switch_hint()}</p>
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
