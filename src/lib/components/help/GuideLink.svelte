<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getGuideNavigator, steamGuidePath, type SteamGuideTopic } from './steam-guide-topics';

	let { topic, children }: { topic: SteamGuideTopic; children: Snippet } = $props();

	const navigate = getGuideNavigator();
</script>

{#if navigate}
	<button type="button" onclick={() => navigate(topic)} class="text-link">{@render children()}</button>
{:else}
	<a href={steamGuidePath(topic)} class="text-link">{@render children()}</a>
{/if}
