<script lang="ts">
	let { has, class: className = '' }: { has: boolean; class?: string } = $props();
</script>

<!-- Like a stretch of a tile's edge: gold for a player who has the game, faint for one who lacks it. -->
<span
	aria-hidden="true"
	class="block h-1.5 -skew-x-[25deg] transition-colors {has
		? 'bg-secondary'
		: 'bg-foreground/25'} {className}"
></span>
