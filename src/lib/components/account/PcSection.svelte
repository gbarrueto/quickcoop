<script lang="ts">
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';

	let specsOpen = $state(false);
	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);
</script>

<AccountSection
	title="Your PC"
	description="Used to point out games your PC might not run."
	bodyClass="flex items-center justify-between gap-4"
>
	<span class="flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
		<span>{specs.os}</span>
		<span>GPU tier {specs.gpuTier}</span>
		<span>{specs.ramGb} GB RAM</span>
	</span>
	<button type="button" onclick={() => (specsOpen = true)} class="pill-btn">Edit</button>
</AccountSection>

<SpecsDialog bind:open={specsOpen} />
