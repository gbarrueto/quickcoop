<script lang="ts">
	import { untrack } from 'svelte';
	import {
		ArrowLeft,
		Check,
		ChevronDown,
		ChevronRight,
		CircleAlert,
		CircleCheckBig,
		Gamepad2,
		RefreshCw,
		Trash2,
		Unplug,
		Users,
		X
	} from '@lucide/svelte';
	import AccessTrack, { node } from '$lib/components/account/AccessTrack.svelte';
	import SteamConnectChoice from '$lib/components/account/SteamConnectChoice.svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { getInitials } from '$lib/domain/friends';
	import { loadLocalState, saveLocalState } from '$lib/domain/local-state';
	import { formatDateTime, formatDayMonth, formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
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
	/** A rung of the access track: the level and what it adds. */
	type Rung = { level: 'public' | 'session'; label: () => string; adds: (() => string)[] };
	const RUNGS: Rung[] = [
		{ level: 'public', label: m.access_track_public, adds: [m.access_feature_public] },
		{
			level: 'session',
			label: m.access_track_full,
			adds: [m.access_feature_library, m.access_feature_friends_only, m.access_feature_family]
		}
	];
	/** `home` is the sync view once Steam is linked, and the choice of access before. */
	type Step = 'home' | 'full';

	let linkedBefore = $state(false);
	let done = $state(false);
	/** The action in progress: a read by its source, or forgetting the saved read. */
	let reading = $state<'connector' | 'session' | 'forget' | null>(null);
	let checking = $state(false);
	let actionError = $state<string | null>(null);
	let dismissedLoadErrorAt = $state(0);
	let lastRead = $state<Extract<SteamAccessReadResult, { ok: true }> | null>(null);
	let connector = $state<ConnectorInfo | null | undefined>(undefined);
	let connectorReads = $derived(Boolean(connector?.features.includes('steam-access')));
	let step = $state<Step>('home');
	let choice = $state<'public' | 'session'>('public');
	let disconnecting = $state(false);
	let sessionShown = $state(false);
	let credential = $state('');
	let toConfirm = $state<SteamAccountToConfirm | null>(null);
	let switchingAccount = $state(false);
	let showSteps = $state(true);
	let checkedPublic = $state(false);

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
		checkedPublic = false;
		step = 'home';
		choice = 'public';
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
	let rungIndex = $derived(Math.max(0, RUNGS.findIndex((rung) => rung.level === level)));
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
		sessionShown = false;
		credential = '';
		actionError = null;
	}

	function toggleSteps() {
		showSteps = !showSteps;
		saveLocalState({ showSteamSteps: showSteps });
	}

	async function runRead(input: Parameters<typeof readSteamAccess>[0], confirmed = false) {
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

	async function readSession(event: SubmitEvent) {
		event.preventDefault();
		const value = credential.trim();
		if (!value) return;
		await runRead({ sessionKey: value });
		credential = '';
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

	async function checkPublicLibrary() {
		if (!sessionStore.steamId) return;
		checking = true;
		await queryClient.invalidateQueries({ queryKey: queryKeys.steamLibrary(sessionStore.steamId) });
		checking = false;
		checkedPublic = true;
	}

	const libraryFacts = (): Fact[] => [
		{ kind: 'yes', text: m.access_fact_nothing_to_paste() },
		{ kind: 'no', text: m.access_fact_no_family_friends() }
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



{#snippet stepHeader(title: string)}
	<div class="flex items-center gap-2 pr-8">
		{#if step !== 'home'}
			<IconButton label={m.access_back()} icon={ArrowLeft} onclick={() => goTo('home')} />
		{/if}
		<h2 class="text-lg font-semibold">{title}</h2>
	</div>
{/snippet}

{#snippet credentialInput()}
	<div class="flex flex-col gap-3 sm:flex-row">
		<input
			type="password"
			bind:value={credential}
			autocomplete="off"
			spellcheck="false"
			aria-label={m.access_session_input_aria()}
			placeholder={m.access_session_input_placeholder()}
			class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
		/>
		<button type="submit" disabled={!credential.trim() || reading !== null} class="pill-btn h-11 shrink-0">
			{reading === 'session' ? m.access_reading() : m.access_read_account()}
		</button>
	</div>
{/snippet}

{#snippet stat(icon: typeof Gamepad2, value: string, label: string, title: string)}
	{@const Icon = icon}
	<div class="flex min-w-0 flex-col items-center gap-1 px-2 text-center" {title}>
		<Icon class="h-4 w-4 text-secondary" aria-hidden="true" />
		<span class="text-2xl leading-none font-semibold tracking-tight whitespace-nowrap tabular-nums">{value}</span>
		<span class="text-xs text-muted-foreground">{label}</span>
	</div>
{/snippet}

{#snippet accessStatus()}
	{#if status}
		<div
			class="grid auto-cols-fr grid-flow-col divide-x divide-border/60 rounded-2xl bg-background/50 py-4 shadow-inset-well"
		>
			{@render stat(
				Gamepad2,
				String(status.games),
				status.games === 1 ? m.access_stat_game() : m.access_stat_games(),
				formatGameCount(status.games)
			)}
			{#if status.friends !== null}
				{@render stat(
					Users,
					String(status.friends),
					status.friends === 1 ? m.access_stat_friend() : m.access_stat_friends(),
					status.friends === 1
						? m.library_friend_one()
						: m.library_friend_many({ count: status.friends })
				)}
			{/if}
			{@render stat(
				RefreshCw,
				formatDayMonth(status.at),
				m.access_stat_synced(),
				m.access_status_synced({ date: formatDateTime(status.at) })
			)}
		</div>
	{:else if ownRead?.hidden}
		<p class="rounded-2xl bg-background/50 px-4 py-3 text-sm shadow-inset-well {CAUTION_COLOR}">
			{m.account_steam_hidden()}
		</p>
	{/if}
{/snippet}

{#snippet rungBody(rung: Rung, index: number)}
	{@const reached = index <= rungIndex}
	{@render node(reached, index === rungIndex)}
	<span class="text-[13px] leading-tight font-semibold {reached ? 'text-foreground' : 'text-muted-foreground'}">
		{rung.label()}
	</span>
	<span class="flex flex-col gap-1">
		{#each rung.adds.filter((add) => !inBrowser || add !== m.access_feature_family) as add (add)}
			<span class="text-xs leading-snug {reached ? 'text-foreground/80' : 'text-muted-foreground/80'}">
				{add()}
			</span>
		{/each}
	</span>
	{#if !reached}
		<span class="mt-auto pt-1 text-xs font-medium text-secondary group-hover:underline">
			{m.access_track_how()}<ChevronRight
				class="-mt-0.5 inline h-3.5 w-3.5"
				aria-hidden="true"
			/>
		</span>
	{/if}
{/snippet}

{#snippet accessTrack()}
	<section class="flex flex-col gap-3" aria-labelledby="steam-access-track">
		<h3 id="steam-access-track" class="sr-only">{m.access_track_heading()}</h3>
		<AccessTrack steps={RUNGS.length} current={rungIndex}>
		<ol class="grid grid-cols-2">
			{#each RUNGS as rung, index (rung.level)}
				<li
					class="flex"
					aria-current={index === rungIndex ? 'step' : undefined}
				>
					{#if index <= rungIndex}
						<div class="flex w-full flex-col items-center gap-2 px-1 text-center">
							{@render rungBody(rung, index)}
						</div>
					{:else}
						<button
							type="button"
							onclick={() => goTo('full')}
							class="group flex w-full flex-col items-center gap-2 rounded-xl px-1 pb-2 text-center transition-colors hover:bg-white/5 focus-visible:bg-white/5"
						>
							{@render rungBody(rung, index)}
						</button>
					{/if}
				</li>
			{/each}
		</ol>
		</AccessTrack>
	</section>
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
				disabled={reading !== null}
				class="pill-btn is-accent self-center"
			>
				{reading === 'connector'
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
				onsubmit={(e) => void readSession(e)}
				class="flex flex-col gap-3"
				aria-labelledby="steam-access-session"
			>
				<h3 id="steam-access-session" class="text-[15px] font-semibold">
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
				{@render credentialInput()}
			</form>
		{:else}
			<button
				type="button"
				onclick={() => (sessionShown = true)}
				aria-expanded="false"
				class="pill-btn is-sm is-ghost h-auto min-h-8.5 max-w-full gap-1.5 py-1.5 text-left whitespace-normal"
			>
				<ChevronDown class="h-3.5 w-3.5 shrink-0" />
				{m.access_use_session_btn()}
			</button>
		{/if}
	</div>
{/snippet}

{#snippet publicLibrary()}
	<section class="flex flex-col gap-4" aria-labelledby="steam-access-public-library">
		<h3 id="steam-access-public-library" class="text-[15px] font-semibold">
			{m.access_public_library_heading()}
		</h3>
		{#if showSteps}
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
		{/if}
		<div class="flex flex-col items-center gap-3">
			<button
				type="button"
				onclick={() => void checkPublicLibrary()}
				disabled={checking}
				class="pill-btn is-accent gap-2"
			>
				<RefreshCw class="h-4 w-4 {checking ? 'animate-spin' : ''}" aria-hidden="true" />
				{m.access_check_again()}
			</button>
			{#if ownRead && !checking && checkedPublic}
				<p role="status" class="text-sm text-muted-foreground">
					{ownRead.hidden
						? m.access_public_library_hidden()
						: m.access_public_library_shown({ games: formatGameCount(ownRead.gameCount) })}
				</p>
			{/if}
		</div>
	</section>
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

	{@render accessStatus()}
	{@render accessTrack()}

	<div class="flex flex-col gap-4 border-t border-border/60 pt-5">
		{#if level === 'session'}
			{@render connectorBlock()}
			{@render sessionBlock()}
		{:else}
			{@render publicLibrary()}
		{/if}
	</div>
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
					disabled={reading !== null}
					class="pill-btn is-accent gap-2"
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
	{:else if choosing}
		<SteamConnectChoice bind:choice onfull={() => goTo('full')} />
	{:else}
		<div class="honeycomb flex flex-col gap-6 p-5 sm:p-6">
			{#if step === 'full'}
				{@render stepHeader(m.account_level_session())}
				{@render connectorBlock()}
				{@render sessionBlock()}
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

			<div class="flex items-center gap-1 border-t border-border/60 pt-4">
				<label class="flex flex-1 cursor-pointer items-center gap-2.5 text-sm text-muted-foreground">
					<Switch checked={showSteps} label={m.access_show_steps()} onchange={toggleSteps} />
					<span aria-hidden="true">{m.access_show_steps()}</span>
				</label>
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
