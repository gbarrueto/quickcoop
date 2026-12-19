<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { CONNECTOR_STORE_URL } from '$lib/qcoop-connector';
	import GuideLink from './GuideLink.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	{m.guide_conn_intro_prefix()}
	<strong class="hl-safe">{m.guide_conn_intro_hl()}</strong>.
</p>

<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		{m.guide_conn_step1_action()}
		<a href={CONNECTOR_STORE_URL} target="_blank" rel="noopener noreferrer" class="text-link"
			>{m.guide_conn_step1_link()}</a
		>{m.guide_conn_step1_mid()}
		<strong class="hl">{m.guide_conn_step1_hl()}</strong>.
	</li>
	<li>
		{m.guide_conn_step2_prefix()}
		<a
			href="https://store.steampowered.com/login/"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">{m.access_session_step1_link()}</a
		>
		{m.guide_conn_step2_suffix()}
	</li>
	<li>
		{m.guide_conn_step3_prefix()}
		<strong class="hl">{m.access_read_with_connector()}</strong>{m.guide_conn_step3_suffix()}
	</li>
</ol>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_conn_reach_title()}
</svelte:element>
<p>
	{m.guide_conn_reach_body()}
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_conn_outdated_title()}
</svelte:element>
<p>
	{m.guide_conn_outdated_prefix()}
	<strong class="hl">chrome://extensions</strong>{m.guide_conn_outdated_mid1()}
	<strong class="hl">{m.guide_conn_dev_mode()}</strong>
	{m.guide_conn_outdated_mid2()}
	<strong class="hl">{m.common_update()}</strong>{m.guide_conn_outdated_suffix()}
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_conn_without_title()}
</svelte:element>
<p>
	{m.guide_conn_without_prefix()}
	<GuideLink topic="session-key">{m.help_guide_session_title()}</GuideLink>
	{m.guide_conn_without_mid()}
	<GuideLink topic="web-api-key">{m.help_guide_apikey_title()}</GuideLink>
	{m.guide_conn_without_suffix()}
</p>
