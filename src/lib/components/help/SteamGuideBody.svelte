<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { CONNECTOR_STORE_URL } from '$lib/qcoop-connector';
	import { steamGuidePath, type SteamGuideTopic } from './steam-guide-topics';

	let {
		topic,
		level,
		onNavigate
	}: {
		topic: SteamGuideTopic;
		level: 'h2' | 'h3';
		onNavigate?: (topic: SteamGuideTopic) => void;
	} = $props();
</script>

{#snippet heading(text: string)}
	<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
		{text}
	</svelte:element>
{/snippet}

{#snippet shot(src: string, alt: string, width: number, height: number)}
	<img
		{src}
		{alt}
		{width}
		{height}
		loading="lazy"
		decoding="async"
		class="h-auto w-full rounded-xl border border-border/70"
	/>
{/snippet}

{#snippet extLink(href: string, label: string)}
	<a {href} target="_blank" rel="noopener noreferrer" class="text-link">{label}</a>
{/snippet}

{#snippet guideLink(target: SteamGuideTopic, label: string)}
	{#if onNavigate}
		<button type="button" onclick={() => onNavigate(target)} class="text-link">{label}</button>
	{:else}
		<a href={steamGuidePath(target)} class="text-link">{label}</a>
	{/if}
{/snippet}

{#if topic === 'privacy'}
	<p>
		{m.guide_privacy_intro_prefix()}
		<strong class="hl">{m.guide_privacy_private_hl()}</strong>
		{m.guide_privacy_or()}
		<strong class="hl">{m.guide_privacy_friends_only_hl()}</strong>{m.guide_privacy_intro_suffix()}
	</p>
	<ol class="flex list-decimal flex-col gap-2 pl-5">
		<li>
			{m.access_session_step1_prefix()}
			{@render extLink(
				'https://steamcommunity.com/my/edit/settings',
				m.guide_privacy_step1_link()
			)}{m.guide_privacy_step1_mid()}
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
	{@render shot('/help/steam/privacy-settings.webp', m.guide_privacy_shot_alt(), 978, 605)}
	{@render heading(m.guide_privacy_keep_title())}
	<p>
		{m.guide_privacy_keep_prefix()}
		{@render guideLink('qcoop-connector', 'QCoop Connector')}{m.guide_privacy_keep_suffix()}
	</p>
	{@render heading(m.guide_privacy_friend_title())}
	<p>{m.guide_privacy_friend_body()}</p>
{:else if topic === 'qcoop-connector'}
	<p>
		{m.guide_conn_intro_prefix()}
		<strong class="hl-safe">{m.guide_conn_intro_hl()}</strong>.
	</p>
	<ol class="flex list-decimal flex-col gap-2 pl-5">
		<li>
			{m.guide_conn_step1_action()}
			{@render extLink(CONNECTOR_STORE_URL, m.guide_conn_step1_link())}{m.guide_conn_step1_mid()}
			<strong class="hl">{m.guide_conn_step1_hl()}</strong>.
		</li>
		<li>
			{m.guide_conn_step2_prefix()}
			{@render extLink('https://store.steampowered.com/login/', m.access_session_step1_link())}
			{m.guide_conn_step2_suffix()}
		</li>
		<li>
			{m.guide_conn_step3_prefix()}
			<strong class="hl">{m.access_read_with_connector()}</strong>{m.guide_conn_step3_suffix()}
		</li>
	</ol>
	{@render heading(m.guide_conn_reach_title())}
	<p>{m.guide_conn_reach_body()}</p>
	{@render heading(m.guide_conn_outdated_title())}
	<p>
		{m.guide_conn_outdated_prefix()}
		<strong class="hl">chrome://extensions</strong>{m.guide_conn_outdated_mid1()}
		<strong class="hl">{m.guide_conn_dev_mode()}</strong>
		{m.guide_conn_outdated_mid2()}
		<strong class="hl">{m.common_update()}</strong>{m.guide_conn_outdated_suffix()}
	</p>
	{@render heading(m.guide_conn_without_title())}
	<p>
		{m.guide_conn_without_prefix()}
		{@render guideLink('session-key', m.help_guide_session_title())}
		{m.guide_conn_without_mid()}
		{@render guideLink('web-api-key', m.help_guide_apikey_title())}
		{m.guide_conn_without_suffix()}
	</p>
{:else if topic === 'session-key'}
	<p>
		<strong class="hl">steamLoginSecure</strong>
		{m.guide_session_intro_mid1()}
		<strong class="hl-caution">{m.guide_session_intro_caution()}</strong>{m.guide_session_intro_mid2()}
		<strong class="hl-safe">{m.access_connector_desc_hl2()}</strong>.
	</p>
	{@render heading(m.guide_session_chrome_heading())}
	<ol class="flex list-decimal flex-col gap-2 pl-5">
		<li>
			{m.access_session_step1_prefix()}
			{@render extLink(
				'https://store.steampowered.com',
				m.access_session_step1_link()
			)}{m.guide_session_step1_suffix()}
		</li>
		<li>{m.guide_session_step2_chrome({ f12: 'F12', mac: 'Cmd+Option+I' })}</li>
		<li>{m.guide_session_step3_chrome({ tab: 'Application', more: '»' })}</li>
		<li>
			{m.guide_session_step4_chrome({
				cookies: 'Cookies',
				origin: 'https://store.steampowered.com'
			})}
		</li>
		<li>{m.guide_session_step5({ name: 'steamLoginSecure', value: 'Value' })}</li>
	</ol>
	{@render heading('Firefox')}
	<ol class="flex list-decimal flex-col gap-2 pl-5">
		<li>{m.guide_session_firefox_step1()}</li>
		<li>{m.guide_session_firefox_step2({ f12: 'F12', tab: 'Storage' })}</li>
		<li>
			{m.guide_session_firefox_step3({
				cookies: 'Cookies',
				origin: 'https://store.steampowered.com'
			})}
		</li>
		<li>{m.guide_session_step5({ name: 'steamLoginSecure', value: 'Value' })}</li>
	</ol>
{:else}
	<p>
		{m.guide_apikey_intro_prefix()}
		<strong class="hl">{m.guide_apikey_intro_hl1()}</strong>{m.access_apikey_desc_mid1()}
		<strong class="hl-caution">{m.access_apikey_desc_hl2()}</strong>{m.access_apikey_desc_mid2()}
		<strong class="hl-safe">{m.access_apikey_desc_hl3()}</strong>.
	</p>
	{@render heading(m.guide_apikey_req_title())}
	<ul class="flex list-disc flex-col gap-2 pl-5">
		<li>{m.guide_apikey_req_spend()}</li>
		<li>
			<strong class="hl">{m.guide_apikey_req_guard_hl()}</strong>
			{m.guide_apikey_req_guard_suffix()}
		</li>
	</ul>
	{@render heading(m.guide_apikey_get_title())}
	<ol class="flex list-decimal flex-col gap-2 pl-5">
		<li>
			{m.access_session_step1_prefix()}
			{@render extLink(
				'https://steamcommunity.com/dev/apikey',
				m.access_apikey_step1_link()
			)}{m.guide_session_step1_suffix()}
		</li>
		<li>{m.guide_apikey_step2({ domain: 'quickcoop.me', register: 'Register' })}</li>
		<li>{m.guide_apikey_step3()}</li>
		<li>{m.guide_apikey_step4({ key: 'Key' })}</li>
	</ol>
	{@render shot('/help/steam/web-api-key.webp', m.guide_apikey_shot_alt(), 958, 290)}
	{@render heading(m.guide_apikey_revoke_title())}
	<p>{m.guide_apikey_revoke_body({ revoke: 'Revoke my Steam Web API Key' })}</p>
{/if}
