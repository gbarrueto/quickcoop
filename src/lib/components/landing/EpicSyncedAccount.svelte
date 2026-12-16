<script lang="ts">
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import { CircleCheckBig, Info, RefreshCw } from '@lucide/svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { flow }: { flow: EpicConnectFlow } = $props();
</script>

<div class="space-y-3 text-center">
	<div
		class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
	>
		<div class="flex items-center gap-2 font-medium">
			Epic library synced
			<CircleCheckBig class="h-4 w-4" />
		</div>
		{#if sessionStore.epicDisplayName}
			<span class="text-xs font-medium text-foreground">{sessionStore.epicDisplayName}</span>
		{/if}
		<span class="font-mono text-xs text-muted-foreground">
			Account ID: {sessionStore.epicAccountId}
		</span>
		{#if sessionStore.epicLastSyncedLabel}
			<span class="text-xs text-muted-foreground">
				Last synced: {sessionStore.epicLastSyncedLabel}
			</span>
		{/if}
	</div>

	{#if flow.syncNotice}
		{#key flow.syncNotice}
			<TimedNotice
				onexpire={() => (flow.syncNotice = null)}
				class="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
			>
				{flow.syncNotice}
			</TimedNotice>
		{/key}
	{:else if sessionStore.epicNeedsResync}
		<p
			class="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
		>
			Your Epic friends list isn't synced yet. <strong class="font-semibold">Re-sync Epic</strong> to
			load your friends and full game library.
		</p>
	{:else}
		<div
			class="flex items-start gap-2.5 rounded-xl border border-border bg-tertiary/10 px-4 py-3 text-left text-xs text-muted-foreground"
		>
			<Info class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
			<p>
				Re-sync anytime you add new games or friends on Epic. Friends' libraries appear
				<strong class="hl">once both of you have synced on QCoop</strong>.
			</p>
		</div>
	{/if}

	<div class="flex flex-col gap-2 sm:flex-row">
		<button
			type="button"
			onclick={flow.startResync}
			disabled={flow.disconnecting}
			class="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
		>
			<RefreshCw class="h-4 w-4" />
			Re-sync Epic
		</button>
		<button
			type="button"
			onclick={flow.disconnect}
			disabled={flow.disconnecting}
			class="flex-1 cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
		>
			{flow.disconnecting ? 'Removing...' : 'Remove Epic data'}
		</button>
	</div>

	{#if !sessionStore.user}
		<p class="text-xs text-muted-foreground">
			<strong class="hl">Sign up</strong> to keep your synced Epic library saved across devices.
		</p>
	{/if}
</div>
