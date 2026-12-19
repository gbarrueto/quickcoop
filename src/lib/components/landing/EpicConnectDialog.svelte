<script lang="ts">
	import { onMount } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';
	import EpicCodeEntry from './EpicCodeEntry.svelte';
	import EpicSyncedAccount from './EpicSyncedAccount.svelte';
	import EpicSyncProgress from './EpicSyncProgress.svelte';
	import EpicSyncSteps from './EpicSyncSteps.svelte';
	import { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	const flow = new EpicConnectFlow(() => open);

	onMount(() => flow.listen());
</script>

<Modal bind:open maxWidthClass="max-w-xl" onClose={flow.reset}>
	<div class="bg-primary/20 pt-6 pb-6 text-center">
		<div class="flex flex-col items-center gap-2">
			<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
				<img
					class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
					src={STORES.epic.icon}
					alt={m.epic_logo_alt()}
				/>
			</div>
			<h2 class="text-lg font-semibold">{m.epic_sync_title()}</h2>
		</div>
	</div>

	<div class="space-y-5 px-6 py-6">
		{#if !flow.inSyncFlow && sessionStore.epicAccountId}
			<EpicSyncedAccount {flow} />
		{:else}
			<EpicSyncSteps extensionAvailable={flow.extensionAvailable} />
			<EpicSyncProgress {flow} />
			{#if flow.showCodeInput}
				<EpicCodeEntry {flow} />
			{/if}
		{/if}

		{#if flow.error}
			<p
				class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300"
			>
				{flow.error}
			</p>
		{/if}
	</div>
</Modal>
