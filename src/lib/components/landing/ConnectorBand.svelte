<script lang="ts">
	import { onMount } from 'svelte';
	import CircleCheckBig from '@lucide/svelte/icons/circle-check-big';
	import AccessFacts from '$lib/components/account/AccessFacts.svelte';
	import { isHandheld } from '$lib/device';
	import ConnectorFlow from '$lib/components/landing/ConnectorFlow.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { CONNECTOR_STORE_URL, detectConnector } from '$lib/qcoop-connector';

	/** The stores the extension reads. */
	const CONNECTOR_STORES = [STORES.steam, STORES.epic];

	/** Known only in the browser, so the server and the first paint show the install button. */
	let device = $state<'unknown' | 'installed' | 'handheld'>('unknown');

	onMount(async () => {
		if (isHandheld) device = 'handheld';
		else if (await detectConnector()) device = 'installed';
	});
</script>

<section
	aria-labelledby="connector-title"
	class="mx-auto grid max-w-4xl overflow-hidden rounded-3xl bg-surface-raised shadow-panel md:grid-cols-2"
>
	<div class="brand-band flex items-center justify-center px-4 py-10 max-md:border-b-3 md:border-r-3 md:border-b-0 md:border-secondary">
		<ConnectorFlow stores={CONNECTOR_STORES} />
	</div>

	<div class="honeycomb flex flex-col gap-5 p-6 sm:p-8">
		<div class="flex flex-col gap-1.5">
			<h2 id="connector-title" class="text-2xl font-bold tracking-tight">QCoop Connector</h2>
			<p class="text-sm text-muted-foreground">{m.landing_connector_desc()}</p>
		</div>
		<AccessFacts
			facts={[
				{ kind: 'yes', text: m.landing_connector_asked() },
				{ kind: 'yes', text: m.landing_connector_stores_nothing() },
				{ kind: 'caution', text: m.landing_connector_cookies() },
				{ kind: 'caution', text: m.landing_connector_tabs() }
			]}
		/>
		<div class="flex flex-wrap items-center gap-x-5 gap-y-3">
			{#if device === 'installed'}
				<span class="reveal inline-flex items-center gap-2 text-sm font-medium text-[oklch(83%_0.1_165)]">
					<CircleCheckBig class="h-4.5 w-4.5" aria-hidden="true" />
					{m.landing_connector_installed()}
				</span>
			{:else if device === 'handheld'}
				<span class="text-sm font-medium">{m.access_fact_full_needs_pc()}</span>
			{:else}
				<a href={CONNECTOR_STORE_URL} target="_blank" rel="noopener noreferrer" class="pill-btn is-accent">
					{m.access_connector_install_btn()}
				</a>
			{/if}
			<a href="/privacy#connector" class="text-link text-sm">{m.footer_privacy()}</a>
		</div>
	</div>
</section>
