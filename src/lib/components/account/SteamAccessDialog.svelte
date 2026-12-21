<script lang="ts">
	import { untrack } from 'svelte';
	import {
		ArrowLeft,
		Check,
		ChevronDown,
		ChevronRight,
		CircleAlert,
		CircleCheckBig,
		CircleDashed,
		Gamepad2,
		RefreshCw,
		Users,
		X
	} from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { getInitials } from '$lib/domain/friends';
	import { loadLocalState, saveLocalState } from '$lib/domain/local-state';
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
	const SAFE_COLOR = 'text-[oklch(83%_0.1_165)]';
	const CAUTION_COLOR = 'text-[oklch(85%_0.12_80)]';

	/** One line of what an option gives (`yes`), leaves out (`no`) or asks of the player (`caution`). */
	type Fact = { kind: 'yes' | 'no' | 'caution'; text: string };
	/** A part of the Steam account and how much of it the current access level reads. */
	type Feature = { label: string; state: 'on' | 'partial' | 'off' };
	/** `home` is the sync view once Steam is linked, and the choice of access before. */
	type Step = 'home' | 'choose' | 'full' | 'publicLibrary' | 'apiKey';

	type CredentialKind = 'session' | 'apiKey';
	const CREDENTIAL_FORMS: Record<
		CredentialKind,
		{ headingId: string; ariaLabel: () => string; placeholder: () => string }
	> = {
		session: {
			headingId: 'steam-access-session',
			ariaLabel: m.access_session_input_aria,
			placeholder: m.access_session_input_placeholder
		},
		apiKey: {
			headingId: 'steam-access-api-key',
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
	let step = $state<Step>('home');
	let sessionShown = $state(false);
	let credential = $state('');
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
		sessionShown = false;
		credential = '';
		actionError = null;
		dismissedLoadErrorAt = steamAccess.loadError?.updatedAt ?? 0;
		showSteps = loadLocalState().showSteamSteps;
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
	let features = $derived<Feature[]>([
		level === 'public'
			? { label: m.access_feature_library_public(), state: 'partial' }
			: { label: m.access_feature_library(), state: 'on' },
		{ label: m.access_feature_friends_only(), state: level === 'public' ? 'off' : 'on' },
		{ label: m.access_feature_family(), state: level === 'session' ? 'on' : 'off' }
	]);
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
	let choosing = $derived(step === 'choose' || (step === 'home' && !linked));
	// The public sync view has no steps to hide.
	let hasSteps = $derived(!choosing && !(step === 'home' && level === 'public'));

	function goTo(next: Step) {
		step = next;
		sessionShown = false;
		credential = '';
		actionError = null;
	}

	function toggleSteps() {
		showSteps = !showSteps;
		saveLocalState({ showSteamSteps: showSteps });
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

	async function readCredential(event: SubmitEvent, kind: CredentialKind) {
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
					<Check class="mt-0.5 h-4 w-4 shrink-0 {SAFE_COLOR}" aria-hidden="true" />
				{:else if fact.kind === 'no'}
					<X class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
				{:else}
					<CircleAlert class="mt-0.5 h-4 w-4 shrink-0 {CAUTION_COLOR}" aria-hidden="true" />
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
			{#if facts.length > 0}
				{@render factList(facts)}
			{/if}
		</span>
		<ChevronRight
			class="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
			aria-hidden="true"
		/>
	</button>
{/snippet}

{#snippet stepHeader(title: string)}
	<div class="flex items-center gap-2 pr-8">
		{#if step !== 'home'}
			<IconButton label={m.access_back()} icon={ArrowLeft} onclick={() => goTo('home')} />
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

{#snippet accessStatus()}
	<div class="flex flex-col gap-3">
		{#if status}
			<div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
				<span class="flex items-center gap-1.5" title={formatGameCount(status.games)}>
					<Gamepad2 class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
					<span class="sr-only">{formatGameCount(status.games)}</span>
					<span aria-hidden="true" class="font-semibold">{status.games}</span>
				</span>
				{#if status.friends !== null}
					{@const friends =
						status.friends === 1
							? m.library_friend_one()
							: m.library_friend_many({ count: status.friends })}
					<span class="flex items-center gap-1.5" title={friends}>
						<Users class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
						<span class="sr-only">{friends}</span>
						<span aria-hidden="true" class="font-semibold">{status.friends}</span>
					</span>
				{/if}
				<span
					class="flex items-center gap-1.5 text-muted-foreground"
					title={m.access_status_synced({ date: formatDateTime(status.at) })}
				>
					<RefreshCw class="h-4 w-4" aria-hidden="true" />
					<span class="sr-only">{m.access_status_synced({ date: formatDateTime(status.at) })}</span>
					<span aria-hidden="true">{formatDateTime(status.at)}</span>
				</span>
			</div>
		{:else if ownRead?.hidden}
			<p class="text-sm {CAUTION_COLOR}">{m.account_steam_hidden()}</p>
		{/if}
		<ul class="flex flex-wrap gap-2" aria-label={steamAccessLevelLabel(level)}>
			{#each features as feature (feature.label)}
				<li
					class="flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-xs {feature.state ===
					'off'
						? 'text-muted-foreground/70'
						: 'text-foreground'}"
				>
					{#if feature.state === 'on'}
						<Check class="h-3.5 w-3.5 {SAFE_COLOR}" aria-hidden="true" />
					{:else if feature.state === 'partial'}
						<CircleDashed class="h-3.5 w-3.5 {CAUTION_COLOR}" aria-hidden="true" />
					{:else}
						<X class="h-3.5 w-3.5" aria-hidden="true" />
					{/if}
					<span class="sr-only">
						{feature.state === 'on'
							? m.access_feature_on()
							: feature.state === 'partial'
								? m.access_feature_partial()
								: m.access_feature_off()}:
					</span>
					{feature.label}
				</li>
			{/each}
		</ul>
	</div>
{/snippet}

{#snippet connectorBlock()}
	<section class="flex flex-col gap-3" aria-labelledby="steam-access-connector">
		<h3 id="steam-access-connector" class="text-[15px] font-semibold">
			{m.access_connector_heading()}
		</h3>
		{#if showSteps}
			{@render factList(connectorFacts())}
		{/if}
		{#if connector === undefined}
			<p class="text-sm text-muted-foreground">{m.access_connector_searching()}</p>
		{:else if connectorReads}
			<button
				type="button"
				onclick={() => void runRead('connector')}
				disabled={reading}
				class="pill-btn is-accent self-center"
			>
				{reading
					? m.access_reading_steam()
					: linked
						? m.access_sync_with_connector()
						: m.access_read_with_connector()}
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
			<a href={CONNECTOR_STORE_URL} target="_blank" rel="noopener noreferrer" class="pill-btn self-center">
				{connector ? m.access_connector_update_btn() : m.access_connector_install_btn()}
			</a>
		{/if}
	</section>
{/snippet}

{#snippet sessionBlock()}
	<div class="border-t border-border/60 pt-4">
		{#if sessionShown || !showSteps}
			<form
				onsubmit={(e) => void readCredential(e, 'session')}
				class="flex flex-col gap-3"
				aria-labelledby={CREDENTIAL_FORMS.session.headingId}
			>
				<h3 id={CREDENTIAL_FORMS.session.headingId} class="text-[15px] font-semibold">
					{m.access_session_heading()}
				</h3>
				{#if showSteps}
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
				{/if}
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

{#snippet apiKeyForm()}
	<form
		onsubmit={(e) => void readCredential(e, 'apiKey')}
		class="flex flex-col gap-4"
		aria-label={m.access_apikey_heading()}
	>
		{#if showSteps}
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
		{/if}
		{@render credentialInput('apiKey')}
	</form>
{/snippet}

{#snippet publicLibraryCheck()}
	<div class="flex flex-wrap items-center gap-3">
		<button
			type="button"
			onclick={() => void checkPublicLibrary()}
			disabled={checking}
			class="pill-btn is-sm"
		>
			{m.access_check_again()}
		</button>
		{#if ownRead && !checking && step === 'publicLibrary'}
			<p role="status" class="text-sm text-muted-foreground">
				{ownRead.hidden
					? m.access_public_library_hidden()
					: m.access_public_library_shown({ games: formatGameCount(ownRead.gameCount) })}
			</p>
		{/if}
	</div>
{/snippet}

{#snippet chooseStep()}
	{#if linked}
		{@render stepHeader(m.access_change_level())}
	{:else}
		<div class="flex flex-col gap-2 pr-8">
			<h2 class="text-lg font-semibold">{m.steam_connect_title()}</h2>
			<p class="text-sm text-muted-foreground">{m.access_intro()}</p>
		</div>
	{/if}

	<div class="flex flex-col">
		{@render option(m.account_level_session(), fullFacts(), () => goTo('full'))}
		{#if !linked}
			<div class="border-t border-border/60"></div>
			{@render option(m.account_level_public(), publicFacts(), signInInstead)}
		{/if}
	</div>

	{#if linked}
		<section
			class="flex flex-col gap-1 border-t border-border/60 pt-4"
			aria-labelledby="steam-access-complete"
		>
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

{#snippet syncHome()}
	<div class="flex flex-col gap-4 pr-8">
		<div class="flex flex-col gap-1">
			<h2 class="text-lg font-semibold">{m.access_sync_title()}</h2>
			<p class="text-sm text-muted-foreground">{steamAccessLevelLabel(level)}</p>
		</div>
		{@render accessStatus()}
	</div>

	<div class="flex flex-col gap-4 border-t border-border/60 pt-5">
		{#if level === 'session'}
			{@render connectorBlock()}
			{@render sessionBlock()}
		{:else if level === 'apiKey'}
			{@render apiKeyForm()}
		{:else}
			{@render publicLibraryCheck()}
		{/if}
	</div>

	{#if level !== 'session'}
		<div class="flex flex-col border-t border-border/60 pt-2">
			{@render option(m.access_change_level(), [], () => goTo('choose'))}
		</div>
	{/if}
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
	{:else}
		<div class="flex flex-col gap-6 p-5 sm:p-6">
			{#if step === 'full'}
				{@render stepHeader(m.account_level_session())}
				{@render connectorBlock()}
				{@render sessionBlock()}
			{:else if step === 'publicLibrary'}
				{@render stepHeader(m.access_public_library_heading())}
				{#if showSteps}
					{@render factList(libraryFacts())}
				{/if}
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
				{@render publicLibraryCheck()}
			{:else if step === 'apiKey'}
				{@render stepHeader(m.access_apikey_heading())}
				{@render apiKeyForm()}
			{:else if choosing}
				{@render chooseStep()}
			{:else}
				{@render syncHome()}
			{/if}

			{#if error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
			{:else if switchingAccount}
				<p role="status" class="px-1 text-sm text-muted-foreground">{m.access_confirm_switch_hint()}</p>
			{/if}

			{#if hasSteps || (access && step === 'home')}
				<div class="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
					{#if hasSteps}
						<span class="flex items-center gap-2.5 text-sm text-muted-foreground">
							<Switch checked={showSteps} label={m.access_show_steps()} onchange={toggleSteps} />
							<span aria-hidden="true">{m.access_show_steps()}</span>
						</span>
					{/if}
					{#if access && step === 'home'}
						<button
							type="button"
							onclick={() => void removeAccess()}
							disabled={reading}
							class="pill-btn is-sm is-danger is-ghost"
						>
							{m.access_forget_btn()}
						</button>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</Modal>
