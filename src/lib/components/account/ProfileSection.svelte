<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import { translateApiError } from '$lib/api-errors';
	import { getAuthClient } from '$lib/auth-client';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';

	let nameDraft = $state('');
	let savingName = $state(false);
	let nameError = $state<string | null>(null);

	$effect(() => {
		nameDraft = sessionStore.user?.name ?? '';
	});

	let nameChanged = $derived(
		Boolean(sessionStore.user) && nameDraft.trim() !== '' && nameDraft.trim() !== sessionStore.user?.name
	);

	async function saveName() {
		const user = sessionStore.user;
		const name = nameDraft.trim();
		if (!user || !name) return;
		savingName = true;
		nameError = null;
		const { error } = await getAuthClient().updateUser({ name });
		savingName = false;
		if (error) {
			nameError = translateApiError(error.code, error.message ?? m.account_name_save_error());
			return;
		}
		sessionStore.user = { ...user, name };
	}
</script>

<AccountSection title={m.account_profile_title()} description={m.account_profile_desc()}>
	{#if sessionStore.user}
		<form
			class="flex flex-col gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				void saveName();
			}}
		>
			<label for="display-name" class="text-sm text-foreground/80">{m.account_display_name()}</label>
			<div class="flex flex-wrap items-center gap-3">
				<input
					id="display-name"
					type="text"
					bind:value={nameDraft}
					class="h-11 w-full max-w-90 rounded-lg bg-input px-3.5 text-[15px] focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				{#if nameChanged}
					<button type="submit" disabled={savingName} class="pill-btn">
						{savingName ? m.account_saving() : m.common_save()}
					</button>
				{/if}
			</div>
			{#if nameError}
				<p class="text-[13px] text-red-300">{nameError}</p>
			{/if}
		</form>
		<p class="text-sm text-muted-foreground">{sessionStore.user.email}</p>
		<div class="flex items-center justify-between gap-4">
			<span class="flex flex-col gap-0.5">
				<span class="text-[15px]">{m.account_find_by_name()}</span>
				<span class="text-[13px] text-muted-foreground">{m.account_soon()}</span>
			</span>
			<Switch checked={false} disabled label={m.account_find_by_name()} />
		</div>
	{/if}
</AccountSection>
