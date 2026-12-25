<script lang="ts">
	import { createMutation } from '@tanstack/svelte-query';
	import Switch from '$lib/components/Switch.svelte';
	import { translateApiError } from '$lib/api-errors';
	import { getAuthClient } from '$lib/auth-client';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';

	let nameDraft = $state('');

	$effect(() => {
		nameDraft = sessionStore.user?.name ?? '';
	});

	let nameChanged = $derived(
		Boolean(sessionStore.user) && nameDraft.trim() !== '' && nameDraft.trim() !== sessionStore.user?.name
	);

	const nameMutation = createMutation(() => ({
		mutationFn: async (name: string) => {
			const user = sessionStore.user;
			if (!user) return;
			const { error } = await getAuthClient().updateUser({ name });
			if (error) {
				throw new Error(translateApiError(error.code, error.message ?? m.account_name_save_error()));
			}
			sessionStore.user = { ...user, name };
		}
	}));
</script>

<AccountSection title={m.account_profile_title()} description={m.account_profile_desc()}>
	{#if sessionStore.user}
		<form
			class="flex flex-col gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				const name = nameDraft.trim();
				if (sessionStore.user && name) nameMutation.mutate(name);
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
					<button type="submit" disabled={nameMutation.isPending} class="pill-btn">
						{nameMutation.isPending ? m.account_saving() : m.common_save()}
					</button>
				{/if}
			</div>
			{#if nameMutation.error}
				<p class="text-[13px] text-red-300">{nameMutation.error.message}</p>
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
