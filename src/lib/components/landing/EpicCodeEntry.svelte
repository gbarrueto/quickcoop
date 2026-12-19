<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import type { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { flow }: { flow: EpicConnectFlow } = $props();
</script>

<div class="space-y-4">
	<div
		class="rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-center text-sm text-emerald-300"
	>
		{m.epic_code_banner()}
	</div>

	<div class="space-y-1.5">
		<label for="epic-auth-code" class="text-xs font-medium text-muted-foreground">
			{m.epic_code_label()}
		</label>
		<input
			id="epic-auth-code"
			type="text"
			bind:value={flow.authCode}
			disabled={flow.isWaiting}
			placeholder={m.epic_code_placeholder()}
			class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
		/>
	</div>

	<div class="flex gap-2">
		<button
			type="button"
			onclick={() => flow.submitAuthCode(flow.authCode)}
			disabled={!flow.authCode.trim() || flow.isWaiting}
			class="flex-1 cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
		>
			{flow.isWaiting ? m.epic_syncing() : m.epic_verify_sync()}
		</button>
		<button
			type="button"
			onclick={flow.reset}
			disabled={flow.isWaiting}
			class="cursor-pointer rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50"
		>
			{m.common_cancel()}
		</button>
	</div>
</div>
