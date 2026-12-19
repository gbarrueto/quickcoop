<script lang="ts">
	import { Gamepad2 } from '@lucide/svelte';
</script>

<footer class="relative z-10 border-t border-border px-6 py-12 lg:px-12">
	<div class="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 md:flex-row">
		<div class="flex items-center gap-2">
			<div class="flex h-8 w-8 items-center justify-center rounded bg-primary">
				<Gamepad2 class="h-4 w-4 text-primary-foreground" />
			</div>
			<span class="font-semibold">QCoop</span>
		</div>
		<p class="text-sm text-muted-foreground">Computines • 2026</p>
		<nav aria-label="Footer" class="flex items-center gap-5">
			<a
				href="/help/steam"
				class="text-sm text-muted-foreground transition-colors hover:text-primary"
			>
				Steam guides
			</a>
			<a
				href="/privacy"
				class="text-sm text-muted-foreground transition-colors hover:text-primary"
			>
				Privacy Policy
			</a>
		</nav>
	</div>
</footer>
