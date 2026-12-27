<script lang="ts" module>
	import type { ConnectorInfo } from '$lib/qcoop-connector';

	/** The last answer, so a dialog opened again does not start by searching. */
	let lastFound: ConnectorInfo | null | undefined;
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import Loader2 from '@lucide/svelte/icons/loader-circle';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import {
		CONNECTOR_STORE_URL,
		detectConnector,
		type ConnectorFeature
	} from '$lib/qcoop-connector';
	import AccessFacts, { type Fact } from './AccessFacts.svelte';

	let {
		feature,
		facts,
		label,
		disabled,
		ready = $bindable(),
		onread
	}: {
		/** What the extension must announce to be used here. */
		feature: ConnectorFeature;
		/** What to know about this option; empty hides them. */
		facts: Fact[];
		label: string;
		disabled: boolean;
		/** Whether the installed extension can be used; undefined while that is not known. */
		ready?: boolean | undefined;
		onread: () => void;
	} = $props();

	/** Undefined while the extension has not answered. */
	let connector = $state(lastFound);

	function show(found: ConnectorInfo | null) {
		lastFound = found;
		connector = found;
		ready = Boolean(found?.features.includes(feature));
	}

	function findConnector() {
		// An extension that answered stays until the page reloads.
		if (ready) return;
		void detectConnector().then(show);
	}

	// Before the first paint, so a known answer never shows as a search.
	$effect.pre(() =>
		untrack(() => {
			if (lastFound !== undefined) show(lastFound);
			findConnector();
		})
	);
</script>

<svelte:window onfocus={findConnector} />

<section class="flex flex-col gap-3" aria-labelledby="connector-option">
	<h3 id="connector-option" class="text-[15px] font-semibold">
		{m.access_connector_heading()}
	</h3>
	{#if facts.length > 0}
		<AccessFacts {facts} />
	{/if}
	{#if connector === undefined}
		<!-- As tall as the button that takes its place when the extension answers. -->
		<p
			role="status"
			class="flex h-11 items-center justify-center gap-2 text-sm text-muted-foreground"
		>
			<Loader2 class="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
			{m.access_connector_searching()}
		</p>
	{:else if ready}
		<button type="button" onclick={() => onread()} {disabled} class="pill-btn is-accent self-center">
			{label}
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
