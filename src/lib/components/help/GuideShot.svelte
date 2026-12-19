<script lang="ts">
	let {
		src,
		alt,
		width,
		height
	}: { src: string; alt: string; width: number; height: number } = $props();
</script>

<img
	{src}
	{alt}
	{width}
	{height}
	loading="lazy"
	decoding="async"
	class="h-auto w-full rounded-xl border border-border/70"
/>
