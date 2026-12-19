<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import GuideLink from './GuideLink.svelte';
	import GuideShot from './GuideShot.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	{m.guide_privacy_intro_prefix()}
	<strong class="hl">{m.guide_privacy_private_hl()}</strong>
	{m.guide_privacy_or()}
	<strong class="hl">{m.guide_privacy_friends_only_hl()}</strong>{m.guide_privacy_intro_suffix()}
</p>

<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		{m.access_session_step1_prefix()}
		<a
			href="https://steamcommunity.com/my/edit/settings"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">{m.guide_privacy_step1_link()}</a
		>{m.guide_privacy_step1_mid()}
		<strong class="hl">{m.guide_privacy_step1_path()}</strong>.
	</li>
	<li>
		{m.guide_privacy_set_to({
			item: m.guide_privacy_my_profile(),
			value: m.notice_steam_private_hl2()
		})}{m.guide_privacy_step2_suffix()}
	</li>
	<li>
		{m.guide_privacy_set_to({
			item: m.notice_steam_private_hl1(),
			value: m.notice_steam_private_hl2()
		})}{m.guide_privacy_step3_suffix()}
	</li>
	<li>
		{m.guide_privacy_set_to({
			item: m.guide_privacy_friends_list(),
			value: m.notice_steam_private_hl2()
		})}
		{m.guide_privacy_step4_suffix()}
	</li>
	<li>{m.guide_privacy_step5()}</li>
</ol>

<GuideShot
	src="/help/steam/privacy-settings.webp"
	alt={m.guide_privacy_shot_alt()}
	width={978}
	height={605}
/>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_privacy_keep_title()}
</svelte:element>
<p>
	{m.guide_privacy_keep_prefix()}
	<GuideLink topic="qcoop-connector">QCoop Connector</GuideLink>{m.guide_privacy_keep_suffix()}
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	{m.guide_privacy_friend_title()}
</svelte:element>
<p>
	{m.guide_privacy_friend_body()}
</p>
