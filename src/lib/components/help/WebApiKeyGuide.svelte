<script lang="ts">
	import GuideShot from './GuideShot.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();

	const API_KEY_PAGE = 'https://steamcommunity.com/dev/apikey';
</script>

<p>
	A Web API key lets QuickCoop read your games and friends list the way your own Steam account sees
	them. It does <strong class="hl">not read your Steam family</strong>. The key
	<strong class="hl-caution">works until you revoke it on Steam</strong>. QuickCoop
	<strong class="hl-safe">uses it once and does not keep it</strong>.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	What Steam asks for
</svelte:element>
<ul class="flex list-disc flex-col gap-2 pl-5">
	<li>An account that has spent at least USD 5 on Steam.</li>
	<li>
		<strong class="hl">Steam Guard Mobile Authenticator</strong> turned on in the Steam app on your
		phone.
	</li>
</ul>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Get the key
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		Open
		<a href={API_KEY_PAGE} target="_blank" rel="noopener noreferrer" class="text-link"
			>Steam's Web API key page</a
		>, signed in to your Steam account.
	</li>
	<li>
		Enter any domain name, for instance <strong class="hl">quickcoop.me</strong>, accept the terms
		and choose <strong class="hl">Register</strong>.
	</li>
	<li>Approve the confirmation in the Steam app on your phone.</li>
	<li>Copy the <strong class="hl">Key</strong> and paste it into QuickCoop.</li>
</ol>

<GuideShot
	src="/help/steam/web-api-key.webp"
	alt="Steam's Web API key page with a registered key, its domain name and the Revoke My Steam Web API Key button."
	width={958}
	height={290}
/>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Revoke the key
</svelte:element>
<p>
	On the same page, choose <strong class="hl">Revoke my Steam Web API Key</strong>. The games
	QuickCoop already read stay until you read again or remove them.
</p>
