<script lang="ts">
	let {
		extensionAvailable,
		libraryOnly = false
	}: {
		extensionAvailable: boolean;
		/** A second account: only its games are read, not its friends. */
		libraryOnly?: boolean;
	} = $props();

	let reads = $derived(libraryOnly ? 'library' : 'library and friends');
</script>

{#if extensionAvailable}
	<div
		class="space-y-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-xs text-emerald-300"
	>
		<p class="font-medium">Automatic mode (QCoop browser extension detected)</p>
		<ol class="list-inside list-decimal space-y-1 text-left">
			<li>Click "Sync with Epic" below</li>
			<li>Log in to your Epic account in the popup</li>
			<li>We capture the code and import your {reads} automatically</li>
		</ol>
	</div>
{:else}
	<div
		class="space-y-2 rounded-xl border border-sky-400/20 bg-sky-400/5 px-4 py-3 text-xs text-sky-200"
	>
		<p class="font-semibold">How it works:</p>
		<ol class="list-inside list-decimal space-y-1 text-left">
			<li>Click "Sync with Epic" below</li>
			<li>Log in to your Epic account in the popup</li>
			<li>
				You'll see a JSON response containing your
				<code class="rounded bg-black/30 px-1 text-xs">authorizationCode</code>
			</li>
			<li>Copy the code, close the popup, and paste it here</li>
		</ol>
	</div>
{/if}

<p class="text-xs text-muted-foreground">
	QCoop
	<strong class="hl-safe"
		>reads your Epic {reads} once and does not keep your Epic session signed in</strong
	>. New to Epic Games?
	<strong class="hl">Sign into the Epic Games Launcher once first</strong> so Epic accepts your
	account terms.
</p>
