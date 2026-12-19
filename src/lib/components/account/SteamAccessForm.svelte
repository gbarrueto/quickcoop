<script lang="ts">
	import { ChevronDown } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { CONNECTOR_STORE_URL, detectConnector, type ConnectorInfo } from '$lib/qcoop-connector';
	import * as m from '$lib/paraglide/messages.js';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';

	let {
		onRead,
		withApiKey = true
	}: {
		/** Called after a read Steam answered. */
		onRead?: () => void;
		/** A Web API key cannot read the Steam family, so a family import leaves it out. */
		withApiKey?: boolean;
	} = $props();

	const STEAM_STORE = 'https://store.steampowered.com';
	const STEAM_API_KEY_PAGE = 'https://steamcommunity.com/dev/apikey';

	/** QCoop Connector in this browser: undefined while looking for it, null when it is missing. */
	let connector = $state<ConnectorInfo | null | undefined>(undefined);
	let connectorReads = $derived(!!connector?.features.includes('steam-access'));
	/** The pasted routes stay folded away: they are the alternatives to the extension. */
	let shown = $state<'none' | 'session' | 'apiKey'>('none');
	let sessionKey = $state('');
	let apiKey = $state('');

	async function findConnector() {
		connector = await detectConnector();
	}

	// Look again when the player comes back to this window, for instance after installing it.
	$effect(() => {
		void findConnector();
		const onFocus = () => {
			if (!connectorReads) void findConnector();
		};
		window.addEventListener('focus', onFocus);
		return () => window.removeEventListener('focus', onFocus);
	});

	async function readWithConnector() {
		if (await steamAccessStore.readWithConnector()) onRead?.();
	}

	async function readSession(event: SubmitEvent) {
		event.preventDefault();
		const value = sessionKey.trim();
		if (!value) return;
		const ok = await steamAccessStore.read({ sessionKey: value });
		// The key is only needed for that one request.
		sessionKey = '';
		if (ok) onRead?.();
	}

	async function readApiKey(event: SubmitEvent) {
		event.preventDefault();
		const value = apiKey.trim();
		if (!value) return;
		const ok = await steamAccessStore.read({ apiKey: value });
		apiKey = '';
		if (ok) onRead?.();
	}
</script>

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
				disabled={steamAccessStore.reading}
				class="h-11 shrink-0 cursor-pointer self-center rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
			>
				{steamAccessStore.reading ? m.access_reading_steam() : m.access_read_with_connector()}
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
		<form onsubmit={readSession} class="flex flex-col gap-4" aria-labelledby="steam-access-session">
			<h3 id="steam-access-session" class="text-[15px] font-semibold">
				{m.access_session_heading()}
			</h3>
			<p class="text-sm text-muted-foreground">
				{m.access_session_desc_prefix()}
				<strong class="hl-caution">{m.access_session_desc_hl1()}</strong>{m.access_session_desc_mid()}
				<strong class="hl-safe">{m.access_connector_desc_hl2()}</strong>.
			</p>
			<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
				<li>
					{m.access_session_step1_prefix()}
					<a
						href={STEAM_STORE}
						target="_blank"
						rel="noopener noreferrer"
						class="text-foreground underline underline-offset-2 hover:text-secondary"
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
			<div class="flex flex-col gap-3 sm:flex-row">
				<input
					type="password"
					bind:value={sessionKey}
					autocomplete="off"
					spellcheck="false"
					aria-label={m.access_session_input_aria()}
					placeholder={m.access_session_input_placeholder()}
					class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				<button
					type="submit"
					disabled={!sessionKey.trim() || steamAccessStore.reading}
					class="pill-btn h-11 shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{steamAccessStore.reading ? m.access_reading() : m.access_read_account()}
				</button>
			</div>
		</form>
	{:else if shown === 'apiKey'}
		<form onsubmit={readApiKey} class="flex flex-col gap-4" aria-labelledby="steam-access-api-key">
			<h3 id="steam-access-api-key" class="text-[15px] font-semibold">
				{m.access_apikey_heading()}
			</h3>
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
						href={STEAM_API_KEY_PAGE}
						target="_blank"
						rel="noopener noreferrer"
						class="text-foreground underline underline-offset-2 hover:text-secondary"
						>{m.access_apikey_step1_link()}</a
					>{m.access_apikey_step1_suffix()}
					<HelpLink topic="web-api-key" />
				</li>
				<li>
					{m.access_apikey_step2_prefix()}
					<strong class="hl">quickcoop.me</strong>{m.access_apikey_step2_suffix()}
				</li>
				<li>{m.access_apikey_step3_text({ key: 'Key' })}</li>
			</ol>
			<div class="flex flex-col gap-3 sm:flex-row">
				<input
					type="password"
					bind:value={apiKey}
					autocomplete="off"
					spellcheck="false"
					aria-label={m.access_apikey_input_aria()}
					placeholder={m.access_apikey_input_placeholder()}
					class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				<button
					type="submit"
					disabled={!apiKey.trim() || steamAccessStore.reading}
					class="pill-btn h-11 shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{steamAccessStore.reading ? m.access_reading() : m.access_read_account()}
				</button>
			</div>
		</form>
	{/if}

	{#if shown !== 'session'}
		<button
			type="button"
			onclick={() => (shown = 'session')}
			aria-expanded="false"
			class="pill-btn is-sm is-ghost gap-1.5 self-start"
		>
			<ChevronDown class="h-3.5 w-3.5" />
			{m.access_use_session_btn()}
		</button>
	{/if}
	{#if withApiKey && shown !== 'apiKey'}
		<button
			type="button"
			onclick={() => (shown = 'apiKey')}
			aria-expanded="false"
			class="pill-btn is-sm is-ghost gap-1.5 self-start"
		>
			<ChevronDown class="h-3.5 w-3.5" />
			{m.access_use_apikey_btn()}
		</button>
	{/if}

	{#if steamAccessStore.error}
		<p role="alert" class="px-1 text-[13px] text-red-300">{steamAccessStore.error}</p>
	{/if}
</div>
