<script lang="ts">
	import { goto } from '$app/navigation';
	import { List, Loader2 } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import EpicConnectDialog from '$lib/components/landing/EpicConnectDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';
	import SteamConnectDialog from '$lib/components/landing/SteamConnectDialog.svelte';
	import { PLATFORM_ICONS } from '$lib/components/lobby/PartyCarousel.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import { getAuthClient } from '$lib/auth-client';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import { sessionStore } from '$lib/stores/session.svelte';

	let authOpen = $state(false);
	let steamOpen = $state(false);
	let epicOpen = $state(false);
	let importOpen = $state(false);
	let specsOpen = $state(false);

	let nameDraft = $state('');
	let savingName = $state(false);
	let nameError = $state<string | null>(null);
	let disconnecting = $state<'steam' | 'epic' | null>(null);
	let confirmingDisconnect = $state<'steam' | 'epic' | null>(null);

	$effect(() => {
		nameDraft = sessionStore.user?.name ?? '';
	});

	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);
	let nameChanged = $derived(
		Boolean(sessionStore.user) && nameDraft.trim() !== '' && nameDraft.trim() !== sessionStore.user?.name
	);

	let epicUpdatedLabel = $derived.by(() => {
		const ts = sessionStore.epicLastSyncedAt;
		if (!ts) return null;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(ts));
	});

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

	async function disconnect(platform: 'steam' | 'epic') {
		disconnecting = platform;
		try {
			await (platform === 'steam' ? sessionStore.disconnectSteam() : sessionStore.disconnectEpic());
		} finally {
			disconnecting = null;
			confirmingDisconnect = null;
		}
	}

	async function signOut() {
		await sessionStore.logout();
		void goto('/');
	}
</script>

<svelte:head>
	<title>Account · QuickCoop</title>
</svelte:head>

<div class="app-screen grained min-h-screen pt-7 pb-16 text-foreground">
	<div class="mx-auto max-w-400 px-5 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	<div class="mx-auto mt-10 flex max-w-250 flex-col gap-8 px-5 sm:px-10">
		<h1 class="px-1 text-4xl font-bold tracking-tight">Account</h1>

		<div
			class="flex flex-col gap-14 rounded-3xl bg-surface-raised px-6 py-8 shadow-panel sm:px-10 sm:py-10"
		>

		<section class="flex flex-wrap gap-x-12 gap-y-4">
			<div class="flex flex-[1_1_220px] flex-col gap-1.5">
				<h2 class="text-[17px] font-semibold">Profile</h2>
				<p class="text-sm text-muted-foreground">How friends on QuickCoop see you.</p>
			</div>
			<div class="flex flex-[999_1_420px] flex-col gap-4">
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
								<button type="submit" disabled={savingName} class="settings-btn">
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
						<button type="button" onclick={() => (authOpen = true)} class="settings-btn">
							Sign in
						</button>
					</div>
				{/if}
			</div>
		</section>

		<section class="flex flex-wrap gap-x-12 gap-y-4">
			<div class="flex flex-[1_1_220px] flex-col gap-1.5">
				<h2 class="text-[17px] font-semibold">Stores</h2>
				<p class="text-sm text-muted-foreground">Where your games come from.</p>
			</div>
			<div class="flex flex-[999_1_420px] flex-col gap-7">
				<div class="flex flex-col gap-3">
					<div class="flex flex-wrap items-center gap-3.5">
						<img src={PLATFORM_ICONS.steam.src} alt="" class="h-7 w-7 invert" />
						<span class="flex flex-1 flex-col gap-0.5">
							<span class="text-[15px] font-semibold">Steam</span>
							<span class="text-[13px] text-muted-foreground">
								{sessionStore.steamId ? 'Connected' : 'Not connected'}
							</span>
						</span>
						{#if sessionStore.steamId && confirmingDisconnect === 'steam'}
							<button
								type="button"
								onclick={() => (confirmingDisconnect = null)}
								disabled={disconnecting === 'steam'}
								class="settings-btn is-ghost"
							>
								Cancel
							</button>
							<button
								type="button"
								onclick={() => void disconnect('steam')}
								disabled={disconnecting === 'steam'}
								class="settings-btn is-danger"
							>
								{disconnecting === 'steam' ? 'Disconnecting' : 'Disconnect Steam'}
							</button>
						{:else if sessionStore.steamId}
							<button
								type="button"
								onclick={() => (confirmingDisconnect = 'steam')}
								class="settings-btn is-ghost is-danger"
							>
								Disconnect
							</button>
						{:else}
							<button type="button" onclick={() => (steamOpen = true)} class="settings-btn">
								Connect
							</button>
						{/if}
					</div>
					{#if sessionStore.steamId}
						<div class="flex items-center justify-between gap-4 pl-10.5">
							<span class="flex flex-col gap-0.5">
								<span class="text-sm">Include the family library</span>
								<span class="text-[13px] text-muted-foreground">Soon</span>
							</span>
							<Switch checked={false} disabled label="Include the Steam family library" />
						</div>
						<div class="flex items-center justify-between gap-4 pl-10.5">
							<span class="flex flex-col gap-0.5">
								<span class="text-sm">Second account</span>
								<span class="text-[13px] text-muted-foreground">Soon</span>
							</span>
							<button type="button" disabled class="settings-btn">Add</button>
						</div>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-3.5">
					<img src={PLATFORM_ICONS.epic.src} alt="" class="h-7 w-7 invert" />
					<span class="flex flex-1 flex-col gap-0.5">
						<span class="text-[15px] font-semibold">Epic Games</span>
						{#if !sessionStore.epicAccountId}
							<span class="text-[13px] text-muted-foreground">Not connected</span>
						{:else if sessionStore.epicNeedsResync}
							<span class="text-[13px] text-amber-200">Needs update</span>
						{:else}
							{#if sessionStore.epicDisplayName}
								<span class="text-[13px] text-muted-foreground">{sessionStore.epicDisplayName}</span>
							{/if}
							{#if epicUpdatedLabel}
								<span class="text-[13px] text-muted-foreground">Updated {epicUpdatedLabel}</span>
							{/if}
						{/if}
					</span>
					{#if sessionStore.epicAccountId && confirmingDisconnect === 'epic'}
						<button
							type="button"
							onclick={() => (confirmingDisconnect = null)}
							disabled={disconnecting === 'epic'}
							class="settings-btn is-ghost"
						>
							Cancel
						</button>
						<button
							type="button"
							onclick={() => void disconnect('epic')}
							disabled={disconnecting === 'epic'}
							class="settings-btn is-danger"
						>
							{disconnecting === 'epic' ? 'Disconnecting' : 'Disconnect Epic'}
						</button>
					{:else}
						<button type="button" onclick={() => (epicOpen = true)} class="settings-btn">
							{sessionStore.epicAccountId ? 'Update' : 'Connect'}
						</button>
					{/if}
					{#if sessionStore.epicAccountId && confirmingDisconnect !== 'epic'}
						<button
							type="button"
							onclick={() => (confirmingDisconnect = 'epic')}
							class="settings-btn is-ghost is-danger"
						>
							Disconnect
						</button>
					{/if}
				</div>

				<div class="flex items-center gap-3.5">
					<img src={PLATFORM_ICONS.xbox.src} alt="" class="h-7 w-7 invert" />
					<span class="flex flex-1 flex-col gap-0.5">
						<span class="text-[15px] font-semibold">Xbox Game Pass</span>
						<span class="text-[13px] text-muted-foreground">Counts the PC catalog as games you own</span>
					</span>
					<Switch
						checked={sessionStore.hasGamePass}
						label="I have Game Pass"
						onchange={() => sessionStore.toggleGamePass()}
					/>
				</div>

				<div class="flex items-center gap-3.5">
					<span class="flex h-7 w-7 items-center justify-center text-muted-foreground">
						<List class="h-5 w-5" />
					</span>
					<span class="flex flex-1 flex-col gap-0.5">
						<span class="text-[15px] font-semibold">Imported list</span>
						<span class="text-[13px] text-muted-foreground">
							{sessionStore.importedGames.length > 0
								? `${sessionStore.importedGames.length} games`
								: 'No games imported'}
						</span>
					</span>
					<button type="button" onclick={() => (importOpen = true)} class="settings-btn">
						{sessionStore.importedGames.length > 0 ? 'Edit' : 'Import'}
					</button>
				</div>

				<span class="pl-10.5 text-sm text-muted-foreground">GOG (planned)</span>
			</div>
		</section>

		<section class="flex flex-wrap gap-x-12 gap-y-4">
			<div class="flex flex-[1_1_220px] flex-col gap-1.5">
				<h2 class="text-[17px] font-semibold">Your PC</h2>
				<p class="text-sm text-muted-foreground">Used to point out games your PC might not run.</p>
			</div>
			<div class="flex flex-[999_1_420px] items-center justify-between gap-4">
				<span class="flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
					<span>{specs.os}</span>
					<span>GPU tier {specs.gpuTier}</span>
					<span>{specs.ramGb} GB RAM</span>
				</span>
				<button type="button" onclick={() => (specsOpen = true)} class="settings-btn">Edit</button>
			</div>
		</section>

		{#if sessionStore.user}
			<section class="flex flex-wrap gap-x-12 gap-y-4">
				<div class="flex-[1_1_220px]">
					<h2 class="text-[17px] font-semibold">Leave QuickCoop</h2>
				</div>
				<div class="flex flex-[999_1_420px] flex-wrap items-center gap-3">
					<button type="button" onclick={() => void signOut()} class="settings-btn is-outline">
						Sign out
					</button>
					<button type="button" disabled class="settings-btn is-ghost is-danger">
						Delete account
					</button>
					<span class="text-[13px] text-muted-foreground">Soon</span>
				</div>
				</section>
			{/if}
		</div>
	</div>
</div>

<AuthDialog bind:open={authOpen} />
<SteamConnectDialog bind:open={steamOpen} />
<EpicConnectDialog bind:open={epicOpen} />
<ImportGamesDialog bind:open={importOpen} />
<SpecsDialog bind:open={specsOpen} />

<style>
	.settings-btn {
		height: 2.5rem;
		cursor: pointer;
		border-radius: 9999px;
		padding: 0 1rem;
		font-size: 14px;
		white-space: nowrap;
		background: color-mix(in oklch, var(--foreground) 10%, transparent);
		transition: background 0.2s;
	}

	.settings-btn:hover:not(:disabled) {
		background: color-mix(in oklch, var(--foreground) 16%, transparent);
	}

	.settings-btn:active:not(:disabled) {
		background: color-mix(in oklch, var(--foreground) 22%, transparent);
	}

	.settings-btn:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.settings-btn.is-ghost {
		background: transparent;
		color: color-mix(in oklch, var(--foreground) 82%, transparent);
	}

	.settings-btn.is-ghost:hover:not(:disabled) {
		background: color-mix(in oklch, var(--foreground) 10%, transparent);
	}

	.settings-btn.is-danger {
		color: var(--danger-ink);
	}

	.settings-btn.is-danger:not(.is-ghost) {
		background: color-mix(in oklch, var(--destructive) 18%, transparent);
	}

	.settings-btn.is-danger:hover:not(:disabled) {
		background: color-mix(in oklch, var(--destructive) 24%, transparent);
	}

	.settings-btn.is-danger:active:not(:disabled) {
		background: color-mix(in oklch, var(--destructive) 32%, transparent);
	}

	.settings-btn.is-outline {
		height: 2.75rem;
		padding: 0 1.25rem;
		background: transparent;
		box-shadow: inset 0 0 0 1.5px var(--border);
	}
</style>
