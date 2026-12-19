<script lang="ts">
	import GuideLink from './GuideLink.svelte';
	import GuideShot from './GuideShot.svelte';

	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	QuickCoop sees the Steam games and friends that your Steam profile shows to everyone. While your
	game details are <strong class="hl">Private</strong> or <strong class="hl">Friends only</strong>,
	QuickCoop finds no Steam games for you.
</p>

<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		Open
		<a
			href="https://steamcommunity.com/my/edit/settings"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">your Steam privacy settings</a
		>, signed in to Steam. In the Steam app they are under your account name,
		<strong class="hl">Profile, Edit Profile, Privacy Settings</strong>.
	</li>
	<li>
		Set <strong class="hl">My profile</strong> to <strong class="hl">Public</strong>. Steam shows
		game details only as widely as the profile.
	</li>
	<li>Set <strong class="hl">Game details</strong> to <strong class="hl">Public</strong>.</li>
	<li>
		Set <strong class="hl">Friends list</strong> to <strong class="hl">Public</strong> to see your
		Steam friends on QuickCoop.
	</li>
	<li>Come back to QuickCoop and refresh. Steam can take a few minutes to apply the change.</li>
</ol>

<GuideShot
	src="/help/steam/privacy-settings.webp"
	alt="Steam privacy settings with the My profile, Game details and Friends List menus marked."
	width={978}
	height={605}
/>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Keep your profile private
</svelte:element>
<p>
	Give QuickCoop your own access to Steam instead, with
	<GuideLink topic="qcoop-connector">QCoop Connector</GuideLink>. Steam then shows QuickCoop your
	games and friends even while they are private.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	A friend's library is private
</svelte:element>
<p>
	Your friend changes the same settings in their own Steam account. Send them the link to this
	guide.
</p>
