<script lang="ts">
	let { has, class: className = '' }: { has: boolean; class?: string } = $props();
</script>

<!-- Filled for a player who has the game, hollow for one who lacks it. -->
<span
	aria-hidden="true"
	class="block h-1.5 rounded-full {has
		? 'bg-secondary'
		: 'bg-black/50 shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.85)]'} {className}"
></span>
