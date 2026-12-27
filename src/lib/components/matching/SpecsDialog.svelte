<script lang="ts">
	import Cpu from '@lucide/svelte/icons/cpu';
	import Save from '@lucide/svelte/icons/save';
	import Modal from '$lib/components/Modal.svelte';
	import SpecsFields from '$lib/components/matching/SpecsFields.svelte';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { PlayerSystemSpecs } from '$lib/types';

	let {
		open = $bindable(false)
	}: {
		open: boolean;
	} = $props();

	let draft = $state<PlayerSystemSpecs>({ ...DEFAULT_PLAYER_SPECS });

	$effect(() => {
		if (open) {
			draft = { ...sessionStore.getSpecs('self') };
		}
	});

	function handleSave(event: SubmitEvent) {
		event.preventDefault();
		sessionStore.setSpecs('self', draft);
		open = false;
	}
</script>

<Modal
	bind:open
	maxWidthClass="max-w-xl"
	title={m.specs_dialog_title({ name: m.specs_your_pc() })}
	subtitle={m.specs_dialog_desc()}
>
	{#snippet icon()}
		<Cpu class="h-5 w-5 text-secondary" />
	{/snippet}

	<form onsubmit={handleSave} class="space-y-5 p-5 pt-4 sm:p-6 sm:pt-4">
		<SpecsFields specs={draft} onChange={(next) => (draft = next)} />

		<footer class="flex items-center justify-end gap-2 border-t border-border/60 pt-4">
			<button
				type="button"
				onclick={() => (open = false)}
				class="rounded-lg border border-border px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
			>
				{m.common_cancel()}
			</button>
			<button
				type="submit"
				class="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-primary/85"
			>
				<Save class="h-3.5 w-3.5" />
				{m.common_save()}
			</button>
		</footer>
	</form>
</Modal>
