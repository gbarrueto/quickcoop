<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';

	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	<strong class="hl">steamLoginSecure</strong>
	{m.guide_session_intro_mid1()}
	<strong class="hl-caution">{m.guide_session_intro_caution()}</strong>{m.guide_session_intro_mid2()}
	<strong class="hl-safe">{m.access_connector_desc_hl2()}</strong>.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_session_chrome_heading()}
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		{m.access_session_step1_prefix()}
		<a
			href="https://store.steampowered.com"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">{m.access_session_step1_link()}</a
		>{m.guide_session_step1_suffix()}
	</li>
	<li>{m.guide_session_step2_chrome({ f12: 'F12', mac: 'Cmd+Option+I' })}</li>
	<li>{m.guide_session_step3_chrome({ tab: 'Application', more: '»' })}</li>
	<li>
		{m.guide_session_step4_chrome({ cookies: 'Cookies', origin: 'https://store.steampowered.com' })}
	</li>
	<li>{m.guide_session_step5({ name: 'steamLoginSecure', value: 'Value' })}</li>
</ol>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Firefox
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>{m.guide_session_firefox_step1()}</li>
	<li>{m.guide_session_firefox_step2({ f12: 'F12', tab: 'Storage' })}</li>
	<li>
		{m.guide_session_firefox_step3({ cookies: 'Cookies', origin: 'https://store.steampowered.com' })}
	</li>
	<li>{m.guide_session_step5({ name: 'steamLoginSecure', value: 'Value' })}</li>
</ol>
