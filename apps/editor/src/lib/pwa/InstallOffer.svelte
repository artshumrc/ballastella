<script lang="ts">
	import { useInstalledApp } from './installed-app.svelte.js';

	const app = useInstalledApp();
</script>

<div class="mt-3">
	{#if app.installed}
		<p class="text-sm opacity-70">
			Installed on this computer, which is what lets your browser keep the permission for your
			Workspace folder between visits.
		</p>
	{:else if app.installable}
		<button class="btn btn-sm" type="button" onclick={() => void app.install()}>
			Install Ballastella…
		</button>
	{:else}
		<p class="text-sm opacity-70">
			Install from your browser's own menu — “Install” or “Add to Dock”, in the address bar or the
			browser menu. Installing is what lets the browser stop asking about your folder.
		</p>
	{/if}
</div>
