import { generateId } from '@allmaps/id';
import { Image } from '@allmaps/iiif-parser';

import {
	createImagePane,
	type ImagePane,
	type ImagePaneTile
} from '../image-pane/iiif-image-pane.js';
import type { FetchFn } from '../injection/store-image-fetch.js';
import { messageOf } from '../store/project-store.js';
import { RemoteIiifRejectedError, fetchRemoteJson, remoteIiifUrl } from './remote-resource.js';
import { canonicalServiceUri } from './service-uri.js';

const MAX_REMOTE_IMAGE_PIXELS = 4_000_000_000;

export type RemoteImageService = {
	readonly uri: string;
	readonly imageId: string;
	readonly width: number;
	readonly height: number;
	readonly tileSize: number;
	readonly pane: ImagePane;
	readonly probeTiles: readonly ImagePaneTile[];
	readonly synthesisedCoarsestScaleFactor: number | null;
};

export async function readRemoteImageService(
	input: string,
	options: { readonly fetch: FetchFn }
): Promise<RemoteImageService> {
	const base = canonicalServiceUri(remoteIiifUrl(input).href);
	const infoUrl = remoteIiifUrl(`${base}/info.json`);
	const info = await fetchRemoteJson(infoUrl, options.fetch);
	const at = { url: infoUrl.href, host: infoUrl.hostname };
	const declaredId = readDeclaredId(info);
	const uri = canonicalServiceUri(declaredId === null ? base : adoptDeclaredId(declaredId, at));

	assertDeclaredSizeIsSane(info, at);

	const refuse = (cause: unknown) =>
		new RemoteIiifRejectedError({
			...at,
			reason:
				`Ballastella can't draw the image service at ${at.host} correctly: ` +
				`${messageOf(cause)}\n\nDownload the image and add it from a file instead.`
		});

	let pane: ImagePane;
	let synthesised: number | null = null;

	try {
		pane = createImagePane(info, uri);
	} catch (declaredFault) {
		const extended = extendedTileset(info);
		if (!extended) throw refuse(declaredFault);
		try {
			pane = createImagePane(extended.info, uri);
		} catch {
			throw refuse(declaredFault);
		}
		synthesised = extended.coarsest;
	}

	assertServiceWillServeItsOwnTiles(pane, at);

	return {
		uri,
		imageId: await generateId(uri),
		width: pane.image.width,
		height: pane.image.height,
		tileSize: pane.tileSize,
		pane,
		probeTiles: chooseProbeTiles(pane, synthesised),
		synthesisedCoarsestScaleFactor: synthesised
	};
}

// Adds coarse levels until one tile covers the sheet, only for a service that serves any region and size.
function extendedTileset(
	info: unknown
): { readonly info: unknown; readonly coarsest: number } | null {
	let image: Image;
	try {
		image = Image.parse(info);
	} catch {
		return null;
	}

	if (!image.supportsAnyRegionAndSize) return null;
	const levels = [...image.tileZoomLevels].sort((a, b) => a.scaleFactor - b.scaleFactor);
	const finest = levels[0];
	if (!finest) return null;

	const square = levels.every(
		(level) => level.width === finest.width && level.height === finest.width
	);
	if (!square || finest.scaleFactor !== 1) return null;
	const tileSize = finest.width;
	const declared = levels[levels.length - 1]?.scaleFactor ?? 1;
	const needed =
		2 ** Math.max(0, Math.ceil(Math.log2(Math.max(image.width, image.height) / tileSize)));
	if (declared >= needed) return null;
	const scaleFactors: number[] = [];
	for (let factor = 1; factor <= needed; factor *= 2) scaleFactors.push(factor);

	return {
		info: {
			...(info as Record<string, unknown>),
			tiles: [{ width: tileSize, height: tileSize, scaleFactors }]
		},
		coarsest: needed
	};
}

function adoptDeclaredId(declaredId: string, at: { url: string; host: string }): string {
	try {
		return remoteIiifUrl(declaredId).href;
	} catch (cause) {
		throw new RemoteIiifRejectedError({
			...at,
			reason:
				`${at.host}'s image description gives its address as “${declaredId}”, which can't be ` +
				`used: ${messageOf(cause)}`
		});
	}
}

function readDeclaredId(info: unknown): string | null {
	const record = info as { id?: unknown; '@id'?: unknown } | null;
	for (const candidate of [record?.id, record?.['@id']]) {
		if (typeof candidate === 'string' && candidate !== '') return candidate;
	}
	return null;
}

function assertDeclaredSizeIsSane(info: unknown, at: { url: string; host: string }): void {
	const { width, height } = (info ?? {}) as { width?: unknown; height?: unknown };
	const bad = [
		['width', width],
		['height', height]
	].find(([, value]) => !Number.isSafeInteger(value) || (value as number) < 1);

	if (bad) {
		throw new RemoteIiifRejectedError({
			...at,
			reason:
				`${at.host} gives this image a ${bad[0]} of ${JSON.stringify(bad[1])}. An image's ` +
				`width and height must be whole positive numbers of pixels.`
		});
	}

	const pixels = (width as number) * (height as number);
	if (pixels > MAX_REMOTE_IMAGE_PIXELS) {
		throw new RemoteIiifRejectedError({
			...at,
			reason:
				`${at.host} describes an image of ${width}×${height} pixels ` +
				`(${Math.round(pixels / 1e9)} gigapixels). Ballastella accepts up to ` +
				`${Math.round(MAX_REMOTE_IMAGE_PIXELS / 1e9)} gigapixels.`
		});
	}
}

function assertServiceWillServeItsOwnTiles(
	pane: ImagePane,
	at: { url: string; host: string }
): void {
	const { maxWidth, maxHeight, maxArea } = pane.image;
	const tile = pane.tileSize;
	const limit = [
		['maxWidth', maxWidth, tile],
		['maxHeight', maxHeight, tile],
		['maxArea', maxArea, tile * tile]
	].find(([, declared, needed]) => typeof declared === 'number' && declared < (needed as number));

	if (limit) {
		throw new RemoteIiifRejectedError({
			...at,
			reason:
				`${at.host} lists ${tile}×${tile} tiles but also a ${limit[0]} of ${limit[1]}, so it ` +
				`can't serve its own tiles at full size. They would draw blurry and misplaced. ` +
				`Download the image and add it from a file instead.`
		});
	}
}

// The finest level's last tile is the corner one, ragged unless the sheet divides evenly into tiles.
function chooseProbeTiles(pane: ImagePane, synthesised: number | null): readonly ImagePaneTile[] {
	const tiles = pane.allTiles();
	const at = (scaleFactor: number): ImagePaneTile | undefined => {
		const level = tiles.filter((tile) => tile.scaleFactor === scaleFactor);
		return level[level.length - 1];
	};

	const finest = Math.min(...tiles.map((tile) => tile.scaleFactor));
	const chosen = [at(finest) as ImagePaneTile];
	const coarsest = synthesised === null ? undefined : at(synthesised);
	if (coarsest) chosen.push(coarsest);
	return chosen;
}
