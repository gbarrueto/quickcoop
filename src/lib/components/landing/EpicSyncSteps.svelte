<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';

	let {
		extensionAvailable,
		libraryOnly = false
	}: {
		extensionAvailable: boolean;
		/** A second account: only its games are read, not its friends. */
		libraryOnly?: boolean;
	} = $props();

	let reads = $derived(libraryOnly ? m.epic_reads_library() : m.epic_reads_library_and_friends());
</script>

{#if extensionAvailable}
	<div
		class="space-y-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-xs text-emerald-300"
	>
		<p class="font-medium">{m.epic_ext_heading()}</p>
		<ol class="list-inside list-decimal space-y-1 text-left">
			<li>{m.epic_step_click()}</li>
			<li>{m.epic_step_login()}</li>
			<li>{m.epic_step_import({ reads })}</li>
		</ol>
	</div>
{:else}
	<div
		class="space-y-2 rounded-xl border border-sky-400/20 bg-sky-400/5 px-4 py-3 text-xs text-sky-200"
	>
		<p class="font-semibold">{m.epic_manual_heading()}</p>
		<ol class="list-inside list-decimal space-y-1 text-left">
			<li>{m.epic_step_click()}</li>
			<li>{m.epic_step_login()}</li>
			<li>
				{m.epic_step_json_prefix()}
				<code class="rounded bg-black/30 px-1 text-xs">authorizationCode</code>
			</li>
			<li>{m.epic_step_copy_paste()}</li>
		</ol>
	</div>
{/if}

<p class="text-xs text-muted-foreground">
	{m.epic_note_prefix()}
	<strong class="hl-safe">{m.epic_note_safe_hl({ reads })}</strong>{m.epic_note_new_prefix()}
	<strong class="hl">{m.epic_note_new_hl()}</strong>
	{m.epic_note_new_suffix()}
</p>
