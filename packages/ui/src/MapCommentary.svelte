<script lang="ts">
	// Every sentence here is for screen readers; nothing is drawn.

	import { openingViewSentence, type OpeningViewOutcome } from '@ballastella/core';
	import type { DrawnOutcome } from '@ballastella/core/render';
	import type { Snippet } from 'svelte';

	let {
		layerCount,
		outcomes,
		emptyStackNote,
		openingOutcome,
		refitted = false,
		children
	}: {
		layerCount: number;
		outcomes: Readonly<Record<string, DrawnOutcome>>;
		emptyStackNote: Snippet;
		openingOutcome: OpeningViewOutcome;
		refitted?: boolean;
		children?: Snippet;
	} = $props();

	const drawnCount = $derived(
		Object.values(outcomes).filter((outcome) => outcome.status === 'drawn').length
	);
</script>

<div class="sr-only">
	<p
		class="min-h-6 text-sm"
		aria-live="polite"
		aria-atomic="true"
		data-testid="stack-status"
		data-drawn={drawnCount}
	>
		{#if layerCount === 0}
			{@render emptyStackNote()}
		{:else}
			{drawnCount} of {layerCount}
			{layerCount === 1 ? 'Layer is' : 'Layers are'} drawn over the Base Map.
		{/if}
	</p>
	<p
		class="min-h-6 text-sm text-base-content/70"
		aria-live="polite"
		aria-atomic="true"
		data-testid="opening-view"
		data-opening-view={openingOutcome}
	>
		{openingViewSentence(openingOutcome, refitted)}
	</p>
	{#if children}{@render children()}{/if}
</div>
