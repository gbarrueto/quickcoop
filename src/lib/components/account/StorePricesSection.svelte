<script lang="ts">
	import type { StoreCountry } from '$lib/domain/store-country';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';
	import StoreCountrySelect from './StoreCountrySelect.svelte';

	let saving = $state(false);
	let error = $state<string | null>(null);

	async function choose(country: StoreCountry | null) {
		saving = true;
		error = null;
		try {
			await sessionStore.setStoreCountry(country);
		} catch {
			error = 'Could not save the store country.';
		} finally {
			saving = false;
		}
	}
</script>

<AccountSection
	title="Store prices"
	description="Steam prices show in the currency of the Steam store of this country."
	bodyClass="flex flex-col gap-2"
>
	<label for="store-country" class="text-[15px] font-semibold">Store country</label>
	<StoreCountrySelect
		id="store-country"
		value={sessionStore.storeCountry}
		onchange={choose}
		disabled={saving}
		class="w-full max-w-sm"
	/>
	{#if error}
		<p role="alert" class="text-[13px] text-red-300">{error}</p>
	{/if}
</AccountSection>
