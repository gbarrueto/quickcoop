<script lang="ts">
	import { Globe } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale, isLocale, locales, setLocale, type Locale } from '$lib/paraglide/runtime.js';

	const LABELS: Record<Locale, string> = {
		es: 'Español',
		en: 'English',
		pt: 'Português',
		ja: '日本語'
	};

	const current = $derived(getLocale());

	function handleChange(event: Event) {
		const next = (event.currentTarget as HTMLSelectElement).value;
		if (isLocale(next) && next !== current) {
			void setLocale(next);
		}
	}
</script>

<label class="nav-link relative gap-1.5" aria-label={m.lang_select_label()}>
	<Globe class="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
	<select
		aria-label={m.lang_select_label()}
		value={current}
		onchange={handleChange}
		class="cursor-pointer bg-transparent text-sm text-inherit focus:outline-none"
	>
		{#each locales as locale (locale)}
			<option value={locale} class="bg-popover text-popover-foreground">
				{LABELS[locale]}
			</option>
		{/each}
	</select>
</label>
