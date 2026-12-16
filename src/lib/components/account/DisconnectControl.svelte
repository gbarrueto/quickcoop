<script lang="ts">
	let {
		storeName,
		label = 'Disconnect',
		confirming = $bindable(false),
		onDisconnect
	}: {
		/** Short store name for the confirm button, such as "Steam". */
		storeName: string;
		/** The action, such as "Disconnect" or "Remove". */
		label?: string;
		/** True between the first click and the confirmation; the row may hide other actions. */
		confirming?: boolean;
		onDisconnect: () => Promise<void>;
	} = $props();

	let disconnecting = $state(false);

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
		Cancel
	</button>
	<button type="button" onclick={() => void confirm()} disabled={disconnecting} class="pill-btn is-danger">
		{disconnecting ? `${label.replace(/e$/, '')}ing` : `${label} ${storeName}`}
	</button>
{:else}
	<button type="button" onclick={() => (confirming = true)} class="pill-btn is-ghost is-danger">
		{label}
	</button>
{/if}
