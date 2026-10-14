import type { Region } from '@allmaps/types';

import type { FetchFn } from '../injection/store-image-fetch.js';
import { REMOTE_IMAGE_LIMITS } from '../remote-image/fetch-remote-image.js';
import { RemoteRefusal, fetchWithin, hostOf, readCapped } from '../remote-image/fetch-within.js';
import { messageOf, type ProjectStore } from '../store/project-store.js';
import { MAX_INGEST_PIXELS } from '../tiler/decode-ceiling.js';
import { IMAGE_HEADER_BYTES, readImageHeader } from '../tiler/image-header.js';
import { ingestImageFile, type IngestProgress, type OpenTileSource } from '../tiler/ingest.js';
import type { RemoteImageService } from './image-service.js';

export const estimateOfflineCopyBytes = (width: number, height: number): number =>
	Math.round(width * height * 0.7);

type OfflineCopyPiece = { readonly url: string; readonly region: Region };

export type OfflineCopyPlan = {
	readonly path: 'full-max' | 'assembled';
	readonly width: number;
	readonly height: number;
	readonly host: string;
	readonly requests: readonly string[];
	readonly pieces: readonly OfflineCopyPiece[];
	readonly cappedBy: string;
	readonly notes: readonly string[];
	readonly refusal: string;
};

class OfflineCopyRefusedError extends RemoteRefusal {
	override readonly name = 'OfflineCopyRefusedError';
}

export function planOfflineCopy(service: RemoteImageService): OfflineCopyPlan {
	const { width, height, uri } = service;
	const host = hostOf(uri);
	const cappedBy = declaredCap(service);
	const path =
		service.pane.image.supportsAnyRegionAndSize && cappedBy === '' ? 'full-max' : 'assembled';

	const pieces = path === 'assembled' ? finestLevelPieces(service) : [];
	const requests =
		path === 'full-max' ? [wholeImageUrl(service)] : pieces.map((piece) => piece.url);

	const pixels = width * height;
	const notes: string[] = [];
	let refusal = '';

	if (path === 'assembled') {
		notes.push(
			cappedBy === ''
				? `${host} serves only ready-cut tiles, so this copy takes ${requests.length} separate ` +
						`requests to ${host}, one per full-resolution tile. That's a real load on someone ` +
						`else's server, so be sure you want the copy before starting.`
				: `${host} won't serve this ${width}×${height} image in one piece (it has ${cappedBy}), ` +
						`so the copy is built from its full-resolution tiles: ${requests.length} separate ` +
						`requests to ${host}. That's a real load on someone else's server.`
		);
	}

	// Both paths hold the whole source at full resolution before re-cutting it, so both meet the decode ceiling.
	if (pixels > MAX_INGEST_PIXELS) {
		refusal =
			`At ${megapixels(pixels)} megapixels, this Map Image is too large to copy: a browser ` +
			`can decode at most ${megapixels(MAX_INGEST_PIXELS)} megapixels in one piece, and an ` +
			`offline copy has to be held whole before it's cut into tiles. The Map Image still works ` +
			`from ${host}. To keep it offline, ask the people who run ${host} for the original file ` +
			`and tile it outside the browser.`;
	}

	return { path, width, height, host, requests, pieces, cappedBy, notes, refusal };
}

// The Image API: "if maxHeight is not specified, it is assumed to be the same as maxWidth".
function declaredCap(service: RemoteImageService): string {
	const { maxWidth, maxHeight, maxArea } = service.pane.image;
	const { width, height } = service;
	const effectiveHeight = maxHeight ?? maxWidth;

	if (typeof maxWidth === 'number' && width > maxWidth) {
		return `a width limit of ${maxWidth} pixels`;
	}
	if (typeof effectiveHeight === 'number' && height > effectiveHeight) {
		return `a height limit of ${effectiveHeight} pixels`;
	}
	if (typeof maxArea === 'number' && width * height > maxArea) {
		return `an area limit of ${maxArea} pixels`;
	}
	return '';
}

function wholeImageUrl(service: RemoteImageService): string {
	const size = service.pane.image.majorVersion >= 3 ? 'max' : 'full';
	return `${service.uri}/full/${size}/0/default.jpg`;
}

function finestLevelPieces(service: RemoteImageService): OfflineCopyPiece[] {
	return service.pane
		.allTiles()
		.filter((tile) => tile.scaleFactor === 1)
		.map((tile) => {
			const { region, size } = tile.request;
			if (size.width !== region.width || size.height !== region.height) {
				throw new Error(
					`A scale factor 1 tile of ${service.uri} is served at ${size.width}×${size.height} for a ` +
						`${region.width}×${region.height} region, so it is not a 1:1 crop and cannot be stitched.`
				);
			}
			return { url: tile.url, region };
		});
}

export type OfflineCopyProgress = {
	readonly phase: 'fetching' | 'assembling' | 'tiling' | 'done';
	readonly requestsDone: number;
	readonly requestCount: number;
	readonly ingest: IngestProgress | null;
	readonly fraction: number;
};

const FETCH_SHARE = 0.3;

type AssembleImage = (
	dimensions: { readonly width: number; readonly height: number },
	pieces: readonly (OfflineCopyPiece & { readonly bytes: Blob })[]
) => Promise<Blob>;

export async function makeOfflineCopy(options: {
	readonly store: ProjectStore;
	readonly service: RemoteImageService;
	readonly label?: string;
	readonly fetch: FetchFn;
	readonly assemble: AssembleImage;
	readonly openDecodeAndCrop: OpenTileSource;
	readonly plan: OfflineCopyPlan;
	readonly onProgress?: (progress: OfflineCopyProgress) => void;
	readonly signal?: AbortSignal;
}): Promise<void> {
	const { store, service, plan, signal } = options;
	const host = plan.host;
	const { responseBytes, timeoutMs } = REMOTE_IMAGE_LIMITS;
	const refuse = (reason: string, url = service.uri) =>
		new OfflineCopyRefusedError({ host, url, reason });

	if (plan.refusal !== '') throw refuse(plan.refusal);
	let requestsDone = 0;
	let ingest: IngestProgress | null = null;

	const report = (phase: OfflineCopyProgress['phase']) => {
		const fetched = plan.requests.length === 0 ? 1 : requestsDone / plan.requests.length;
		options.onProgress?.({
			phase,
			requestsDone,
			requestCount: plan.requests.length,
			ingest,
			fraction:
				phase === 'done'
					? 1
					: Math.min(0.99, FETCH_SHARE * fetched + (1 - FETCH_SHARE) * (ingest?.fraction ?? 0))
		});
	};

	const fetchPiece = async (url: string): Promise<Blob> => {
		signal?.throwIfAborted();
		const bytes = await fetchWithin(
			url,
			{
				fetch: options.fetch,
				signal,
				timeoutMs,
				refuse: (fault) =>
					refuse(
						fault.kind === 'timeout'
							? `${host} didn't finish sending this Map Image within ` +
									`${Math.round(timeoutMs / 1000)} seconds. Try again.`
							: fault.kind === 'unreachable'
								? `Couldn't reach ${host} for ${url}: ${fault.detail}.`
								: `${host} returned ${fault.answered} for ${url}. The Map Image still works ` +
									`from ${host}.`,
						url
					)
			},
			(response) =>
				readCapped(response, responseBytes, (read) =>
					refuse(
						`${host} is sending an image larger than ` +
							`${Math.round(responseBytes / (1024 * 1024))} MB (${read} bytes so far), which is ` +
							`more than Ballastella can take in one piece.`,
						url
					)
				)
		);
		requestsDone += 1;
		report('fetching');
		return bytes;
	};

	report('fetching');
	signal?.throwIfAborted();

	let source: Blob;

	if (plan.path === 'full-max') {
		const url = plan.requests[0] as string;
		source = await fetchPiece(url);
		const header = readImageHeader(
			new Uint8Array(await source.slice(0, IMAGE_HEADER_BYTES).arrayBuffer())
		);
		if (header && (header.width !== service.width || header.height !== service.height)) {
			throw refuse(servedWrongSizeReason(host, service, header), url);
		}
	} else {
		const pieces = [];
		for (const piece of plan.pieces) {
			pieces.push({ ...piece, bytes: await fetchPiece(piece.url) });
		}
		report('assembling');
		signal?.throwIfAborted();
		try {
			source = await options.assemble({ width: plan.width, height: plan.height }, pieces);
		} catch (cause) {
			throw refuse(
				`Couldn't join the ${pieces.length} tiles from ${host} into one ` +
					`${plan.width}×${plan.height} image: ${messageOf(cause)}. The Map Image still works ` +
					`from ${host}.`
			);
		}
	}

	report('tiling');
	signal?.throwIfAborted();

	const result = await ingestImageFile({
		store,
		file: source,
		imageId: service.imageId,
		...(options.label === undefined ? {} : { label: options.label }),
		openDecodeAndCrop: options.openDecodeAndCrop,
		...(signal === undefined ? {} : { signal }),
		onProgress: (progress) => {
			ingest = progress;
			report('tiling');
		}
	});

	if (result.width !== service.width || result.height !== service.height) {
		const paths = await store.list(`${result.directory}/`).catch(() => []);
		await Promise.all(paths.map((path) => store.delete(path).catch(() => undefined)));
		throw refuse(servedWrongSizeReason(host, service, result), plan.requests[0] ?? service.uri);
	}

	report('done');
}

const servedWrongSizeReason = (
	host: string,
	service: RemoteImageService,
	served: { width: number; height: number }
): string =>
	`${host} describes this Map Image as ${service.width}×${service.height} pixels but ` +
	`served it at ${served.width}×${served.height}. A copy at the wrong size would put every ` +
	`Control Point in the wrong place, so it wasn't copied. The Map Image still works from ${host}.`;

export const assembleWithCanvas: AssembleImage = async (dimensions, pieces) => {
	const canvas = new OffscreenCanvas(dimensions.width, dimensions.height);
	const context = canvas.getContext('2d');
	if (!context) {
		throw new Error(
			`This browser can't hold a ${dimensions.width}×${dimensions.height} image at once, so ` +
				`the tiles can't be joined.`
		);
	}

	for (const piece of pieces) {
		const bitmap = await createImageBitmap(piece.bytes);
		try {
			if (bitmap.width !== piece.region.width || bitmap.height !== piece.region.height) {
				throw new Error(
					`a tile for ${piece.region.width}×${piece.region.height} pixels arrived as ` +
						`${bitmap.width}×${bitmap.height} (${piece.url})`
				);
			}
			context.drawImage(bitmap, piece.region.x, piece.region.y);
		} finally {
			bitmap.close();
		}
	}

	return canvas.convertToBlob({ type: 'image/png' });
};

const megapixels = (pixels: number): number => Math.round(pixels / 1e6);
