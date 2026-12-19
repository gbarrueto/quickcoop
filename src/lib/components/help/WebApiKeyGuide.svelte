<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import GuideShot from './GuideShot.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();

	const API_KEY_PAGE = 'https://steamcommunity.com/dev/apikey';
</script>

<p>
	{m.guide_apikey_intro_prefix()}
	<strong class="hl">{m.guide_apikey_intro_hl1()}</strong>{m.access_apikey_desc_mid1()}
	<strong class="hl-caution">{m.access_apikey_desc_hl2()}</strong>{m.access_apikey_desc_mid2()}
	<strong class="hl-safe">{m.access_apikey_desc_hl3()}</strong>.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_apikey_req_title()}
</svelte:element>
<ul class="flex list-disc flex-col gap-2 pl-5">
	<li>{m.guide_apikey_req_spend()}</li>
	<li>
		<strong class="hl">{m.guide_apikey_req_guard_hl()}</strong>
		{m.guide_apikey_req_guard_suffix()}
	</li>
</ul>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_apikey_get_title()}
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		{m.access_session_step1_prefix()}
		<a href={API_KEY_PAGE} target="_blank" rel="noopener noreferrer" class="text-link"
			>{m.access_apikey_step1_link()}</a
		>{m.guide_session_step1_suffix()}
	</li>
	<li>{m.guide_apikey_step2({ domain: 'quickcoop.me', register: 'Register' })}</li>
	<li>{m.guide_apikey_step3()}</li>
	<li>{m.guide_apikey_step4({ key: 'Key' })}</li>
</ol>

<GuideShot
	src="/help/steam/web-api-key.webp"
	alt={m.guide_apikey_shot_alt()}
	width={958}
	height={290}
/>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_apikey_revoke_title()}
</svelte:element>
<p>
	{m.guide_apikey_revoke_body({ revoke: 'Revoke my Steam Web API Key' })}
</p>
