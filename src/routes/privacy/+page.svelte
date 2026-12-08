<script lang="ts">
	import { ArrowLeft, Database, Gamepad2, HardDrive, KeyRound, ShieldCheck, Trash2 } from '@lucide/svelte';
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
			<div
				class="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
			>
				<ShieldCheck class="h-3.5 w-3.5" />
				Privacy Policy
			</div>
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
					<h2 class="text-lg font-semibold">Steam OpenID & Public Profile</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					When you sign in with Steam OpenID, Steam shares only your numeric SteamID64 — QCoop never
					sees or stores your Steam password. We use Steam's public Web API in read-only mode to
					fetch your public owned games, public friends list, and store metadata so you can compare
					libraries. Profiles set to private on Steam remain unreadable until you change your Steam
					privacy settings.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<KeyRound class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Epic Games OAuth & Encrypted Token Storage</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					Connecting Epic Games exchanges your short-lived authorization code for OAuth access and
					refresh tokens. Those tokens are encrypted on the server using
					<strong class="text-foreground">AES-256-GCM</strong> before being stored in our Turso
					database (either linked to your QCoop account or in a temporary HTTP-only cookie-backed
					session if you browse without an account). Tokens are used exclusively to read your Epic
					library and friends list. Because Epic keeps friend libraries private, an Epic friend's
					library is only visible to you if that friend has also linked their Epic account on QCoop.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Database class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Optional QCoop Account (Better Auth)</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					Creating a QCoop account is completely optional. If you sign up with email and password,
					authentication is handled by Better Auth with hashed credentials stored in Turso. Your
					account stores your display name, email, linked Steam/Epic identifiers, and optional PC
					hardware specs so your setup syncs across devices.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<HardDrive class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Local Browser Storage</h2>
				</div>
				<p class="text-sm leading-relaxed text-muted-foreground">
					To support guest usage and fast page loads, QCoop saves your Steam ID, Epic account ID,
					Xbox Game Pass toggle, manually imported games, and optional PC specs in your browser's
					<code class="rounded bg-muted px-1 py-0.5 text-xs">localStorage</code>. This data stays on
					your device unless you sign in to sync it.
				</p>
			</section>

			<section class="rounded-2xl border border-border bg-card/80 p-6 backdrop-blur-xs">
				<div class="mb-3 flex items-center gap-2.5">
					<Trash2 class="h-5 w-5 text-primary" />
					<h2 class="text-lg font-semibold">Disconnect & Deletion Rights</h2>
				</div>
				<ul class="list-inside list-disc space-y-1.5 text-sm leading-relaxed text-muted-foreground">
					<li>
						<strong class="text-foreground">Instant platform disconnect:</strong> Clicking
						"Disconnect" in the Steam or Epic dialog immediately deletes your stored tokens and
						external account links from Turso and clears them from local storage.
					</li>
					<li>
						<strong class="text-foreground">Clear local data:</strong> You can clear browser
						storage at any time to remove guest connections, imported games, and saved specs.
					</li>
					<li>
						<strong class="text-foreground">Account deletion:</strong> You can request complete
						deletion of your QCoop account and all associated records at any time.
					</li>
				</ul>
			</section>
		</div>
	</main>

	<SiteFooter />
</div>
