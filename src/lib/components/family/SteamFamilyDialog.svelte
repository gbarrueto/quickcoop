<script lang="ts">
	import { ArrowLeft, Download, Plus, Search } from '@lucide/svelte';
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
	const STEAM_STORE = 'https://store.steampowered.com';

	/** The family, or the import from Steam. */
	let view = $state<'family' | 'import'>('family');
	let others = $state<SteamProfile[]>([]);
	let query = $state('');
	let looking = $state(false);
	let notice = $state<string | null>(null);
	/** A family read from Steam is shown as Steam reported it until the player edits it by hand. */
	let editingByHand = $state(false);
	let sessionKey = $state('');

	// Start from the saved family each time the dialog opens.
	$effect(() => {
		if (!open) return;
		view = 'family';
		resetMembers();
		query = '';
		notice = null;
		editingByHand = false;
		sessionKey = '';
		familyStore.error = null;
	});

	function resetMembers() {
		others = (familyStore.own?.members ?? []).filter((m) => m.steamId !== sessionStore.steamId);
	}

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
	let ownMember = $derived(
		sessionStore.steamId
			? (familyStore.own?.members.find((m) => m.steamId === sessionStore.steamId) ?? {
					steamId: sessionStore.steamId,
					name: sessionStore.user?.name ?? 'Your account',
					avatar: null,
					isPrivate: false
				})
			: null
	);

	/** Steam friends that can be added, filtered by name. */
	let steamFriends = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return friendsStore.friends
			.flatMap((profile) => profile.identities.filter((id) => id.platform === 'steam'))
			.filter((id) => !memberIds.has(id.accountId) && id.accountId !== sessionStore.steamId)
			.filter((id) => !q || id.displayName.toLowerCase().includes(q));
	});

	function add(profile: SteamProfile) {
		if (full || memberIds.has(profile.steamId) || profile.steamId === sessionStore.steamId) return;
		others = [...others, profile];
		query = '';
		notice = null;
	}

	function remove(steamId: string) {
		others = others.filter((m) => m.steamId !== steamId);
	}

	/** Looks the search text up on Steam as a profile link, custom URL or SteamID. */
	async function findOnSteam() {
		const value = query.trim();
		if (!value || looking) return;
		looking = true;
		notice = null;
		try {
			const profile = await familyStore.findAccount(value);
			if (!profile) notice = 'No Steam account found for that.';
			else if (profile.steamId === sessionStore.steamId) notice = 'That is your own account.';
			else if (memberIds.has(profile.steamId)) notice = `${profile.name} is already a member.`;
			else add(profile);
		} catch (err: unknown) {
			notice = err instanceof Error ? err.message : 'Could not look up that account.';
		} finally {
			looking = false;
		}
	}

	async function save() {
		if (await familyStore.save(others.map((m) => m.steamId))) open = false;
	}

	async function removeFamily() {
		if (await familyStore.remove()) open = false;
	}

	async function importFromSteam(event: SubmitEvent) {
		event.preventDefault();
		const value = sessionKey.trim();
		if (!value) return;
		const ok = await familyStore.syncFromSteam(value);
		// The key is only needed for that one request.
		sessionKey = '';
		if (ok) {
			editingByHand = false;
			resetMembers();
			view = 'family';
		}
	}

	function openImport() {
		familyStore.error = null;
		view = 'import';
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
		{#if profile.steamId === sessionStore.steamId}
			<span class="px-3 text-[13px] text-muted-foreground">You</span>
		{:else if removable}
			<button
				type="button"
				onclick={() => remove(profile.steamId)}
				class="h-8 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15"
			>
				Remove
			</button>
		{/if}
	</li>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
	{#if view === 'family'}
		<div class="flex flex-col gap-5 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<div class="flex flex-wrap items-center justify-between gap-3">
					<h2 class="text-lg font-semibold">Steam family</h2>
					<button type="button" onclick={openImport} class="pill-btn is-sm gap-1.5">
						<Download class="h-3.5 w-3.5" />
						{synced ? 'Update from Steam' : 'Import from Steam'}
					</button>
				</div>
				<p class="text-sm text-muted-foreground">
					{#if synced}
						{familyStore.own?.name ?? 'Your family'} as Steam listed it{syncedOn
							? ` on ${syncedOn}`
							: ''}. Games it can lend you count as yours, one player per copy.
					{:else}
						Games your family can lend you count as yours, one player per copy.
					{/if}
				</p>
			</div>

			<section aria-labelledby="family-members" class="flex flex-col gap-1">
				<h3 id="family-members" class="px-1 text-[13px] text-muted-foreground">
					Members ({others.length + 1} of {MAX_MEMBERS})
				</h3>
				<ul>
					{#if ownMember}
						{@render member(ownMember, false)}
					{/if}
					{#each others as profile (profile.steamId)}
						{@render member(profile, !synced)}
					{/each}
				</ul>
			</section>

			{#if !synced && !full}
				<section aria-label="Add members" class="flex shrink-0 flex-col gap-2">
					<SearchField
						bind:value={query}
						label="Search Steam friends, or paste a Steam profile link or SteamID"
						placeholder="Search friends or paste a Steam link"
					/>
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
									<Plus aria-hidden="true" class="h-4 w-4 shrink-0 text-foreground/60" />
								</button>
							</li>
						{/each}
						{#if query.trim()}
							<li>
								<button
									type="button"
									onclick={findOnSteam}
									disabled={looking}
									class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10 disabled:cursor-wait"
								>
									<span
										class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground/10"
									>
										<Search class="h-4 w-4 text-foreground/70" />
									</span>
									<span class="min-w-0 flex-1 truncate text-[15px]">
										{looking ? 'Looking up…' : `Find “${query.trim()}” on Steam`}
									</span>
								</button>
							</li>
						{:else if steamFriends.length === 0}
							<li class="py-6 text-center text-[13px] text-muted-foreground">
								No Steam friends to add.
							</li>
						{/if}
					</ul>
				</section>
			{/if}

			{#if familyStore.error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{familyStore.error}</p>
			{:else if notice}
				<p role="status" class="px-1 text-[13px] text-muted-foreground">{notice}</p>
			{:else if full && !synced}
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
	{:else}
		<form onsubmit={importFromSteam} class="flex flex-col gap-5 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<button
					type="button"
					onclick={() => (view = 'family')}
					class="pill-btn is-sm is-ghost gap-1.5 self-start"
				>
					<ArrowLeft class="h-3.5 w-3.5" />
					Back
				</button>
				<h2 class="text-lg font-semibold">Import from Steam</h2>
				<p class="text-sm text-muted-foreground">
					Steam lists every member and shared game, private profiles included. This uses your Steam
					session key, which
					<strong class="hl-caution">gives access to your Steam account for about a day</strong>.
					QuickCoop
					<strong class="hl-safe">uses it once to read your family and does not keep it</strong>.
				</p>
			</div>

			<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
				<li>
					Open
					<a
						href={STEAM_STORE}
						target="_blank"
						rel="noopener noreferrer"
						class="text-foreground underline underline-offset-2 hover:text-secondary"
						>the Steam store</a
					>
					in this browser, signed in to your Steam account.
				</li>
				<li>
					Press <strong class="hl">F12</strong>, then open
					<strong class="hl">Application, Cookies, store.steampowered.com</strong>.
				</li>
				<li>Copy the value of <strong class="hl">steamLoginSecure</strong>.</li>
			</ol>

			<input
				type="password"
				bind:value={sessionKey}
				autocomplete="off"
				spellcheck="false"
				aria-label="steamLoginSecure value"
				placeholder="Paste the steamLoginSecure value"
				class="h-11 min-w-0 rounded-full bg-background/70 px-4 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>

			{#if familyStore.error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{familyStore.error}</p>
			{/if}

			<button
				type="submit"
				disabled={!sessionKey.trim() || familyStore.saving}
				class="h-11 shrink-0 cursor-pointer self-end rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
			>
				{familyStore.saving ? 'Reading…' : 'Read family'}
			</button>
		</form>
	{/if}
</Modal>
