import type { WarpedMapLayer } from '@allmaps/maplibre';
import type { Map as MapLibreMap } from 'maplibre-gl';

declare global {
	interface Window {
		ballastellaWarped?: { map: MapLibreMap; layer: WarpedMapLayer };
		ballastellaBaseMap?: MapLibreMap;
	}
}

export function exposeWarpedLayerToBrowserTests(
	map: MapLibreMap,
	layer: WarpedMapLayer
): () => void {
	window.ballastellaWarped = { map, layer };
	return () => delete window.ballastellaWarped;
}

export function exposeBaseMapToBrowserTests(map: MapLibreMap): () => void {
	window.ballastellaBaseMap = map;
	return () => delete window.ballastellaBaseMap;
}
