<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '$lib/paraglide/messages.js';
	import type { EpicConnectFlow } from './epic-connect-flow.svelte';

	let { flow, libraryOnly = false }: { flow: EpicConnectFlow; libraryOnly?: boolean } = $props();

	let reads = $derived(libraryOnly ? m.epic_reads_library() : m.epic_reads_library_and_friends());

	onMount(() => flow.listen());
</script>

<div
	class="space-y-2 rounded-xl border px-4 py-3 text-xs {flow.extensionAvailable
		? 'border-emerald-400/20 bg-emerald-400/5 text-emerald-300'
		: 'border-sky-400/20 bg-sky-400/5 text-sky-200'}"
>
	<p class={flow.extensionAvailable ? 'font-medium' : 'font-semibold'}>
		{flow.extensionAvailable ? m.epic_ext_heading() : m.epic_manual_heading()}
	</p>
	<ol class="list-inside list-decimal space-y-1 text-left">
		<li>{m.epic_step_click()}</li>
		<li>{m.epic_step_login()}</li>
		{#if flow.extensionAvailable}
			<li>{m.epic_step_import({ reads })}</li>
		{:else}
			<li>
				{m.epic_step_json_prefix()}
				<code class="rounded bg-black/30 px-1 text-xs">authorizationCode</code>
			</li>
			<li>{m.epic_step_copy_paste()}</li>
		{/if}
	</ol>
</div>

<p class="text-xs text-muted-foreground">
	{m.epic_note_prefix()}
	<strong class="hl-safe">{m.epic_note_safe_hl({ reads })}</strong>{m.epic_note_new_prefix()}
	<strong class="hl">{m.epic_note_new_hl()}</strong>
	{m.epic_note_new_suffix()}
</p>

{#if flow.showCodeInput}
	{@const busy = flow.phase !== 'idle'}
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
				disabled={busy}
				placeholder={m.epic_code_placeholder()}
				class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
			/>
		</div>

		<div class="flex gap-2">
			<button
				type="button"
				onclick={() => flow.submitAuthCode(flow.authCode)}
				disabled={!flow.authCode.trim() || busy}
				class="flex-1 cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
			>
				{busy ? m.epic_syncing() : m.epic_verify_sync()}
			</button>
			<button
				type="button"
				onclick={flow.reset}
				disabled={busy}
				class="cursor-pointer rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50"
			>
				{m.common_cancel()}
			</button>
		</div>
	</div>
{:else if flow.phase === 'idle'}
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
{:else}
	<div class="space-y-3 text-center">
		<div
			class="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"
		></div>
		<div>
			<p class="mb-1 text-sm font-semibold">
				{#if flow.phase === 'syncing'}
					{m.epic_waiting_syncing()}
				{:else if flow.extensionAvailable}
					{m.epic_waiting_auto()}
				{:else}
					{m.epic_waiting_popup()}
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if flow.phase === 'syncing'}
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
