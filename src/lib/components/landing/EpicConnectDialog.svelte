<script lang="ts">
	import { CircleCheckBig, Info, RefreshCw } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';
	import EpicSyncFlow from './EpicSyncFlow.svelte';
	import { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	const flow = new EpicConnectFlow(() => open);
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
			<div class="space-y-3 text-center">
				<div
					class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
				>
					<div class="flex items-center gap-2 font-medium">
						{m.epic_synced_heading()}
						<CircleCheckBig class="h-4 w-4" />
					</div>
					{#if sessionStore.epicDisplayName}
						<span class="text-xs font-medium text-foreground">{sessionStore.epicDisplayName}</span>
					{/if}
					<span class="font-mono text-xs text-muted-foreground">
						{m.epic_account_id({ id: sessionStore.epicAccountId })}
					</span>
					{#if sessionStore.epicLastSyncedLabel}
						<span class="text-xs text-muted-foreground">
							{m.epic_last_synced({ time: sessionStore.epicLastSyncedLabel })}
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
						{m.epic_friends_not_synced_prefix()}
						<strong class="font-semibold">{m.epic_friends_not_synced_hl()}</strong>
						{m.epic_friends_not_synced_suffix()}
					</p>
				{:else}
					<div
						class="flex items-start gap-2.5 rounded-xl border border-border bg-tertiary/10 px-4 py-3 text-left text-xs text-muted-foreground"
					>
						<Info class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
						<p>
							{m.epic_resync_tip_prefix()}
							<strong class="hl">{m.epic_resync_tip_hl()}</strong>{m.epic_resync_tip_suffix()}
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
						{m.epic_resync_btn()}
					</button>
					<button
						type="button"
						onclick={flow.disconnect}
						disabled={flow.disconnecting}
						class="flex-1 cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
					>
						{flow.disconnecting ? m.epic_removing() : m.epic_remove_data()}
					</button>
				</div>

				{#if !sessionStore.user}
					<p class="text-xs text-muted-foreground">
						<strong class="hl">{m.steam_guest_save_hl()}</strong>
						{m.epic_guest_save_rest()}
					</p>
				{/if}
			</div>
		{:else}
			<EpicSyncFlow {flow} />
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
