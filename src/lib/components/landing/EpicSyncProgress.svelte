<script lang="ts">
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
			{flow.resyncing ? 'Re-sync with Epic' : 'Sync with Epic'}
		</button>
		{#if flow.extensionAvailable && flow.retryNotice}
			<button
				type="button"
				onclick={flow.useManualCode}
				class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				Enter authorization code manually
			</button>
		{/if}
		{#if flow.resyncing}
			<button
				type="button"
				onclick={flow.reset}
				class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				Back to synced account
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
					Syncing your Epic library & friends…
				{:else if flow.extensionAvailable}
					Connecting automatically…
				{:else}
					Popup is open
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if flow.isSyncingServer}
					Importing your Epic games and friends.
				{:else if flow.extensionAvailable}
					Log in to your Epic account — we'll handle the rest.
				{:else}
					Log in, copy the <code class="rounded bg-black/30 px-1">authorizationCode</code>,
					then close the popup.
				{/if}
			</p>
		</div>
		<button
			type="button"
			onclick={flow.reset}
			class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
		>
			Cancel
		</button>
	</div>
{/if}
