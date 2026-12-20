<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { navigating } from '$app/state';
	import { QueryClientProvider } from '@tanstack/svelte-query';
	import '../app.css';
	import SteamAccessDialog from '$lib/components/account/SteamAccessDialog.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import ImportGamesDialog from '$lib/components/landing/ImportGamesDialog.svelte';
	import StoreConnectDialog from '$lib/components/landing/StoreConnectDialog.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import type { AccountStore } from '$lib/platforms';
	import { queryClient } from '$lib/query-client.svelte';
	import { sessionStore, type GlobalDialog } from '$lib/stores/session.svelte';

	let { children }: { children: Snippet } = $props();
	let storeDialog = $state<AccountStore>('steam');

	$effect.pre(() => {
		if (sessionStore.activeDialog === 'steam' || sessionStore.activeDialog === 'epic') {
			storeDialog = sessionStore.activeDialog;
		}
	});

	function openBinding(dialog: GlobalDialog) {
		return {
			get: () => sessionStore.activeDialog === dialog,
			set: (open: boolean) => {
				if (open) sessionStore.activeDialog = dialog;
				else if (sessionStore.activeDialog === dialog) sessionStore.activeDialog = null;
			}
		};
	}

	const authBinding = openBinding('auth');
	const importBinding = openBinding('import');
	const familyBinding = openBinding('family');
	const accessBinding = openBinding('steam-access');
	const specsBinding = openBinding('specs');

	onMount(() => {
		void sessionStore.hydrate();
	});

	afterNavigate(() => {
		const root = document.documentElement;
		root.style.removeProperty('--grain');
		const grain = getComputedStyle(root).getPropertyValue('--grain');
		const seed = Math.floor(Math.random() * 10_000);
		root.style.setProperty('--grain', grain.replace("seed='0'", `seed='${seed}'`));
	});
</script>

<svelte:head>
	<title>{m.app_title()}</title>
	<meta name="description" content={m.app_description()} />
</svelte:head>

{#if navigating.to}
	<div
		class="pointer-events-none fixed top-0 left-0 z-50 h-0.5 w-full animate-pulse bg-secondary"
		role="progressbar"
		aria-label={m.app_loading_page()}
	></div>
{/if}

<QueryClientProvider client={queryClient}>
	{@render children()}

	<AuthDialog bind:open={authBinding.get, authBinding.set} />
	<StoreConnectDialog
		store={storeDialog}
		bind:open={
			() => sessionStore.activeDialog === 'steam' || sessionStore.activeDialog === 'epic',
			(open) => {
				if (!open && (sessionStore.activeDialog === 'steam' || sessionStore.activeDialog === 'epic')) {
					sessionStore.activeDialog = null;
				}
			}
		}
	/>
	<ImportGamesDialog bind:open={importBinding.get, importBinding.set} />
	<SteamFamilyDialog bind:open={familyBinding.get, familyBinding.set} />
	<SteamAccessDialog bind:open={accessBinding.get, accessBinding.set} />
	<SpecsDialog bind:open={specsBinding.get, specsBinding.set} />
</QueryClientProvider>
