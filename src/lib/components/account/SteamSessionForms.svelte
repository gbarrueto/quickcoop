<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Monitor from '@lucide/svelte/icons/monitor';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { isHandheld } from '$lib/device';
	import * as m from '$lib/paraglide/messages.js';
	import { CONNECTOR_STORE_URL, detectConnector, type ConnectorInfo } from '$lib/qcoop-connector';
	import { STEAM_STORE_URL, type SteamReadInput } from '$lib/steam-session';
	import AccessFacts, { type Fact } from './AccessFacts.svelte';

	let {
		syncing,
		showSteps,
		reading,
		onread
	}: {
		/** The account is already connected and this reads it again. */
		syncing: boolean;
		showSteps: boolean;
		/** Where the read in progress takes the session from. */
		reading: 'connector' | 'session' | null;
		onread: (input: SteamReadInput) => Promise<void>;
	} = $props();

	let connector = $state<ConnectorInfo | null | undefined>(undefined);
	let connectorReads = $derived(Boolean(connector?.features.includes('steam-access')));
	let sessionShown = $state(false);
	let credential = $state('');

	function findConnector() {
		if (!connectorReads) void detectConnector().then((c) => (connector = c));
	}

	$effect(() => {
		void detectConnector().then((c) => (connector = c));
	});

	async function readSession(event: SubmitEvent) {
		event.preventDefault();
		const value = credential.trim();
		if (!value) return;
		await onread({ sessionKey: value });
		credential = '';
	}

	const connectorFacts: Fact[] = [
		{ kind: 'yes', text: m.access_fact_connector_session() },
		{ kind: 'yes', text: m.access_fact_used_once() }
	];
	const sessionFacts: Fact[] = [
		{ kind: 'caution', text: m.access_fact_session_day() },
		{ kind: 'yes', text: m.access_fact_used_once() }
	];
</script>

<svelte:window onfocus={findConnector} />

{#if isHandheld}
	<p class="flex items-start gap-3 text-sm text-muted-foreground">
		<Monitor class="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
		{m.access_pc_only()}
	</p>
{:else}
	<section class="flex flex-col gap-3" aria-labelledby="steam-access-connector">
		<h3 id="steam-access-connector" class="text-[15px] font-semibold">
			{m.access_connector_heading()}
		</h3>
		{#if showSteps}
			<AccessFacts facts={connectorFacts} />
		{/if}
		{#if connector === undefined}
			<p class="text-sm text-muted-foreground">{m.access_connector_searching()}</p>
		{:else if connectorReads}
			<button
				type="button"
				onclick={() => void onread('connector')}
				disabled={reading !== null}
				class="pill-btn is-accent self-center"
			>
				{reading === 'connector'
					? m.access_reading_steam()
					: syncing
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
					<AccessFacts facts={sessionFacts} />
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
{/if}
