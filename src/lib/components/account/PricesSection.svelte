<script lang="ts">
	import type { SteamCurrency } from '$lib/domain/currency';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';
	import CurrencySelect from './CurrencySelect.svelte';

	let saving = $state(false);
	let error = $state<string | null>(null);

	async function choose(currency: SteamCurrency | null) {
		saving = true;
		error = null;
		try {
			await sessionStore.setPreferredCurrency(currency);
		} catch {
			error = m.account_currency_error();
		} finally {
			saving = false;
		}
	}
</script>

<AccountSection
	title={m.account_prices_title()}
	description={m.account_prices_desc()}
	bodyClass="flex flex-col gap-2"
>
	<label for="preferred-currency" class="text-[15px] font-semibold">
		{m.account_currency_label()}
	</label>
	<CurrencySelect
		id="preferred-currency"
		value={sessionStore.preferredCurrency}
		onchange={choose}
		disabled={saving}
		class="w-full max-w-sm"
	/>
	{#if error}
		<p role="alert" class="text-[13px] text-red-300">{error}</p>
	{/if}
</AccountSection>
