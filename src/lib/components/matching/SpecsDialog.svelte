<script lang="ts">
	import { Cpu, Save } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SpecsFields from '$lib/components/matching/SpecsFields.svelte';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { requirementsStore } from '$lib/stores/requirements.svelte';
	import type { PlayerSystemSpecs } from '$lib/types';

	let {
		open = $bindable(false),
		participantId = 'self',
		participantName = m.specs_your_pc()
	}: {
		open: boolean;
		participantId?: string;
		participantName?: string;
	} = $props();

	let draft = $state<PlayerSystemSpecs>({ ...DEFAULT_PLAYER_SPECS });

	$effect(() => {
		if (open) {
			draft = { ...requirementsStore.getSpecs(participantId) };
		}
	});

	function handleSave(event: SubmitEvent) {
		event.preventDefault();
		requirementsStore.updateParticipantSpecs(participantId, draft);
		open = false;
	}
</script>

<Modal bind:open maxWidthClass="max-w-xl">
	<form onsubmit={handleSave} class="space-y-5 p-5 sm:p-6">
		<header class="space-y-1 pr-6">
			<div class="flex items-center gap-2 text-secondary">
				<Cpu class="h-5 w-5" />
				<h2 class="text-lg font-semibold text-foreground">
					{m.specs_dialog_title({ name: participantName })}
				</h2>
			</div>
			<p class="text-xs text-muted-foreground">
				{m.specs_dialog_desc()}
			</p>
		</header>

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
				{m.specs_save()}
			</button>
		</footer>
	</form>
</Modal>
