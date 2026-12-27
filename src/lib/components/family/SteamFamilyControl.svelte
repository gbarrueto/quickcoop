<script lang="ts">
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import IconButton from '$lib/components/IconButton.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
</script>

<span class="flex shrink-0 items-center gap-1">
	<IconButton
		label={familyStore.own ? m.family_edit() : m.family_set_up()}
		icon={Settings2}
		onclick={() => (sessionStore.activeDialog = 'family')}
		disabled={!familyStore.own && familyStore.loadingOwn}
	/>
	{#if familyStore.own}
		<Switch
			checked={familyStore.own.enabled}
			disabled={familyStore.saving}
			label={m.lobby_include_family_aria()}
			onchange={() => familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
		/>
	{/if}
</span>
