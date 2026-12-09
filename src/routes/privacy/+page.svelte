<script lang="ts">
	import { ArrowLeft, Database, Gamepad2, HardDrive, KeyRound, Trash2 } from '@lucide/svelte';
	import BackgroundEffects from '$lib/components/landing/BackgroundEffects.svelte';
	import SiteFooter from '$lib/components/landing/SiteFooter.svelte';
</script>

<svelte:head>
	<title>Privacy Policy — QCoop</title>
</svelte:head>

<div class="relative min-h-screen bg-background text-foreground">
	<BackgroundEffects />

	<header class="relative z-10 border-b border-border bg-black/30 backdrop-blur-xs">
		<div class="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
			<a href="/" class="flex items-center gap-2">
				<div class="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
					<Gamepad2 class="h-5 w-5 text-primary-foreground" />
				</div>
				<span class="text-lg font-bold tracking-tight">QCoop</span>
			</a>

			<a
				href="/"
				class="inline-flex items-center gap-2 rounded-lg border border-border bg-background/50 px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted"
			>
				<ArrowLeft class="h-4 w-4" />
				Back to Home
			</a>
		</div>
	</header>

	<main class="relative z-10 mx-auto max-w-4xl space-y-8 px-6 py-12">
		<div class="space-y-3">
			<h1 class="text-3xl font-bold tracking-tight md:text-4xl">How QCoop Handles Your Data</h1>
			<p class="max-w-2xl text-sm text-muted-foreground">
				QCoop is built to help you and your friends find shared multiplayer games with minimal data
				collection. We only access what is needed to match libraries and never sell your personal
				information.
			</p>
		</div>

		<div class="grid gap-5">
			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<img src="/steam-svgrepo-com.svg" alt="Steam" class="h-5 w-5" />
					<h2 class="text-lg font-semibold">Steam Sign-In & Public Profile</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					When you sign in with Steam, Steam shares only your public Steam ID — QCoop never sees or
					stores your Steam password. We read your public owned games, public friends list, and
					store details so you can compare libraries. Profiles set to private on Steam remain
					unreadable until you change your Steam privacy settings.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<KeyRound class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Epic Games Sync & Zero-Token Policy</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					Syncing Epic Games lets QCoop read your Epic library and friends list once. We exchange
					your authorization code solely in memory, save a snapshot of your games, friends, and last
					sync date, and immediately revoke the temporary session with Epic. QCoop never stores Epic
					access or refresh tokens. To update your Epic games or friends later, simply re-sync.
					Because Epic keeps friend libraries private, an Epic friend's library is only shared when
					both of you are mutual Epic friends in your latest syncs on QCoop. If you remove someone
					as a friend on Epic, re-sync Epic (or remove your Epic data) so the change takes effect.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Database class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Optional QCoop Account</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					Creating a QCoop account is completely optional. If you sign up with email and password,
					your credentials are stored securely on our servers. Your account saves your display name,
					email, linked Steam and Epic accounts, and optional PC hardware specs so your setup syncs
					across devices.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<HardDrive class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Browser Storage</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					To support guest usage and fast page loads, QCoop stores your Steam ID, Epic account ID,
					Xbox Game Pass toggle, manually imported games, and optional PC specs in your browser.
					This data stays on your device unless you sign in to sync it.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Trash2 class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Disconnecting & Clearing Your Data</h2>
				</div>
				<ul class="list-inside list-disc space-y-1.5 text-sm leading-relaxed text-muted-foreground">
					<li>
						<strong class="text-foreground">Instant platform removal:</strong> Clicking
						"Disconnect" or "Remove Epic data" immediately deletes your linked account metadata,
						synced Epic library, and synced friends snapshot from our servers and clears them from
						your browser.
					</li>
					<li>
						<strong class="text-foreground">Clear browser data:</strong> You can clear your
						browser's site data at any time to remove guest connections, imported games, and saved
						specs.
					</li>
				</ul>
			</section>
		</div>
	</main>

	<SiteFooter />
</div>
