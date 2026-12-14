<script lang="ts">
	import { Plus } from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import type { SteamProfile } from '$lib/api-client';
	import { getInitials } from '$lib/domain/friends';
	import { familyStore } from '$lib/stores/family.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	/** Steam Families hold six accounts. */
	const MAX_MEMBERS = 6;

	let others = $state<SteamProfile[]>([]);
	let query = $state('');
	let lookup = $state('');
	let looking = $state(false);
	let lookupNotice = $state<string | null>(null);
	/** A family read from Steam is shown as Steam reported it until the player edits it by hand. */
	let editingByHand = $state(false);
	let token = $state('');

	/** Signed in to Steam, this page shows the web key that the family reader needs. */
	const STEAM_KEY_PAGE = 'https://store.steampowered.com/pointssummary/ajaxgetasyncconfig';

	// Start from the saved family each time the dialog opens.
	$effect(() => {
		if (!open) return;
		others = (familyStore.own?.members ?? []).filter((m) => m.steamId !== sessionStore.steamId);
		query = '';
		lookup = '';
		lookupNotice = null;
		editingByHand = false;
		token = '';
		familyStore.error = null;
	});

	let synced = $derived(familyStore.own?.source === 'steam_sync' && !editingByHand);
	let syncedOn = $derived(
		familyStore.own?.syncedAt
			? new Date(familyStore.own.syncedAt).toLocaleDateString(undefined, {
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				})
			: null
	);

	let full = $derived(others.length + 1 >= MAX_MEMBERS);
	let memberIds = $derived(new Set(others.map((m) => m.steamId)));

	/** Steam friends that can be added, filtered by name. */
	let steamFriends = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return friendsStore.friends
			.flatMap((profile) => profile.identities.filter((id) => id.platform === 'steam'))
			.filter((id) => !memberIds.has(id.accountId))
			.filter((id) => !q || id.displayName.toLowerCase().includes(q));
	});

	function add(profile: SteamProfile) {
		if (full || memberIds.has(profile.steamId) || profile.steamId === sessionStore.steamId) return;
		others = [...others, profile];
	}

	function remove(steamId: string) {
		others = others.filter((m) => m.steamId !== steamId);
	}

	async function find(event: SubmitEvent) {
		event.preventDefault();
		const value = lookup.trim();
		if (!value || looking) return;
		looking = true;
		lookupNotice = null;
		try {
			const profile = await familyStore.findAccount(value);
			if (!profile) {
				lookupNotice = 'No Steam account found for that.';
			} else if (profile.steamId === sessionStore.steamId) {
				lookupNotice = 'That is your own account. It is always in the family.';
			} else if (memberIds.has(profile.steamId)) {
				lookupNotice = `${profile.name} is already in the family.`;
			} else {
				add(profile);
				lookup = '';
			}
		} catch (err: unknown) {
			lookupNotice = err instanceof Error ? err.message : 'Could not look up that account.';
		} finally {
			looking = false;
		}
	}

	async function save() {
		if (await familyStore.save(others.map((m) => m.steamId))) open = false;
	}

	async function readFromSteam(event: SubmitEvent) {
		event.preventDefault();
		const value = token.trim();
		if (!value) return;
		const ok = await familyStore.syncFromSteam(value);
		// The key is only needed for that one request.
		token = '';
		if (ok) {
			editingByHand = false;
			others = (familyStore.own?.members ?? []).filter((m) => m.steamId !== sessionStore.steamId);
		}
	}

	async function removeFamily() {
		if (await familyStore.remove()) open = false;
	}
</script>

{#snippet member(profile: SteamProfile, removable: boolean)}
	<li class="flex min-h-11 items-center gap-3 px-1">
		<Avatar
			seed={profile.steamId}
			initials={getInitials(profile.name)}
			url={profile.avatar}
			class="h-8 w-8 text-xs"
		/>
		<span class="flex min-w-0 flex-1 flex-col">
			<span class="truncate text-[15px]">{profile.name}</span>
			{#if profile.isPrivate && !synced}
				<span class="text-[13px] text-amber-200">Private profile, lends nothing</span>
			{/if}
		</span>
		{#if removable}
			<button
				type="button"
				onclick={() => remove(profile.steamId)}
				class="h-8 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15"
			>
				Remove
			</button>
		{:else}
			<span class="px-3 text-[13px] text-muted-foreground">You</span>
		{/if}
	</li>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	<div class="flex max-h-[85vh] flex-col gap-5 p-5 sm:p-6">
		<div class="flex flex-col gap-1.5 pr-8">
			<h2 class="text-lg font-semibold">Steam family</h2>
			<p class="text-sm text-muted-foreground">
				{#if synced}
					{familyStore.own?.name ?? 'Your family'} as Steam listed it{syncedOn ? ` on ${syncedOn}` : ''}.
					Games it can lend you count as yours, one player per copy.
				{:else}
					Add the accounts in your Steam family. Games they can lend you count as yours, one player
					per copy.
				{/if}
			</p>
		</div>

		<section aria-labelledby="family-members" class="flex flex-col gap-1">
			<h3 id="family-members" class="px-1 text-[13px] text-muted-foreground">
				Members ({others.length + 1} of {MAX_MEMBERS})
			</h3>
			<ul>
				{#if sessionStore.steamId}
					{@render member(
						familyStore.own?.members.find((m) => m.steamId === sessionStore.steamId) ?? {
							steamId: sessionStore.steamId,
							name: sessionStore.user?.name ?? 'Your account',
							avatar: null,
							isPrivate: false
						},
						false
					)}
				{/if}
				{#each others as profile (profile.steamId)}
					{@render member(profile, !synced)}
				{/each}
			</ul>
		</section>

		{#if !full && !synced}
			<section aria-labelledby="family-add" class="flex shrink-0 flex-col gap-3">
				<h3 id="family-add" class="px-1 text-[13px] text-muted-foreground">Add from your Steam friends</h3>
				<SearchField bind:value={query} label="Search Steam friends" />
				<ul class="-mx-2 flex max-h-56 shrink-0 flex-col gap-0.5 overflow-y-auto px-2">
					{#each steamFriends as identity (identity.accountId)}
						<li>
							<button
								type="button"
								onclick={() =>
									add({
										steamId: identity.accountId,
										name: identity.displayName,
										avatar: identity.avatar ?? null,
										isPrivate: identity.isPrivate ?? false
									})}
								class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10"
							>
								<Avatar
									seed={identity.accountId}
									initials={getInitials(identity.displayName)}
									url={identity.avatar}
									class="h-8 w-8 text-xs"
								/>
								<span class="min-w-0 flex-1 truncate text-[15px]">{identity.displayName}</span>
								<span
									aria-hidden="true"
									class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-foreground/60"
								>
									<Plus class="h-3.5 w-3.5" />
								</span>
							</button>
						</li>
					{:else}
						<li class="py-6 text-center text-[13px] text-muted-foreground">
							{query ? 'No Steam friends match that name.' : 'No Steam friends to add.'}
						</li>
					{/each}
				</ul>

				<form onsubmit={find} class="flex flex-col gap-2">
					<label for="family-lookup" class="px-1 text-[13px] text-muted-foreground">
						Or add by Steam profile link, custom URL or SteamID
					</label>
					<div class="flex gap-2">
						<input
							id="family-lookup"
							bind:value={lookup}
							autocomplete="off"
							placeholder="steamcommunity.com/id/name"
							class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
						/>
						<button type="submit" disabled={!lookup.trim() || looking} class="pill-btn">
							{looking ? 'Finding…' : 'Add'}
						</button>
					</div>
				</form>
			</section>
		{/if}

		<details class="group rounded-2xl px-1 text-sm">
			<summary
				class="cursor-pointer list-none text-[13px] text-muted-foreground transition-colors hover:text-foreground"
			>
				{synced ? 'Update from Steam' : 'Or read the family from Steam (advanced)'}
			</summary>
			<form onsubmit={readFromSteam} class="mt-3 flex flex-col gap-3">
				<p class="text-[13px] text-muted-foreground">
					Steam lists every member and shared game, private profiles included. It needs a key from
					your Steam account that works for 24 hours. QuickCoop uses it once and does not keep it.
				</p>
				<ol class="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-muted-foreground">
					<li>
						Signed in to Steam in this browser, open
						<a
							href={STEAM_KEY_PAGE}
							target="_blank"
							rel="noopener noreferrer"
							class="text-foreground underline underline-offset-2 hover:text-secondary"
							>this Steam page</a
						>.
					</li>
					<li>Copy the text after <span class="text-foreground">"webapi_token":</span>, without the quotes.</li>
				</ol>
				<div class="flex gap-2">
					<input
						type="password"
						bind:value={token}
						autocomplete="off"
						spellcheck="false"
						aria-label="Steam key"
						placeholder="Paste the key"
						class="h-11 min-w-0 flex-1 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
					/>
					<button type="submit" disabled={!token.trim() || familyStore.saving} class="pill-btn">
						{familyStore.saving ? 'Reading…' : 'Read family'}
					</button>
				</div>
			</form>
		</details>

		{#if familyStore.error}
			<p role="alert" class="px-1 text-[13px] text-red-300">{familyStore.error}</p>
		{:else if lookupNotice}
			<p role="status" class="px-1 text-[13px] text-muted-foreground">{lookupNotice}</p>
		{:else if full}
			<p class="px-1 text-[13px] text-muted-foreground">
				Steam families hold up to {MAX_MEMBERS} accounts.
			</p>
		{/if}

		<div class="flex flex-wrap items-center justify-end gap-2">
			{#if familyStore.own}
				<button
					type="button"
					onclick={removeFamily}
					disabled={familyStore.saving}
					class="pill-btn is-danger is-ghost mr-auto"
				>
					Remove family
				</button>
			{/if}
			{#if synced}
				<button type="button" onclick={() => (editingByHand = true)} class="pill-btn is-ghost">
					Edit by hand
				</button>
			{:else}
			<button
				type="button"
				onclick={save}
				disabled={familyStore.saving || others.length === 0}
				class="h-11 shrink-0 cursor-pointer rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
			>
				{familyStore.saving ? 'Saving…' : 'Save family'}
			</button>
			{/if}
		</div>
	</div>
</Modal>
