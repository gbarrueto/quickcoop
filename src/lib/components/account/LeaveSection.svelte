<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import AccountSection from './AccountSection.svelte';
</script>

<AccountSection title={m.account_leave_title()} bodyClass="flex flex-wrap items-center gap-3">
	<button type="button" onclick={() => void sessionStore.logout()} class="pill-btn is-outline">
		{m.nav_sign_out()}
	</button>
	<button type="button" disabled class="pill-btn is-ghost is-danger">
		{m.account_delete_account()}
	</button>
	<span class="text-[13px] text-muted-foreground">{m.account_soon()}</span>
</AccountSection>
