<script lang="ts">
	import Alert from './Alert.svelte';

	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';

	let { storage }: { storage: WorkspaceStorage } = $props();
</script>

{#if storage.unavailable}
	<Alert class="mt-8" heading="This Workspace isn't open yet">
		<p>{storage.unavailable}</p>
	</Alert>
{:else}
	{#if storage.session.status === 'unreachable'}
		<Alert class="mt-8" heading="Couldn't open your Workspace">
			<p>
				This Project can't be shown until it opens. Nothing is lost: your Workspace is still where
				it was.
			</p>
			{#if storage.session.unreachableDetail}
				<p class="text-sm opacity-80">Details: {storage.session.unreachableDetail}</p>
			{/if}
			{#if storage.backing === 'folder'}
				<button class="btn btn-sm" onclick={() => storage.chooseFolder()}>
					Locate Workspace folder again
				</button>
			{:else}
				<button class="btn btn-sm" onclick={() => storage.locateWorkspaceAgain()}>
					Locate Workspace again
				</button>
			{/if}
		</Alert>
	{/if}

	{#if storage.problem}
		<Alert class="mt-4" heading="Your Workspace folder didn't open" text={storage.problem}>
			<button class="btn btn-sm" onclick={() => storage.chooseFolder()}
				>Choose a folder again</button
			>
		</Alert>
	{/if}
{/if}
