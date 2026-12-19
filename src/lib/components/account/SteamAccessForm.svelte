<script lang="ts">
	import { ChevronDown } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { CONNECTOR_STORE_URL, detectConnector, type ConnectorInfo } from '$lib/qcoop-connector';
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
		<h3 id="steam-access-connector" class="text-[15px] font-semibold">With QCoop Connector</h3>
		{#if connector === undefined}
			<p class="text-sm text-muted-foreground">Looking for QCoop Connector in this browser…</p>
		{:else if connectorReads}
			<p class="text-sm text-muted-foreground">
				Uses the <strong class="hl">Steam session already open in this browser</strong>, with no key to
				copy. QuickCoop
				<strong class="hl-safe">uses it once to read your account and does not keep it</strong>.
			</p>
			<button
				type="button"
				onclick={readWithConnector}
				disabled={steamAccessStore.reading}
				class="h-11 shrink-0 cursor-pointer self-center rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
			>
				{steamAccessStore.reading ? 'Reading from Steam…' : 'Read with QCoop Connector'}
			</button>
		{:else}
			<p class="text-sm text-muted-foreground">
				{#if connector}
					Your QCoop Connector is out of date. <strong class="hl">Update it</strong>, then come back
					to this window.
				{:else}
					Install the <strong class="hl">QCoop Connector</strong> browser extension, then come back
					to this window.
				{/if}
				<HelpLink topic="qcoop-connector" />
			</p>
			<a
				href={CONNECTOR_STORE_URL}
				target="_blank"
				rel="noopener noreferrer"
				class="pill-btn self-center"
			>
				{connector ? 'Update QCoop Connector' : 'Install QCoop Connector'}
			</a>
		{/if}
	</section>

	{#if shown === 'session'}
		<form onsubmit={readSession} class="flex flex-col gap-4" aria-labelledby="steam-access-session">
			<h3 id="steam-access-session" class="text-[15px] font-semibold">With your Steam session key</h3>
			<p class="text-sm text-muted-foreground">
				For when the extension is not an option. This key
				<strong class="hl-caution">gives access to your Steam account for about a day</strong>.
				QuickCoop
				<strong class="hl-safe">uses it once to read your account and does not keep it</strong>.
			</p>
			<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
				<li>
					Open
					<a
						href={STEAM_STORE}
						target="_blank"
						rel="noopener noreferrer"
						class="text-foreground underline underline-offset-2 hover:text-secondary"
						>the Steam store</a
					>
					in this browser, signed in to your Steam account.
				</li>
				<li>
					Press <strong class="hl">F12</strong>, then open
					<strong class="hl">Application, Cookies, store.steampowered.com</strong>.
					<HelpLink topic="session-key" />
				</li>
				<li>Copy the value of <strong class="hl">steamLoginSecure</strong>.</li>
			</ol>
			<div class="flex flex-col gap-3 sm:flex-row">
				<input
					type="password"
					bind:value={sessionKey}
					autocomplete="off"
					spellcheck="false"
					aria-label="steamLoginSecure value"
					placeholder="Paste the steamLoginSecure value"
					class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				<button
					type="submit"
					disabled={!sessionKey.trim() || steamAccessStore.reading}
					class="pill-btn h-11 shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{steamAccessStore.reading ? 'Reading…' : 'Read account'}
				</button>
			</div>
		</form>
	{:else if shown === 'apiKey'}
		<form onsubmit={readApiKey} class="flex flex-col gap-4" aria-labelledby="steam-access-api-key">
			<h3 id="steam-access-api-key" class="text-[15px] font-semibold">With your Steam Web API key</h3>
			<p class="text-sm text-muted-foreground">
				Reads your games and friends, <strong class="hl">not your Steam family</strong>. The key
				<strong class="hl-caution">works until you revoke it on Steam</strong>. QuickCoop
				<strong class="hl-safe">uses it once and does not keep it</strong>.
			</p>
			<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
				<li>
					Open
					<a
						href={STEAM_API_KEY_PAGE}
						target="_blank"
						rel="noopener noreferrer"
						class="text-foreground underline underline-offset-2 hover:text-secondary"
						>Steam's Web API key page</a
					>, signed in to your Steam account. Steam gives keys only to accounts that have spent at
					least USD 5 and use Steam Guard Mobile Authenticator.
					<HelpLink topic="web-api-key" />
				</li>
				<li>Enter any domain name, for instance <strong class="hl">quickcoop.me</strong>.</li>
				<li>Copy the <strong class="hl">Key</strong>.</li>
			</ol>
			<div class="flex flex-col gap-3 sm:flex-row">
				<input
					type="password"
					bind:value={apiKey}
					autocomplete="off"
					spellcheck="false"
					aria-label="Steam Web API key"
					placeholder="Paste your Steam Web API key"
					class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				<button
					type="submit"
					disabled={!apiKey.trim() || steamAccessStore.reading}
					class="pill-btn h-11 shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{steamAccessStore.reading ? 'Reading…' : 'Read account'}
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
			Use your Steam session key instead (advanced)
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
			Use a Steam Web API key instead (advanced)
		</button>
	{/if}

	{#if steamAccessStore.error}
		<p role="alert" class="px-1 text-[13px] text-red-300">{steamAccessStore.error}</p>
	{/if}
</div>
