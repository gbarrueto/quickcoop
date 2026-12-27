<script lang="ts">
	import { createMutation } from '@tanstack/svelte-query';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Unplug from '@lucide/svelte/icons/unplug';
	import IconButton from '$lib/components/IconButton.svelte';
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
		/** True between the first click and the confirmation. */
		confirming?: boolean;
		onDisconnect: () => Promise<void>;
	} = $props();

	const disconnectMutation = createMutation(() => ({
		mutationFn: onDisconnect,
		onSettled: () => {
			confirming = false;
		}
	}));

	/** Set by Cancel, so focus goes back to the icon instead of the page. */
	let refocusIcon = false;

	let busyLabel = $derived(action === 'remove' ? m.account_removing() : m.account_disconnecting());
	let confirmLabel = $derived(
		action === 'remove'
			? m.account_remove_target({ name: storeName })
			: m.account_disconnect_target({ name: storeName })
	);
</script>

{#if confirming}
	<button
		type="button"
		onclick={() => {
			refocusIcon = true;
			confirming = false;
		}}
		disabled={disconnectMutation.isPending}
		class="pill-btn is-ghost"
	>
		{m.common_cancel()}
	</button>
	<button
		type="button"
		onclick={() => disconnectMutation.mutate()}
		{@attach (node) => node.focus()}
		disabled={disconnectMutation.isPending}
		class="pill-btn is-danger"
	>
		{disconnectMutation.isPending ? busyLabel : confirmLabel}
	</button>
{:else}
	<IconButton
		label={confirmLabel}
		icon={action === 'remove' ? Trash2 : Unplug}
		danger
		onclick={() => (confirming = true)}
		{@attach (node) => {
			if (refocusIcon) node.focus();
			refocusIcon = false;
		}}
	/>
{/if}
