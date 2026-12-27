<script lang="ts">
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import {
		CONNECTOR_STORE_URL,
		detectConnector,
		type ConnectorFeature,
		type ConnectorInfo
	} from '$lib/qcoop-connector';
	import AccessFacts, { type Fact } from './AccessFacts.svelte';

	let {
		feature,
		facts,
		label,
		disabled,
		ready = $bindable(false),
		onread
	}: {
		/** What the extension must announce to be used here. */
		feature: ConnectorFeature;
		/** What to know about this option; empty hides them. */
		facts: Fact[];
		label: string;
		disabled: boolean;
		/** Whether the installed extension can be used. */
		ready?: boolean;
		onread: () => void;
	} = $props();

	/** Undefined while the extension has not answered. */
	let connector = $state<ConnectorInfo | null | undefined>(undefined);

	function findConnector() {
		if (ready) return;
		void detectConnector().then((found) => {
			connector = found;
			ready = Boolean(found?.features.includes(feature));
		});
	}

	$effect(findConnector);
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
		<p class="text-sm text-muted-foreground">{m.access_connector_searching()}</p>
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
