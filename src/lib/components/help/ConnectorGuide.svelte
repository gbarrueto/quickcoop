<script lang="ts">
	import { CONNECTOR_STORE_URL } from '$lib/qcoop-connector';
	import GuideLink from './GuideLink.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	QCoop Connector is a browser extension. It reads your Steam account with the Steam session already
	open in your browser, so there is no key to copy. QuickCoop
	<strong class="hl-safe">uses that session once and does not keep it</strong>.
</p>

<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		Install
		<a href={CONNECTOR_STORE_URL} target="_blank" rel="noopener noreferrer" class="text-link"
			>QCoop Connector from the Chrome Web Store</a
		>. It works in Chrome, Edge, Brave and other browsers built on Chrome. It is
		<strong class="hl">not available for Firefox or Safari</strong>.
	</li>
	<li>
		Sign in to
		<a
			href="https://store.steampowered.com/login/"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">the Steam store</a
		>
		in the same browser, with the Steam account you use on QuickCoop.
	</li>
	<li>
		Come back to the QuickCoop tab and choose <strong class="hl">Read with QCoop Connector</strong>.
	</li>
</ol>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	What it can reach
</svelte:element>
<p>
	The browser asks you to allow it to read Epic Games, the Steam store and QuickCoop. It gives
	QuickCoop your Steam session only when you ask for a read. Once you link a Steam account to
	QuickCoop, it gives the session only for that account.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	QuickCoop says it is out of date
</svelte:element>
<p>
	The browser updates extensions on its own within a few hours. To update it now, open
	<strong class="hl">chrome://extensions</strong>, turn on <strong class="hl">Developer mode</strong>
	and choose <strong class="hl">Update</strong>.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Without the extension
</svelte:element>
<p>
	Paste your <GuideLink topic="session-key">Steam session key</GuideLink> or a
	<GuideLink topic="web-api-key">Steam Web API key</GuideLink> instead.
</p>
