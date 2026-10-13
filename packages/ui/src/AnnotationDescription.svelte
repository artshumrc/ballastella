<script lang="ts">
	import {
		isDescriptionRendererSupported,
		renderDescription,
		type Annotation
	} from '@ballastella/core';
	import { onMount } from 'svelte';

	let { annotation }: { annotation: Annotation } = $props();

	const properties = $derived(annotation.properties);

	/** Refuses in Node rather than returning input unsanitised. */
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const rendered = $derived(
		mounted && properties.description && isDescriptionRendererSupported()
			? renderDescription(properties.description)
			: ''
	);
</script>

<!-- A section, not a div: a bare div drops aria-label. -->
<section class="prose-sm prose max-w-none" aria-label="Description">
	{#if rendered === ''}
		<p class="text-sm opacity-60">No description.</p>
	{:else}
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html rendered}
	{/if}
</section>
