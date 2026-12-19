<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { size = 'md' }: { size?: 'sm' | 'md' } = $props();

	let btnClass = $derived(size === 'sm' ? 'pill-btn is-sm' : 'pill-btn');
</script>

{#if familyStore.own}
	<span class="flex shrink-0 items-center gap-2">
		<button
			type="button"
			onclick={() => (sessionStore.activeDialog = 'family')}
			class={size === 'sm' ? `${btnClass} is-ghost` : btnClass}
		>
			{m.common_edit()}
		</button>
		<Switch
			checked={familyStore.own.enabled}
			disabled={familyStore.saving}
			label={m.lobby_include_family_aria()}
			onchange={() => familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
		/>
	</span>
{:else}
	<button
		type="button"
		onclick={() => (sessionStore.activeDialog = 'family')}
		disabled={familyStore.loadingOwn}
		class={btnClass}
	>
		{m.lobby_set_up()}
	</button>
{/if}
