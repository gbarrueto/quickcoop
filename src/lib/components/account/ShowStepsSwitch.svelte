<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import { saveLocalState } from '$lib/domain/local-state';
	import * as m from '$lib/paraglide/messages.js';

	/** Shows or hides a store dialog's instructions, and remembers it for the next dialog. */
	let { checked = $bindable() }: { checked: boolean } = $props();

	function toggle() {
		checked = !checked;
		saveLocalState({ showSteamSteps: checked });
	}
</script>

<label class="flex flex-1 cursor-pointer items-center gap-2.5 text-sm text-muted-foreground">
	<Switch {checked} label={m.access_show_steps()} onchange={toggle} />
	<span aria-hidden="true">{m.access_show_steps()}</span>
</label>
