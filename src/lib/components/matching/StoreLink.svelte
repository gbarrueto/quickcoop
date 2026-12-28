<script lang="ts">
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES, type StoreId } from '$lib/platforms';

	/** Opens a game's page in a store. */
	let { store, href, game }: { store: StoreId; href: string; game: string } = $props();
</script>

<a
	{href}
	target="_blank"
	rel="noopener noreferrer"
	aria-label={m.store_open_game({ game, store: STORES[store].name })}
	class="pill-btn is-sm gap-2 font-medium"
>
	<img src={STORES[store].icon} alt="" class="h-4 w-4 invert" />
	{STORES[store].shortName}
	<ExternalLink class="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
</a>
