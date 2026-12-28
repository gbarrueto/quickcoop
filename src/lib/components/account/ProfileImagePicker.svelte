<script lang="ts">
	import type { Snippet } from 'svelte';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import Avatar from '$lib/components/Avatar.svelte';
	import { errorMessage } from '$lib/api-errors';
	import { getInitials } from '$lib/domain/friends';
	import { shrinkImage } from '$lib/image-file';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccess } from '$lib/stores/steam-access.svelte';
	import type { AuthUser, ProfileImageSource } from '$lib/types';

	let { user }: { user: AuthUser } = $props();

	type Choice = ProfileImageSource | 'initials';

	/** The option just picked, shown as chosen while the server saves it. */
	let pending = $state<Choice | null>(null);
	/** The picked file, shown while it uploads. */
	let preview = $state<string | null>(null);
	let error = $state<string | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);

	let saved = $derived<Choice>(user.profileImageSource ?? 'initials');
	let chosen = $derived(pending ?? saved);
	let initials = $derived(getInitials(user.name));
	let steamAvatar = $derived(
		steamAccess.profile?.avatar ?? (saved === 'steam' ? user.profileImage : null)
	);
	let uploaded = $derived(preview ?? (saved === 'upload' ? user.profileImage : null));

	async function save(choice: Choice, run: () => Promise<void>) {
		if (pending) return;
		pending = choice;
		error = null;
		try {
			await run();
		} catch (err: unknown) {
			error = errorMessage(err, m.api_err_profile_image_upload_failed());
		}
		pending = null;
	}

	async function upload(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		// Cleared so that picking the same file again counts as a change.
		event.currentTarget.value = '';
		if (!file) return;
		await save('upload', async () => {
			const small = await shrinkImage(file);
			preview = URL.createObjectURL(small);
			await sessionStore.uploadProfileImage(small);
		});
		if (preview) URL.revokeObjectURL(preview);
		preview = null;
	}
</script>

{#snippet option(choice: Choice, label: string, onpick: () => void, picture: Snippet)}
	<button
		type="button"
		role="radio"
		aria-checked={chosen === choice}
		disabled={pending !== null}
		onclick={onpick}
		class="group flex w-22 cursor-pointer flex-col items-center gap-2.5 rounded-2xl py-1 text-center disabled:cursor-default"
	>
		<span
			class="relative rounded-full ring-2 ring-offset-4 ring-offset-surface-raised transition-shadow duration-200 {chosen ===
			choice
				? 'ring-secondary'
				: 'ring-transparent group-hover:ring-foreground/20'}"
		>
			{@render picture()}
			{#if pending === choice}
				<span class="refresh-sweep rounded-full" aria-hidden="true"></span>
			{/if}
		</span>
		<span
			class="text-xs leading-snug transition-colors {chosen === choice
				? 'text-foreground'
				: 'text-muted-foreground'}">{label}</span
		>
	</button>
{/snippet}

{#snippet initialsPicture()}
	<Avatar
		seed={user.id}
		{initials}
		background="var(--color-primary)"
		class="h-16 w-16 text-xl text-white"
	/>
{/snippet}

{#snippet steamPicture()}
	<Avatar seed={user.id} {initials} url={steamAvatar} class="h-16 w-16 text-xl text-white" />
	<span
		class="absolute -right-0.5 -bottom-0.5 grid h-6 w-6 place-items-center rounded-full bg-background"
		aria-hidden="true"
	>
		<img src={STORES.steam.icon} alt="" class="h-4 w-4 invert" />
	</span>
{/snippet}

{#snippet uploadPicture()}
	{#if uploaded}
		<Avatar seed={user.id} {initials} url={uploaded} class="h-16 w-16 text-xl text-white" />
		<span
			class="absolute -right-0.5 -bottom-0.5 grid h-6 w-6 place-items-center rounded-full bg-background"
			aria-hidden="true"
		>
			<ImagePlus class="h-3.5 w-3.5" />
		</span>
	{:else}
		<span
			class="grid h-16 w-16 place-items-center rounded-full bg-foreground/10 text-foreground/75 transition-colors group-hover:bg-foreground/16"
		>
			<ImagePlus class="h-6 w-6" aria-hidden="true" />
		</span>
	{/if}
{/snippet}

<div class="flex flex-col gap-2">
	<div role="radiogroup" aria-label={m.account_image()} class="-ml-2 flex flex-wrap gap-2 pt-2">
		{@render option(
			'initials',
			m.account_image_initials(),
			() => saved !== 'initials' && void save('initials', () => sessionStore.removeProfileImage()),
			initialsPicture
		)}
		{#if steamAvatar}
			{@render option(
				'steam',
				m.account_image_steam(),
				() => saved !== 'steam' && void save('steam', () => sessionStore.useSteamProfileImage()),
				steamPicture
			)}
		{/if}
		{#if sessionStore.profileImageUploadAvailable}
			{@render option(
				'upload',
				uploaded ? m.account_image_uploaded() : m.account_image_upload(),
				() => fileInput?.click(),
				uploadPicture
			)}
		{/if}
	</div>
	{#if error}
		<p role="alert" class="text-[13px] text-red-300">{error}</p>
	{/if}
	<input
		bind:this={fileInput}
		type="file"
		accept="image/jpeg,image/png,image/webp"
		onchange={upload}
		class="hidden"
		tabindex="-1"
		aria-hidden="true"
	/>
</div>
