<script lang="ts">
	import type { RemotePagesOutcome } from '@ballastella/core';

	import Alert from './Alert.svelte';
	import BusyButton from './BusyButton.svelte';
	import ExternalLink from './ExternalLink.svelte';

	let {
		pages,
		busy,
		oncheck
	}: {
		pages: RemotePagesOutcome;
		busy: boolean;
		oncheck: () => void;
	} = $props();
</script>

<Alert role="status" tone="info" class="mt-3">
	<div class="flex flex-col items-start gap-2">
		<p>{pages.instruction}</p>
		<ol class="flex list-decimal flex-col gap-1 pl-5 text-sm">
			<li>
				Open <ExternalLink class="link" href={pages.settingsUrl}>Settings → Pages</ExternalLink> on GitHub.
			</li>
			<li>Under <strong>Source</strong>, choose <strong>Deploy from a branch</strong>.</li>
			<li>
				Choose <code>{pages.branch}</code> and <code>/ (root)</code>, then press
				<strong>Save</strong>.
			</li>
		</ol>
		<p class="text-sm">
			On a free GitHub account, Pages needs a public repository. You can change that in
			<strong>Settings → General</strong>, under <strong>Danger Zone</strong>.
		</p>
		<BusyButton {busy} class="btn btn-sm" onclick={oncheck}>
			{busy ? 'Checking…' : 'Check again'}
		</BusyButton>
	</div>
</Alert>
