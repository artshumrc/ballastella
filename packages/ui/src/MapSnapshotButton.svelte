<script lang="ts">
	import ImageDown from '@lucide/svelte/icons/image-down';

	import MapNotice from './MapNotice.svelte';

	let {
		ready,
		capturing = false,
		captureFailed = false,
		onclick
	}: {
		ready: boolean;
		capturing?: boolean;
		captureFailed?: boolean;
		onclick: () => void;
	} = $props();

	const busy = $derived(!ready || capturing);
</script>

<!-- Wrapper ignores pointer events so the map stays draggable under it. -->
<div class="pointer-events-none relative flex flex-col items-start">
	<button type="button" class="btn pointer-events-auto btn-sm" disabled={busy} {onclick}>
		<ImageDown size={16} aria-hidden="true" />
		{busy ? 'Preparing map snapshot…' : 'Download map snapshot'}
	</button>

	<!-- Always rendered, even empty: aria-live only announces text changes. -->
	<MapNotice
		shape="always-present"
		variant="plain"
		class="absolute top-full left-0 mt-1 w-64 text-sm text-warning"
		text={captureFailed ? 'The map snapshot could not be downloaded. Try again.' : ''}
	/>
</div>
