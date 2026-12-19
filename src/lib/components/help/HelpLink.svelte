<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { STEAM_GUIDES, steamGuidePath, type SteamGuideTopic } from './steam-guide-topics';

	let { topic }: { topic: SteamGuideTopic } = $props();
</script>

<a
	href={steamGuidePath(topic)}
	target="_blank"
	rel="noopener"
	class="text-link whitespace-nowrap"
>
	{m.help_how()}<span class="sr-only"> {m.help_how_sr({ title: STEAM_GUIDES[topic].title() })}</span>
</a>
