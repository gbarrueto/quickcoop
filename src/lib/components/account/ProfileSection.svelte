<script lang="ts">
	import { Loader2 } from '@lucide/svelte';
	import Switch from '$lib/components/Switch.svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import { getAuthClient } from '$lib/auth-client';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';

	let authOpen = $state(false);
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
			nameError = error.message ?? 'Could not save your name.';
			return;
		}
		sessionStore.user = { ...user, name };
	}
</script>

<AccountSection title="Profile" description="How friends on QuickCoop see you.">
	{#if !sessionStore.hydrated}
		<!-- Wait for the session before choosing between the profile form and the sign-in prompt. -->
		<div class="flex min-h-11 items-center">
			<Loader2
				class="h-5 w-5 animate-spin text-muted-foreground motion-reduce:animate-none"
				aria-label="Loading profile"
			/>
		</div>
	{:else if sessionStore.user}
		<form
			class="flex flex-col gap-2"
			onsubmit={(event) => {
				event.preventDefault();
				void saveName();
			}}
		>
			<label for="display-name" class="text-sm text-foreground/80">Display name</label>
			<div class="flex flex-wrap items-center gap-3">
				<input
					id="display-name"
					type="text"
					bind:value={nameDraft}
					class="h-11 w-full max-w-90 rounded-lg bg-input px-3.5 text-[15px] focus:ring-2 focus:ring-ring/50 focus:outline-none"
				/>
				{#if nameChanged}
					<button type="submit" disabled={savingName} class="pill-btn">
						{savingName ? 'Saving' : 'Save'}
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
				<span class="text-[15px]">Let friends find me by name</span>
				<span class="text-[13px] text-muted-foreground">Soon</span>
			</span>
			<Switch checked={false} disabled label="Let friends find me by name" />
		</div>
	{:else}
		<div class="flex flex-wrap items-center justify-between gap-4">
			<p class="text-[15px]">Sign in to keep your connected accounts on any device.</p>
			<button type="button" onclick={() => (authOpen = true)} class="pill-btn">
				Sign in
			</button>
		</div>
	{/if}
</AccountSection>

<AuthDialog bind:open={authOpen} />
