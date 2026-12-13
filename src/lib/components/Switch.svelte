<script lang="ts">
	let {
		checked,
		label,
		disabled = false,
		onchange
	}: {
		checked: boolean;
		label: string;
		disabled?: boolean;
		onchange?: () => void;
	} = $props();
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	aria-label={label}
	{disabled}
	onclick={() => onchange?.()}
	class="relative h-6.5 w-10.5 shrink-0 cursor-pointer rounded-full shadow-inset-well transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 {checked
		? 'bg-secondary'
		: 'bg-foreground/20'}"
>
	<span
		class="absolute top-1 left-1 h-4.5 w-4.5 rounded-full bg-background transition-transform duration-200 motion-reduce:transition-none {checked
			? 'translate-x-4'
			: ''}"
	></span>
</button>
