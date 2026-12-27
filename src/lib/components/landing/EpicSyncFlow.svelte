<script lang="ts">
	import { onMount } from 'svelte';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import { isHandheld } from '$lib/device';
	import { epicCodeFrom } from '$lib/domain/epic-code';
	import * as m from '$lib/paraglide/messages.js';
	import { detectConnector } from '$lib/qcoop-connector';

	let {
		visible = true,
		libraryOnly = false,
		resyncing = false,
		error = $bindable<string | null>(null),
		submit,
		onDone,
		onCancelResync
	}: {
		visible?: boolean;
		libraryOnly?: boolean;
		resyncing?: boolean;
		error?: string | null;
		submit: (code: string) => Promise<string | void>;
		onDone: (notice: string | null) => void;
		onCancelResync?: () => void;
	} = $props();

	let extensionAvailable = $state(false);
	let phase = $state<'idle' | 'popup' | 'manual'>('idle');
	let syncing = $state(false);
	let retryNotice = $state<string | null>(null);
	let authCode = $state('');

	let activePopup: RunningAuthPopup<string> | null = null;
	let flowSeq = 0;

	let reads = $derived(libraryOnly ? m.epic_reads_library() : m.epic_reads_library_and_friends());

	onMount(() => {
		void detectConnector().then((info) => {
			extensionAvailable = Boolean(info);
		});
		return () => {
			activePopup?.cancel();
			activePopup = null;
		};
	});

	export function reset() {
		flowSeq += 1;
		activePopup?.cancel(true);
		activePopup = null;
		phase = 'idle';
		syncing = false;
		retryNotice = null;
		authCode = '';
		error = null;
	}

	function cancelAndBack() {
		reset();
		if (resyncing) onCancelResync?.();
	}

	export function startPopup() {
		error = null;
		retryNotice = null;
		activePopup?.cancel();
		const running = runAuthPopup<string>('/api/epic/auth/login', 'epic-oauth-popup', (msg) => {
			if (msg.type === 'epic-auth-code' && typeof msg.code === 'string' && msg.code) {
				return { ok: true, value: msg.code };
			}
			return null;
		});
		activePopup = running;
		// On a phone the window is another tab that stays open, so the field is ready on return.
		phase = isHandheld ? 'manual' : 'popup';
		void running.done.then((res) => {
			if (activePopup !== running) return;
			activePopup = null;
			if (res.ok) {
				void submitAuthCode(res.value);
			} else if (res.error) {
				phase = 'idle';
				error = res.error;
			} else if (extensionAvailable) {
				phase = 'idle';
				retryNotice = m.epic_err_popup_closed_early();
			} else {
				phase = 'manual';
			}
		});
	}

	async function submitAuthCode(rawCode: string) {
		const trimmed = epicCodeFrom(rawCode);
		if (!trimmed) {
			error = m.epic_err_empty_code();
			return;
		}
		const wasManual = phase === 'manual';
		const reqSeq = ++flowSeq;
		activePopup?.cancel(true);
		activePopup = null;
		error = null;
		retryNotice = null;
		syncing = true;
		try {
			const notice = await submit(trimmed);
			if (reqSeq === flowSeq) {
				phase = 'idle';
				authCode = '';
				onDone(notice ?? null);
			}
		} catch (err) {
			if (reqSeq !== flowSeq) return;
			phase = wasManual ? 'manual' : 'idle';
			error = err instanceof Error ? err.message : m.epic_err_sync_failed();
		} finally {
			if (reqSeq === flowSeq) syncing = false;
		}
	}
</script>

{#if visible}
	<div
		class="space-y-2 rounded-xl border px-4 py-3 text-xs {extensionAvailable
			? 'border-emerald-400/20 bg-emerald-400/5 text-emerald-300'
			: 'border-sky-400/20 bg-sky-400/5 text-sky-200'}"
	>
		<p class={extensionAvailable ? 'font-medium' : 'font-semibold'}>
			{extensionAvailable ? m.epic_ext_heading() : m.epic_manual_heading()}
		</p>
		<ol class="list-inside list-decimal space-y-1 text-left">
			<li>{m.epic_step_click()}</li>
			<li>{m.epic_step_login()}</li>
			{#if extensionAvailable}
				<li>{m.epic_step_import({ reads })}</li>
			{:else}
				<li>
					{m.epic_step_json_prefix()}
					<code class="rounded bg-black/30 px-1 text-xs">authorizationCode</code>
				</li>
				<li>{isHandheld ? m.epic_step_copy_paste_phone() : m.epic_step_copy_paste()}</li>
			{/if}
		</ol>
	</div>

	<p class="text-xs text-muted-foreground">
		{m.epic_note_prefix()}
		<strong class="hl-safe">{m.epic_note_safe_hl({ reads })}</strong>
	</p>

	{#if phase === 'manual'}
		<div class="space-y-4">
			{#if !isHandheld}
				<div
					class="rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-center text-sm text-emerald-300"
				>
					{m.epic_code_banner()}
				</div>
			{/if}

			<div class="space-y-1.5">
				<label for="epic-auth-code" class="text-xs font-medium text-muted-foreground">
					{m.epic_code_label()}
				</label>
				<input
					id="epic-auth-code"
					type="text"
					bind:value={authCode}
					disabled={syncing}
					placeholder={m.epic_code_placeholder()}
					class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
				/>
			</div>

			<div class="flex gap-2">
				<button
					type="button"
					onclick={() => void submitAuthCode(authCode)}
					disabled={!authCode.trim() || syncing}
					class="flex-1 cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{syncing ? m.epic_syncing() : m.epic_verify_sync()}
				</button>
				<button
					type="button"
					onclick={cancelAndBack}
					disabled={syncing}
					class="cursor-pointer rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50"
				>
					{m.common_cancel()}
				</button>
			</div>
		</div>
	{:else if phase === 'idle' && !syncing}
		<div class="space-y-3">
			{#if retryNotice}
				<div
					class="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
				>
					{retryNotice}
				</div>
			{/if}
			<button
				type="button"
				onclick={startPopup}
				class="w-full cursor-pointer rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
			>
				{resyncing ? m.epic_resync_with_btn() : m.epic_sync_with_btn()}
			</button>
			{#if extensionAvailable && retryNotice}
				<button
					type="button"
					onclick={() => {
						retryNotice = null;
						phase = 'manual';
					}}
					class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				>
					{m.epic_manual_code_btn()}
				</button>
			{/if}
			{#if resyncing}
				<button
					type="button"
					onclick={cancelAndBack}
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
					{#if syncing}
						{m.epic_waiting_syncing()}
					{:else if extensionAvailable}
						{m.epic_waiting_auto()}
					{:else}
						{m.epic_waiting_popup()}
					{/if}
				</p>
				<p class="text-xs text-muted-foreground">
					{#if syncing}
						{m.epic_waiting_syncing_desc()}
					{:else if extensionAvailable}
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
				onclick={cancelAndBack}
				class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
			>
				{m.common_cancel()}
			</button>
		</div>
	{/if}
{/if}
