<script lang="ts">
	import { parseSteamCurrency, steamCurrencyOptions, type SteamCurrency } from '$lib/domain/currency';

	let {
		value,
		onchange,
		id,
		disabled = false,
		class: className = ''
	}: {
		value: SteamCurrency | null;
		onchange: (currency: SteamCurrency | null) => void;
		id?: string;
		disabled?: boolean;
		class?: string;
	} = $props();

	const options = steamCurrencyOptions();
</script>

<select
	{id}
	{disabled}
	value={value ?? ''}
	onchange={(event) => onchange(parseSteamCurrency(event.currentTarget.value))}
	class="rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none disabled:opacity-50 {className}"
>
	<option value="">Not chosen (US Dollar)</option>
	{#each options as option (option.code)}
		<option value={option.code}>{option.label}</option>
	{/each}
</select>
