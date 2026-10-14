<script lang="ts">
	import { useInstalledApp } from './installed-app.svelte.js';

	const app = useInstalledApp();
</script>

<div class="mt-3">
	{#if app.installed}
		<p class="text-sm opacity-70">
			Installed on this computer, so your browser keeps permission for your Workspace folder between
			visits.
		</p>
	{:else if app.installable}
		<button class="btn btn-sm" type="button" onclick={() => void app.install()}>
			Install Ballastella…
		</button>
	{:else}
		<p class="text-sm opacity-70">
			To install, look for “Install” or “Add to Dock” in your browser's address bar or menu. Once
			installed, the browser stops asking about your folder.
		</p>
	{/if}
</div>
