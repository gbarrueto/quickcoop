<script lang="ts">
	import { parseStoreCountry, storeCountryOptions, type StoreCountry } from '$lib/domain/store-country';

	let {
		value,
		onchange,
		id,
		disabled = false,
		class: className = ''
	}: {
		value: StoreCountry | null;
		onchange: (country: StoreCountry | null) => void;
		id?: string;
		disabled?: boolean;
		class?: string;
	} = $props();

	const options = storeCountryOptions();
</script>

<select
	{id}
	{disabled}
	value={value ?? ''}
	onchange={(event) => onchange(parseStoreCountry(event.currentTarget.value))}
	class="rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none disabled:opacity-50 {className}"
>
	<option value="">Not chosen (United States prices)</option>
	{#each options as option (option.code)}
		<option value={option.code}>{option.name}</option>
	{/each}
</select>
