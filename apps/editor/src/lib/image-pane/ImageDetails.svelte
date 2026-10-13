<script module lang="ts">
	import type { ImagePane } from '@ballastella/core';

	export type ImageReadout = {
		readonly pane: ImagePane;
		readonly mapZoom: number;
		readonly pointer?: { x: number; y: number };
	};
</script>

<script lang="ts">
	let { pane, mapZoom, pointer }: ImageReadout = $props();

	let showing = $state(false);

	const pixel = (point: { x: number; y: number }) =>
		`${Math.round(point.x)}, ${Math.round(point.y)}`;
</script>

<div>
	<button
		type="button"
		class="btn btn-outline btn-xs"
		aria-expanded={showing}
		aria-controls={showing ? 'map-image-details' : undefined}
		onclick={() => (showing = !showing)}
	>
		{showing ? 'Hide image details' : 'Image details'}
	</button>

	{#if showing}
		<dl id="map-image-details" class="mt-2 grid gap-x-4 text-sm">
			<dt class="font-medium">Pyramid</dt>
			<dd>
				{pane.image.width} × {pane.image.height} pixels, {pane.tileSize}-pixel tiles, scale factors
				{pane.image.tileZoomLevels.map((level) => level.scaleFactor).join(', ')}
			</dd>
			<dt class="font-medium">Zoom</dt>
			<dd>
				{mapZoom.toFixed(4)} of {pane.projection.fullResolutionMapZoom} at full resolution
			</dd>
			<dt class="font-medium">Pointer</dt>
			<dd>{pointer ? pixel(pointer) : '—'}</dd>
		</dl>
	{/if}
</div>
