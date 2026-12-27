<script lang="ts">
	import type { Component } from 'svelte';
	import Cookie from '@lucide/svelte/icons/cookie';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Globe from '@lucide/svelte/icons/globe';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Layers from '@lucide/svelte/icons/layers';
	import Puzzle from '@lucide/svelte/icons/puzzle';
	import UserRound from '@lucide/svelte/icons/user-round';
	import Users from '@lucide/svelte/icons/users';
	import * as m from '$lib/paraglide/messages.js';
	import { MAX_SECONDARY_ACCOUNTS, STORES } from '$lib/platforms';

	type Row = { label: () => string; body: () => string };
	type Section = {
		id: string;
		title: () => string;
		img?: string;
		Icon?: Component<{ class?: string }>;
		rows: Row[];
	};

	const read = m.privacy_row_read;
	const stored = m.privacy_row_stored;
	const visible = m.privacy_row_visible;
	const remove = m.privacy_row_remove;

	const OPTIONS: Section[] = [
		{
			id: 'steam',
			title: m.privacy_steam_title,
			img: STORES.steam.icon,
			rows: [
				{ label: read, body: m.privacy_steam_read },
				{ label: stored, body: m.privacy_steam_stored },
				{ label: visible, body: m.privacy_steam_visible },
				{ label: remove, body: m.privacy_steam_remove }
			]
		},
		{
			id: 'epic',
			title: m.privacy_epic_title,
			img: STORES.epic.icon,
			rows: [
				{ label: read, body: m.privacy_epic_read },
				{ label: stored, body: m.privacy_epic_stored },
				{ label: visible, body: m.privacy_epic_visible },
				{ label: remove, body: m.privacy_epic_remove }
			]
		},
		{
			id: 'steam-access',
			title: m.privacy_access_title,
			Icon: KeyRound,
			rows: [
				{ label: read, body: m.privacy_access_read },
				{ label: stored, body: m.privacy_access_stored },
				{ label: visible, body: m.privacy_access_visible },
				{ label: remove, body: m.privacy_access_remove }
			]
		},
		{
			id: 'connector',
			title: m.privacy_connector_title,
			Icon: Puzzle,
			rows: [
				{ label: m.privacy_connector_what_label, body: m.privacy_connector_what },
				{ label: m.privacy_connector_cookies_label, body: m.privacy_connector_cookies },
				{ label: m.privacy_connector_tabs_label, body: m.privacy_connector_tabs },
				{ label: m.privacy_connector_scripting_label, body: m.privacy_connector_scripting },
				{ label: m.privacy_connector_sites_label, body: m.privacy_connector_sites },
				{ label: remove, body: m.privacy_connector_remove }
			]
		},
		{
			id: 'account',
			title: m.privacy_account_title,
			Icon: UserRound,
			rows: [
				{ label: read, body: m.privacy_account_read },
				{ label: stored, body: m.privacy_account_stored },
				{ label: visible, body: m.privacy_account_visible },
				{ label: remove, body: m.privacy_account_remove }
			]
		},
		{
			id: 'family',
			title: m.privacy_family_title,
			Icon: Users,
			rows: [
				{ label: read, body: m.privacy_family_read },
				{ label: stored, body: m.privacy_family_stored },
				{ label: visible, body: m.privacy_family_visible },
				{ label: remove, body: m.privacy_family_remove }
			]
		},
		{
			id: 'additional-accounts',
			title: m.privacy_second_title,
			Icon: Layers,
			rows: [
				{ label: read, body: () => m.privacy_second_read({ max: MAX_SECONDARY_ACCOUNTS }) },
				{ label: stored, body: m.privacy_second_stored },
				{ label: visible, body: m.privacy_second_visible },
				{ label: remove, body: m.privacy_second_remove }
			]
		},
		{
			id: 'browser',
			title: m.privacy_local_title,
			Icon: HardDrive,
			rows: [
				{ label: read, body: m.privacy_local_read },
				{ label: stored, body: m.privacy_local_stored },
				{ label: visible, body: m.privacy_local_visible },
				{ label: remove, body: m.privacy_local_remove }
			]
		}
	];

	const GENERAL: Section[] = [
		{
			id: 'never-stored',
			title: m.privacy_never_title,
			Icon: EyeOff,
			rows: [
				{ label: m.privacy_never_passwords_label, body: m.privacy_never_passwords },
				{ label: m.privacy_never_epic_label, body: m.privacy_never_epic },
				{ label: m.privacy_never_steam_label, body: m.privacy_never_steam },
				{ label: m.privacy_never_friends_label, body: m.privacy_never_friends }
			]
		},
		{
			id: 'cookies',
			title: m.privacy_cookies_title,
			Icon: Cookie,
			rows: [
				{ label: m.privacy_cookie_session_label, body: m.privacy_cookie_session },
				{ label: () => 'qcoop_steam_proof', body: m.privacy_cookie_steam_proof },
				{ label: () => 'qcoop_steam_state', body: m.privacy_cookie_steam_state },
				{ label: () => 'qcoop_epic_session', body: m.privacy_cookie_epic_session },
				{ label: () => 'qcoop_locale', body: m.privacy_cookie_locale },
				{ label: m.privacy_cookie_site_data_label, body: m.privacy_cookie_site_data }
			]
		},
		{
			id: 'services',
			title: m.privacy_services_title,
			Icon: Globe,
			rows: [
				{ label: m.privacy_services_accounts_label, body: m.privacy_services_accounts },
				{ label: m.privacy_services_games_label, body: m.privacy_services_games }
			]
		}
	];

	const GROUPS = [
		{ id: 'options', heading: m.privacy_options_heading, sections: OPTIONS },
		{ id: 'general', heading: m.privacy_general_heading, sections: GENERAL }
	];
	const ALL_SECTIONS = [...OPTIONS, ...GENERAL];

	let activeId = $state(ALL_SECTIONS[0].id);

	$effect(() => {
		const inView = new Set<string>();
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) inView.add(entry.target.id);
					else inView.delete(entry.target.id);
				}
				const first = ALL_SECTIONS.find((section) => inView.has(section.id));
				if (first) activeId = first.id;
			},
			// The band below the sticky header and above the lower half of the viewport.
			{ rootMargin: '-96px 0px -55% 0px' }
		);
		for (const section of ALL_SECTIONS) {
			const el = document.getElementById(section.id);
			if (el) observer.observe(el);
		}
		return () => observer.disconnect();
	});
</script>

{#snippet sectionCard(section: Section)}
	<section
		id={section.id}
		aria-labelledby="{section.id}-title"
		class="scroll-mt-24 rounded-2xl border border-border bg-card p-6"
	>
		<div class="mb-4 flex items-center gap-2.5">
			{#if section.img}
				<img src={section.img} alt="" class="h-5 w-5" />
			{:else if section.Icon}
				<section.Icon class="h-5 w-5 text-primary" />
			{/if}
			<h3 id="{section.id}-title" class="text-lg font-semibold">{section.title()}</h3>
		</div>
		<dl class="divide-y divide-border text-sm leading-relaxed">
			{#each section.rows as row (row.label())}
				<div class="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[11rem_1fr] sm:gap-4">
					<dt class="font-medium break-words text-foreground">{row.label()}</dt>
					<dd class="text-muted-foreground">{row.body()}</dd>
				</div>
			{/each}
		</dl>
	</section>
{/snippet}

<svelte:head>
	<title>{m.privacy_page_title()}</title>
</svelte:head>

<main class="mx-auto max-w-6xl px-6 py-12">
	<div class="max-w-3xl space-y-3 lg:ml-[15rem]">
		<h1 class="text-3xl font-bold tracking-tight md:text-4xl">{m.privacy_heading()}</h1>
		<p class="text-sm text-muted-foreground">{m.privacy_intro()}</p>
	</div>

	<div class="mt-10 lg:grid lg:grid-cols-[12rem_minmax(0,48rem)] lg:gap-12">
		<nav
			aria-label={m.privacy_toc_aria()}
			class="mb-10 grid gap-6 border-b border-border pb-8 sm:grid-cols-2 lg:sticky lg:top-24 lg:mb-0 lg:max-h-[calc(100vh-7rem)] lg:grid-cols-1 lg:self-start lg:overflow-y-auto lg:border-b-0 lg:pb-0"
		>
			{#each GROUPS as group (group.id)}
				<div>
					<p class="mb-2 text-[13px] font-semibold text-foreground">{group.heading()}</p>
					<ul class="border-l border-border">
						{#each group.sections as section (section.id)}
							{@const active = section.id === activeId}
							<li>
								<a
									href="#{section.id}"
									aria-current={active ? 'location' : undefined}
									class={[
										'-ml-px block border-l py-1.5 pl-3 text-[13px] leading-snug transition-colors',
										active
											? 'border-primary text-foreground'
											: 'border-transparent text-muted-foreground hover:text-foreground'
									]}>{section.title()}</a
								>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</nav>

		<div class="space-y-12">
			{#each GROUPS as group (group.id)}
				<div class="space-y-5">
					<h2 class="text-xl font-semibold tracking-tight">{group.heading()}</h2>
					{#each group.sections as section (section.id)}
						{@render sectionCard(section)}
					{/each}
				</div>
			{/each}
		</div>
	</div>
</main>
