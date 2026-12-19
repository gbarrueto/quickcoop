<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';

	let {
		storeName,
		action = 'disconnect',
		confirming = $bindable(false),
		onDisconnect
	}: {
		/** Short store or account name for the confirm button, such as "Steam". */
		storeName: string;
		/** Whether the control disconnects a store or removes a secondary account. */
		action?: 'disconnect' | 'remove';
		/** True between the first click and the confirmation; the row may hide other actions. */
		confirming?: boolean;
		onDisconnect: () => Promise<void>;
	} = $props();

	let disconnecting = $state(false);

	let idleLabel = $derived(action === 'remove' ? m.common_remove() : m.account_disconnect());
	let busyLabel = $derived(action === 'remove' ? m.account_removing() : m.account_disconnecting());
	let confirmLabel = $derived(
		action === 'remove'
			? m.account_remove_target({ name: storeName })
			: m.account_disconnect_target({ name: storeName })
	);

	async function confirm() {
		disconnecting = true;
		try {
			await onDisconnect();
		} finally {
			disconnecting = false;
			confirming = false;
		}
	}
</script>

{#if confirming}
	<button
		type="button"
		onclick={() => (confirming = false)}
		disabled={disconnecting}
		class="pill-btn is-ghost"
	>
		{m.common_cancel()}
	</button>
	<button type="button" onclick={() => void confirm()} disabled={disconnecting} class="pill-btn is-danger">
		{disconnecting ? busyLabel : confirmLabel}
	</button>
{:else}
	<button type="button" onclick={() => (confirming = true)} class="pill-btn is-ghost is-danger">
		{idleLabel}
	</button>
{/if}
