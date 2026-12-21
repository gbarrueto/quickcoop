<script lang="ts">
	import { untrack } from 'svelte';
	import {
		ArrowLeft,
		Check,
		ChevronDown,
		ChevronRight,
		CircleAlert,
		CircleCheckBig,
		X
	} from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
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
	const STEAM_PRIVACY_URL = 'https://steamcommunity.com/my/edit/settings';

	/** One line of what an option gives (`yes`), leaves out (`no`) or asks of the player (`caution`). */
	type Fact = { kind: 'yes' | 'no' | 'caution'; text: string };
	type Step = 'choose' | 'full' | 'publicLibrary' | 'apiKey';

	type CredentialKind = 'session' | 'apiKey';
	const CREDENTIAL_FORMS: Record<
		CredentialKind,
		{
			headingId: string;
			heading: () => string;
			ariaLabel: () => string;
			placeholder: () => string;
		}
	> = {
		session: {
			headingId: 'steam-access-session',
			heading: m.access_session_heading,
			ariaLabel: m.access_session_input_aria,
			placeholder: m.access_session_input_placeholder
		},
		apiKey: {
			headingId: 'steam-access-api-key',
			heading: m.access_apikey_heading,
			ariaLabel: m.access_apikey_input_aria,
			placeholder: m.access_apikey_input_placeholder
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
	let chosenStep = $state<Step>('choose');
	let sessionShown = $state(false);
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
		chosenStep = 'choose';
		sessionShown = false;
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
	// With full access there is nothing to choose: the dialog opens on reading again.
	let fullOnly = $derived(linked && level === 'session');
	let step = $derived<Step>(fullOnly && chosenStep === 'choose' ? 'full' : chosenStep);
	let canGoBack = $derived(step !== 'choose' && !(fullOnly && step === 'full'));
	let error = $derived(
		actionError ??
			(steamAccess.loadError && steamAccess.loadError.updatedAt > dismissedLoadErrorAt
				? steamAccess.loadError.message
				: null)
	);

	function goTo(next: Step) {
		chosenStep = next;
		sessionShown = false;
		credential = '';
		actionError = null;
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

	const fullFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_full_private() },
		{ kind: 'yes', text: m.access_fact_friends_only() },
		{ kind: 'caution', text: m.access_fact_full_needs() }
	];
	const publicFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_public_signin() },
		{ kind: 'no', text: m.access_fact_public_only() },
		{ kind: 'no', text: m.access_fact_no_family_friends() }
	];
	const libraryFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_nothing_to_paste() },
		{ kind: 'no', text: m.access_fact_no_family_friends() }
	];
	const apiKeyFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_apikey_private() },
		{ kind: 'no', text: m.access_fact_no_family() },
		{ kind: 'caution', text: m.access_fact_apikey_revoke() }
	];
	const apiKeyStepFacts = (): Fact[] => [
		...apiKeyFacts(),
		{ kind: 'caution', text: m.access_fact_apikey_requirements() }
	];
	const connectorFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_connector_session() },
		{ kind: 'yes', text: m.access_fact_used_once() }
	];
	const sessionFacts = (): Fact[] => [
		{ kind: 'caution', text: m.access_fact_session_day() },
		{ kind: 'yes', text: m.access_fact_used_once() }
	];
</script>

{#snippet factList(facts: Fact[])}
	<span class="flex flex-col gap-1.5">
		{#each facts as fact (fact.text)}
			<span class="flex items-start gap-2 text-sm text-muted-foreground">
				{#if fact.kind === 'yes'}
					<Check class="mt-0.5 h-4 w-4 shrink-0 text-[oklch(83%_0.1_165)]" aria-hidden="true" />
				{:else if fact.kind === 'no'}
					<X class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
				{:else}
					<CircleAlert class="mt-0.5 h-4 w-4 shrink-0 text-[oklch(85%_0.12_80)]" aria-hidden="true" />
				{/if}
				<span>{fact.text}</span>
			</span>
		{/each}
	</span>
{/snippet}

{#snippet option(title: string, facts: Fact[], onclick: () => void)}
	<button
		type="button"
		{onclick}
		class="group -mx-3 flex items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-white/5 focus-visible:bg-white/5"
	>
		<span class="flex min-w-0 flex-1 flex-col gap-2">
			<span class="text-[15px] font-semibold text-foreground">{title}</span>
			{@render factList(facts)}
		</span>
		<ChevronRight
			class="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
			aria-hidden="true"
		/>
	</button>
{/snippet}

{#snippet stepHeader(title: string)}
	<div class="flex items-center gap-2 pr-8">
		{#if canGoBack}
			<IconButton label={m.access_back()} icon={ArrowLeft} onclick={() => goTo('choose')} />
		{/if}
		<h2 class="text-lg font-semibold">{title}</h2>
	</div>
{/snippet}

{#snippet credentialInput(kind: CredentialKind)}
	{@const form = CREDENTIAL_FORMS[kind]}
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
{/snippet}

{#snippet chooseStep()}
	<div class="flex flex-col gap-2 pr-8">
		<h2 class="text-lg font-semibold">
			{linked ? m.account_steam_access() : m.steam_connect_title()}
		</h2>
		{#if linked}
			<p class="text-sm text-muted-foreground">
				{m.access_current_level({ level: steamAccessLevelLabel(level) })}
			</p>
			{#if access && readOn}
				<p class="text-sm text-muted-foreground">{m.access_last_read({ date: readOn, counts })}</p>
			{/if}
		{:else}
			<p class="text-sm text-muted-foreground">{m.access_intro()}</p>
		{/if}
	</div>

	<div class="flex flex-col">
		{@render option(m.account_level_session(), fullFacts(), () => goTo('full'))}
		{#if !linked}
			<div class="border-t border-border/60"></div>
			{@render option(m.account_level_public(), publicFacts(), signInInstead)}
		{/if}
	</div>

	{#if linked}
		<section class="flex flex-col gap-1 border-t border-border/60 pt-4" aria-labelledby="steam-access-complete">
			<h3 id="steam-access-complete" class="text-sm font-semibold text-muted-foreground">
				{m.access_complete_heading()}
			</h3>
			<div class="flex flex-col">
				{@render option(m.access_public_library_heading(), libraryFacts(), () =>
					goTo('publicLibrary')
				)}
				{@render option(m.access_apikey_heading(), apiKeyFacts(), () => goTo('apiKey'))}
			</div>
		</section>
	{/if}
{/snippet}

{#snippet fullStep()}
	{@render stepHeader(m.account_level_session())}
	{#if fullOnly && access && readOn}
		<p class="-mt-3 text-sm text-muted-foreground">{m.access_last_read({ date: readOn, counts })}</p>
	{/if}

	<section class="flex flex-col gap-3" aria-labelledby="steam-access-connector">
		<h3 id="steam-access-connector" class="text-[15px] font-semibold">
			{m.access_connector_heading()}
		</h3>
		{@render factList(connectorFacts())}
		{#if connector === undefined}
			<p class="text-sm text-muted-foreground">{m.access_connector_searching()}</p>
		{:else if connectorReads}
			<button
				type="button"
				onclick={readWithConnector}
				disabled={reading}
				class="pill-btn is-accent self-start"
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
			<a href={CONNECTOR_STORE_URL} target="_blank" rel="noopener noreferrer" class="pill-btn self-start">
				{connector ? m.access_connector_update_btn() : m.access_connector_install_btn()}
			</a>
		{/if}
	</section>

	<div class="border-t border-border/60 pt-4">
		{#if sessionShown}
			<form
				onsubmit={(e) => void readCredential(e, 'session')}
				class="flex flex-col gap-3"
				aria-labelledby={CREDENTIAL_FORMS.session.headingId}
			>
				<h3 id={CREDENTIAL_FORMS.session.headingId} class="text-[15px] font-semibold">
					{m.access_session_heading()}
				</h3>
				{@render factList(sessionFacts())}
				<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
					<li>
						{m.access_session_step1_prefix()}
						<a href={STEAM_STORE_URL} target="_blank" rel="noopener noreferrer" class="text-link"
							>{m.access_session_step1_link()}</a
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
				{@render credentialInput('session')}
			</form>
		{:else}
			<button
				type="button"
				onclick={() => (sessionShown = true)}
				aria-expanded="false"
				class="pill-btn is-sm is-ghost gap-1.5"
			>
				<ChevronDown class="h-3.5 w-3.5" />
				{m.access_use_session_btn()}
			</button>
		{/if}
	</div>
{/snippet}

{#snippet publicLibraryStep()}
	{@render stepHeader(m.access_public_library_heading())}
	{@render factList(libraryFacts())}
	<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
		<li>
			{m.access_session_step1_prefix()}
			<a href={STEAM_PRIVACY_URL} target="_blank" rel="noopener noreferrer" class="text-link"
				>{m.access_public_library_step1_link()}</a
			>{m.access_public_library_step1_suffix()}
			<HelpLink topic="privacy" />
		</li>
		<li>{m.access_public_library_step2()}</li>
		<li>{m.access_public_library_step3()}</li>
	</ol>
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
{/snippet}

{#snippet apiKeyStep()}
	{@render stepHeader(m.access_apikey_heading())}
	<form
		onsubmit={(e) => void readCredential(e, 'apiKey')}
		class="flex flex-col gap-4"
		aria-label={m.access_apikey_heading()}
	>
		{@render factList(apiKeyStepFacts())}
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
		{@render credentialInput('apiKey')}
	</form>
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
			{#if step === 'full'}
				{@render fullStep()}
			{:else if step === 'publicLibrary'}
				{@render publicLibraryStep()}
			{:else if step === 'apiKey'}
				{@render apiKeyStep()}
			{:else}
				{@render chooseStep()}
			{/if}

			{#if error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
			{:else if switchingAccount}
				<p role="status" class="px-1 text-sm text-muted-foreground">{m.access_confirm_switch_hint()}</p>
			{/if}

			{#if access && (step === 'choose' || (fullOnly && step === 'full'))}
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
