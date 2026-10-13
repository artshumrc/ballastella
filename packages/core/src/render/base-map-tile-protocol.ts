import { addProtocol } from 'maplibre-gl';
import type { GetResourceResponse, RequestParameters } from 'maplibre-gl';

const BASE_MAP_TILE_PROTOCOL = 'ballastella-base-map';
const TILE_URL = new RegExp(`^${BASE_MAP_TILE_PROTOCOL}://tiles/(\\d+)/(\\d+)/(\\d+)$`);

export const cachedBaseMapTileTemplate = (): string =>
	`${BASE_MAP_TILE_PROTOCOL}://tiles/{z}/{x}/{y}`;

type CachedTileRef = { z: number; x: number; y: number };

export type ReadCachedTile = (tile: CachedTileRef) => Promise<Uint8Array | null>;

let reader: ReadCachedTile | null = null;
let protocolRegistered = false;

export function registerCachedBaseMapTiles(readTile: ReadCachedTile): () => void {
	if (!protocolRegistered) {
		addProtocol(BASE_MAP_TILE_PROTOCOL, loadTile);
		protocolRegistered = true;
	}
	reader = readTile;
	return () => {
		if (reader === readTile) reader = null;
	};
}

async function loadTile(
	{ url }: RequestParameters,
	abortController: AbortController
): Promise<GetResourceResponse<ArrayBuffer>> {
	const parsed = TILE_URL.exec(url);
	if (!parsed) throw new Error(`Not a cached Base Map tile URL: ${url}`);
	const [, z, x, y] = parsed;
	const bytes = await reader?.({ z: Number(z), x: Number(x), y: Number(y) });
	if (abortController.signal.aborted || !bytes?.byteLength) return { data: new ArrayBuffer(0) };
	return { data: bytes.slice().buffer };
}
