<script lang="ts">
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';
</script>

<AccountSection title="Leave QuickCoop" bodyClass="flex flex-wrap items-center gap-3">
	<button type="button" onclick={() => void sessionStore.logout()} class="pill-btn is-outline">
		Sign out
	</button>
	<button type="button" disabled class="pill-btn is-ghost is-danger">
		Delete account
	</button>
	<span class="text-[13px] text-muted-foreground">Soon</span>
</AccountSection>
