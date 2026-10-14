<script lang="ts">
	import { tick } from 'svelte';

	import type { BaseMapEntry, Layer } from '@ballastella/core';
	import { count } from '@ballastella/core';

	import Alert from '$lib/components/Alert.svelte';
	import ModalDialog from '$lib/components/ModalDialog.svelte';

	import type { MakeProjectOffline } from './make-offline.svelte.js';

	let {
		job,
		entry,
		layers
	}: { job: MakeProjectOffline; entry: BaseMapEntry; layers: readonly Layer[] } = $props();

	let cancelButton: HTMLButtonElement | undefined = $state();
	let startButton: HTMLButtonElement | undefined = $state();

	const start = async (): Promise<void> => {
		const running = job.start(entry);
		await tick();
		cancelButton?.focus();
		await running;
		await tick();
		startButton?.focus();
	};
</script>

<ModalDialog
	bind:open={() => job.open, (open) => !open && job.dismiss()}
	title="Make this Project available offline"
>
	<p class="max-w-prose text-sm">
		Save the Base Map for the area this Project covers into this Workspace, so the Project draws
		without a network connection. Your Map Images, Alignments and Annotations already work offline.
	</p>

	{#if job.step === 'inspecting'}
		<p class="mt-4 text-sm">Checking what's already saved…</p>
	{/if}

	{#if job.budgetSummary}
		<dl class="mt-4 text-sm">
			<dt class="font-medium">What this will fetch</dt>
			<dd>{job.budgetSummary}</dd>
			<dt class="mt-2 font-medium">Already saved</dt>
			<dd>{job.progressSummary}</dd>
		</dl>
	{:else if job.step === 'deciding'}
		<p class="mt-4 text-sm">{job.progressSummary}</p>
	{/if}

	{#if job.refusal}
		<Alert text={job.refusal} class="mt-4 max-w-prose" />
	{:else if job.coverage}
		<p class="mt-4 max-w-prose text-sm opacity-70">
			Ballastella fetches only the {count(job.coverage.missing.length, 'tile')} not already saved, from
			this deployment's Base Map server. The data is OpenStreetMap under the Open Database Licence, and
			the map keeps that attribution offline.
		</p>
	{/if}

	<Alert text={job.error} class="mt-4 max-w-prose" />

	<div aria-live="polite" aria-atomic="true" class="mt-4 min-h-6">
		{#if job.progress}
			<p class="text-sm">{job.progressSummary}</p>
			<progress
				class="progress mt-1 w-full"
				value={job.progress.done}
				max={job.progress.total}
				aria-label="Fetching Base Map tiles for this Project"
			></progress>
		{:else if job.completed}
			<p class="text-sm">{job.completed}</p>
		{/if}
	</div>

	{#snippet actions()}
		{#if job.busy}
			<button
				bind:this={cancelButton}
				class="btn btn-sm"
				type="button"
				onclick={() => job.cancel()}
			>
				Stop fetching
			</button>
		{:else}
			<button class="btn btn-sm" type="button" onclick={() => job.dismiss()}> Not now </button>
			<button class="btn btn-sm" type="button" onclick={() => void job.inspect(entry, layers)}>
				Check again
			</button>
			<button
				bind:this={startButton}
				class="btn btn-primary btn-sm"
				type="button"
				disabled={job.coverage === null ||
					job.refused ||
					job.step === 'inspecting' ||
					job.coverage.missing.length === 0}
				onclick={start}
			>
				Fetch {count(job.coverage?.missing.length ?? 0, 'tile')}
			</button>
		{/if}
	{/snippet}
</ModalDialog>
