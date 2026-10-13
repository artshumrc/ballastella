type WarpedLayer = {
	getBounds(): unknown;
	renderer?: { tileCache?: { getCachedTiles?(): unknown[] } };
};

type Fit = { fitBounds(bounds: unknown, options: object): void };

declare global {
	function workspaceRoot(): Promise<FileSystemDirectoryHandle>;

	interface Window {
		ballastellaWarped?: { map: Fit; layer: WarpedLayer };
		ballastellaBaseMap?: { queryRenderedFeatures(): { source?: string }[] };
		ballastellaLayerStack?: {
			map: {
				queryRenderedFeatures(): { layer: { id: string }; properties: Record<string, unknown> }[];
				setZoom(zoom: number): void;
				setCenter(center: [number, number]): void;
				once(event: 'idle', listener: () => void): void;
			};
		};
		ballastellaReaderMap?: { map: Fit; warped: Record<string, WarpedLayer> };
	}
}

export {};
