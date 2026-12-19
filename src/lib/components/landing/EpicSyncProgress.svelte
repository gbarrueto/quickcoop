<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import type { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { flow }: { flow: EpicConnectFlow } = $props();
</script>

{#if !flow.showCodeInput && !flow.isWaiting}
	<div class="space-y-3">
		{#if flow.retryNotice}
			<div
				class="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
			>
				{flow.retryNotice}
			</div>
		{/if}
		<button
			type="button"
			onclick={flow.startPopupAuth}
			class="w-full cursor-pointer rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
		>
			{flow.resyncing ? m.epic_resync_with_btn() : m.epic_sync_with_btn()}
		</button>
		{#if flow.extensionAvailable && flow.retryNotice}
			<button
				type="button"
				onclick={flow.useManualCode}
				class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				{m.epic_manual_code_btn()}
			</button>
		{/if}
		{#if flow.resyncing}
			<button
				type="button"
				onclick={flow.reset}
				class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				{m.epic_back_synced()}
			</button>
		{/if}
	</div>
{/if}

{#if !flow.showCodeInput && flow.isWaiting}
	<div class="space-y-3 text-center">
		<div
			class="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"
		></div>
		<div>
			<p class="mb-1 text-sm font-semibold">
				{#if flow.isSyncingServer}
					{m.epic_waiting_syncing()}
				{:else if flow.extensionAvailable}
					{m.epic_waiting_auto()}
				{:else}
					{m.epic_waiting_popup()}
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if flow.isSyncingServer}
					{m.epic_waiting_syncing_desc()}
				{:else if flow.extensionAvailable}
					{m.epic_waiting_auto_desc()}
				{:else}
					{m.epic_waiting_manual_prefix()}
					<code class="rounded bg-black/30 px-1">authorizationCode</code>
					{m.epic_waiting_manual_suffix()}
				{/if}
			</p>
		</div>
		<button
			type="button"
			onclick={flow.reset}
			class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
		>
			{m.common_cancel()}
		</button>
	</div>
{/if}
