import type { StackRender } from '@ballastella/core/render';
import type { Map as MapLibreMap } from 'maplibre-gl';

type StackHandle = { map: MapLibreMap; warped: StackRender['warped'] };

declare global {
	interface Window {
		ballastellaLayerStack?: StackHandle;
		ballastellaReaderMap?: StackHandle;
	}
}

export const exposeStackToBrowserTests = (
	name: 'ballastellaLayerStack' | 'ballastellaReaderMap',
	handle: StackHandle
): (() => void) => {
	window[name] = handle;
	return () => delete window[name];
};
