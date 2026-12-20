<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import { errorMessage } from '$lib/api-errors';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let password = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	function reset() {
		password = '';
		busy = false;
		error = null;
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (!password || busy) return;
		error = null;
		busy = true;
		try {
			await sessionStore.deleteAccount(password);
			open = false;
			reset();
		} catch (err) {
			error = errorMessage(err, m.account_delete_error());
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open maxWidthClass="max-w-md" title={m.account_delete_title()} onClose={reset}>
	<form class="flex flex-col gap-4 px-5 pt-3 pb-5 sm:px-6 sm:pb-6" onsubmit={handleSubmit}>
		<p class="text-sm leading-relaxed text-muted-foreground">{m.account_delete_desc()}</p>

		<div class="flex flex-col gap-2">
			<label for="delete-account-password" class="text-sm text-foreground/80">
				{m.account_delete_password_label()}
			</label>
			<input
				id="delete-account-password"
				type="password"
				autocomplete="current-password"
				required
				disabled={busy}
				bind:value={password}
				class="h-11 w-full rounded-lg bg-input px-3.5 text-[15px] focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>
		</div>

		{#if error}
			<p role="alert" class="text-[13px] text-red-300">{error}</p>
		{/if}

		<div class="flex flex-wrap items-center justify-end gap-3 pt-1">
			<button
				type="button"
				disabled={busy}
				onclick={() => {
					open = false;
					reset();
				}}
				class="pill-btn is-outline"
			>
				{m.common_cancel()}
			</button>
			<button type="submit" disabled={busy || !password} class="pill-btn is-danger">
				{busy ? m.account_deleting() : m.account_delete_account()}
			</button>
		</div>
	</form>
</Modal>
