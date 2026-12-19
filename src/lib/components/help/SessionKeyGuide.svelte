<script lang="ts">
	let { level }: { level: 'h2' | 'h3' } = $props();
</script>

<p>
	<strong class="hl">steamLoginSecure</strong> is the value that keeps you signed in to the Steam
	store. Whoever has it
	<strong class="hl-caution">can use your Steam account for about a day</strong>, so paste it only
	into QuickCoop's Steam access dialog. QuickCoop
	<strong class="hl-safe">uses it once to read your account and does not keep it</strong>.
</p>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Chrome, Edge and Brave
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>
		Open
		<a
			href="https://store.steampowered.com"
			target="_blank"
			rel="noopener noreferrer"
			class="text-link">the Steam store</a
		>, signed in to your Steam account.
	</li>
	<li>
		Press <strong class="hl">F12</strong> to open the developer tools. On a Mac, press
		<strong class="hl">Cmd+Option+I</strong>.
	</li>
	<li>
		Open the <strong class="hl">Application</strong> tab. If you do not see it, it is behind the
		<strong class="hl">&raquo;</strong> button.
	</li>
	<li>
		In the side list, open <strong class="hl">Cookies</strong>, then
		<strong class="hl">https://store.steampowered.com</strong>.
	</li>
	<li>
		Find the <strong class="hl">steamLoginSecure</strong> row, double-click its
		<strong class="hl">Value</strong> and copy it.
	</li>
</ol>

<svelte:element this={level} class="pt-2 text-[15px] font-semibold text-foreground">
	Firefox
</svelte:element>
<ol class="flex list-decimal flex-col gap-2 pl-5">
	<li>Open the Steam store, signed in to your Steam account.</li>
	<li>
		Press <strong class="hl">F12</strong> and open the <strong class="hl">Storage</strong> tab.
	</li>
	<li>
		Open <strong class="hl">Cookies</strong>, then
		<strong class="hl">https://store.steampowered.com</strong>.
	</li>
	<li>
		Find the <strong class="hl">steamLoginSecure</strong> row, double-click its
		<strong class="hl">Value</strong> and copy it.
	</li>
</ol>
