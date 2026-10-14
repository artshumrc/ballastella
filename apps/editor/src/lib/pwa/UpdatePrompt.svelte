<script lang="ts">
	import { useInstalledApp } from './installed-app.svelte.js';

	const app = useInstalledApp();
	const showing = $derived(app.updateAvailable && !app.updateDismissed);
	const headingId = $props.id();
</script>

<div
	class="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end p-4"
	aria-live="polite"
	aria-atomic="true"
>
	{#if showing}
		<section
			class="pointer-events-auto card max-w-sm border border-base-300 bg-base-200 shadow-lg"
			aria-labelledby={headingId}
		>
			<div class="card-body gap-2 p-4">
				<h2 id={headingId} class="card-title text-base">A new version of Ballastella is ready</h2>
				<p class="text-sm">Your work is saved as you go, so reload whenever it suits you.</p>
				{#if !app.online}
					<p class="text-sm text-warning">
						Updating needs a connection. Everything else keeps working offline.
					</p>
				{/if}
				{#if app.updateUnreachable}
					<p class="text-sm text-warning">
						Couldn't download the new version, so you're still on this one. Try again when you're
						online.
					</p>
				{/if}
				<div class="card-actions justify-end">
					<button type="button" class="btn btn-sm" onclick={() => app.dismissUpdate()}>
						Not now
					</button>
					<button
						type="button"
						class="btn btn-primary btn-sm"
						disabled={!app.online}
						onclick={() => void app.applyUpdate()}
					>
						Reload now
					</button>
				</div>
			</div>
		</section>
	{/if}
</div>
