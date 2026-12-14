<script lang="ts">
	let {
		storeName,
		confirming = $bindable(false),
		onDisconnect
	}: {
		/** Short store name for the confirm button, such as "Steam". */
		storeName: string;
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
		{disconnecting ? 'Disconnecting' : `Disconnect ${storeName}`}
	</button>
{:else}
	<button type="button" onclick={() => (confirming = true)} class="pill-btn is-ghost is-danger">
		Disconnect
	</button>
{/if}
