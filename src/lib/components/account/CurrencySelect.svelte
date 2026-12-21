<script lang="ts">
	import Select from '$lib/components/Select.svelte';
	import { parseSteamCurrency, steamCurrencyOptions, type SteamCurrency } from '$lib/domain/currency';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime.js';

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

	const options = $derived([
		{ value: '', label: m.common_currency_default() },
		...steamCurrencyOptions(getLocale()).map((option) => ({ value: option.code, label: option.label }))
	]);
</script>

<Select
	{id}
	{disabled}
	value={value ?? ''}
	{options}
	onchange={(next) => onchange(parseSteamCurrency(next))}
	class={className}
/>
