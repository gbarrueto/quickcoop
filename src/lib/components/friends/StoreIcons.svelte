<script lang="ts">
	import { isAccountStore, STORES, type AccountStore } from '$lib/platforms';
	import type { IdentityRef } from '$lib/types';

	let { identities }: { identities: IdentityRef[] } = $props();

	/** One icon per store, in the order the accounts appear, with how many accounts it covers. */
	let stores = $derived.by(() => {
		const counts = new Map<AccountStore, number>();
		for (const id of identities) {
			if (isAccountStore(id.platform)) {
				counts.set(id.platform, (counts.get(id.platform) ?? 0) + 1);
			}
		}
		return [...counts].map(([platform, count]) => ({
			src: STORES[platform].icon,
			alt: STORES[platform].name,
			count
		}));
	});
</script>

{#each stores as store (store.alt)}
	{@const label = store.count > 1 ? `${store.alt}, ${store.count} accounts` : store.alt}
	<span class="relative flex shrink-0" title={label}>
		<img src={store.src} alt={label} class="h-3.25 w-3.25 opacity-75 invert" />
		{#if store.count > 1}
			<span
				aria-hidden="true"
				class="absolute top-full left-1/2 -translate-x-1/2 text-[10px] leading-none font-semibold text-muted-foreground"
			>
				+
			</span>
		{/if}
	</span>
{/each}
