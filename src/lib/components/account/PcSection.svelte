<script lang="ts">
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';

	let specsOpen = $state(false);
	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);
</script>

<AccountSection
	title={m.specs_your_pc()}
	description={m.account_pc_desc()}
	bodyClass="flex items-center justify-between gap-4"
>
	<span class="flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
		<span>{specs.os}</span>
		<span>{m.account_pc_gpu_tier({ tier: specs.gpuTier })}</span>
		<span>{specs.ramGb} GB RAM</span>
	</span>
	<button type="button" onclick={() => (specsOpen = true)} class="pill-btn">
		{m.common_edit()}
	</button>
</AccountSection>

<SpecsDialog bind:open={specsOpen} />
