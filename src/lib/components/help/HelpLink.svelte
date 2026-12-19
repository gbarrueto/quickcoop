<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { getGuidePanel, STEAM_GUIDES, type SteamGuideTopic } from './steam-guide-topics';
	import SteamGuideView from './SteamGuideView.svelte';

	let { topic }: { topic: SteamGuideTopic } = $props();

	const panel = getGuidePanel();

	let open = $state(false);
	let shown = $state<SteamGuideTopic>('privacy');

	function show(event: MouseEvent) {
		if (panel) {
			panel.show(topic, event.currentTarget as HTMLElement);
			return;
		}
		shown = topic;
		open = true;
	}
</script>

<button type="button" onclick={show} aria-haspopup="dialog" class="text-link whitespace-nowrap">
	{m.help_how()}<span class="sr-only"> {m.help_how_sr({ title: STEAM_GUIDES[topic].title() })}</span>
</button>

{#if !panel}
	<Modal bind:open maxWidthClass="max-w-lg">
		<SteamGuideView topic={shown} onNavigate={(next) => (shown = next)} pageLink />
	</Modal>
{/if}
