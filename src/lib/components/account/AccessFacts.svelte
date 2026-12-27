<script lang="ts" module>
	/** One line of what an option gives (`yes`), leaves out (`no`) or asks of the player (`caution`). */
	export type Fact = { kind: 'yes' | 'no' | 'caution'; text: string };
</script>

<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import X from '@lucide/svelte/icons/x';

	let { facts }: { facts: Fact[] } = $props();
</script>

<span class="flex flex-col gap-1.5">
	{#each facts as fact (fact.text)}
		<span class="flex items-start gap-2 text-sm text-muted-foreground">
			{#if fact.kind === 'yes'}
				<Check class="mt-0.5 h-4 w-4 shrink-0 text-[oklch(83%_0.1_165)]" aria-hidden="true" />
			{:else if fact.kind === 'no'}
				<X class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
			{:else}
				<CircleAlert class="mt-0.5 h-4 w-4 shrink-0 text-[oklch(85%_0.12_80)]" aria-hidden="true" />
			{/if}
			<span>{fact.text}</span>
		</span>
	{/each}
</span>
