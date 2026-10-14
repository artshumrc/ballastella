// Probe info.json plus a ragged tile; only a rejected fetch proves CORS, timeouts/5xx retry.

import type { FetchFn } from '../injection/store-image-fetch.js';
import { RemoteRefusal, fetchWithin, type FetchFault } from '../remote-image/fetch-within.js';
import { messageOf } from '../store/project-store.js';
import type { RemoteImageService } from './image-service.js';
import { REMOTE_IIIF_LIMITS } from './remote-resource.js';

class RemoteImageUnusableError extends RemoteRefusal {
	override readonly name = 'RemoteImageUnusableError';
}

type MeasureTile = (bytes: Blob) => Promise<{ width: number; height: number }>;

export const measureTileWithImageBitmap: MeasureTile = async (bytes) => {
	const bitmap = await createImageBitmap(bytes);
	try {
		return { width: bitmap.width, height: bitmap.height };
	} finally {
		bitmap.close();
	}
};

const PROBE_ATTEMPTS = 3;
const TRANSIENT_BACKOFF_MS: readonly number[] = [500, 2000];

export async function probeRemoteImageService(
	service: RemoteImageService,
	options: { readonly fetch: FetchFn; readonly measureTile: MeasureTile }
): Promise<void> {
	const host = new URL(service.uri).hostname;
	const infoUrl = `${service.uri}/info.json`;

	await readOrRefuse(infoUrl, {
		fetch: options.fetch,
		host,
		refusals: {
			subject: "this image's description",
			crossOrigin: (detail) =>
				`${host} doesn't let other websites read its image descriptions${detail}, so ` +
				`Ballastella can't read ${infoUrl}. Ask the people who run ${host} to allow cross-origin ` +
				`reads (most IIIF services do), or download the image and add it from a file.`,
			declined: (status) =>
				`${host} returned ${status} for ${infoUrl}, the image description Ballastella needs. ` +
				`Check the address. If you copied it from a viewer page, look for the image's IIIF link ` +
				`instead.`
		}
	});

	for (const tile of service.probeTiles) {
		const tileUrl = tile.url;

		const synthesised = tile.scaleFactor === service.synthesisedCoarsestScaleFactor;
		const tileBytes = await readOrRefuse(tileUrl, {
			fetch: options.fetch,
			host,
			refusals: {
				subject: synthesised
					? 'the overview tile that shows the whole sheet'
					: 'a tile of this image',
				crossOrigin: (detail) =>
					`${host} lets other websites read its image descriptions but not its tiles${detail}, ` +
					`so this Map Image would draw blank. Ask the people who run ${host} to allow ` +
					`cross-origin reads, or download the image and add it from a file. The refused tile ` +
					`was ${tileUrl}.`,
				declined: (status) =>
					synthesised
						? `${host} returned ${status} for the overview tile that shows the whole sheet, ` +
							`although its description says any size is available. Its smallest listed zoom ` +
							`is still ${Math.ceil(service.width / (service.tileSize * (service.synthesisedCoarsestScaleFactor ?? 1)))} ` +
							`tiles across. The request was ${tileUrl}.`
						: `${host} returned ${status} for a tile its own description lists: the ` +
							`${tile.request.size.width}×${tile.request.size.height} corner tile at ${tileUrl}. ` +
							`The image may be incomplete on the host. Report it to the people who run ${host}.`
			}
		});

		const requested = tile.request.size;
		let measured: { width: number; height: number };
		try {
			measured = await options.measureTile(tileBytes);
		} catch (cause) {
			throw new RemoteImageUnusableError({
				host,
				url: tileUrl,
				reason:
					`Your browser couldn't decode a tile from ${host} as an image (${messageOf(cause)}), ` +
					`so this Map Image would draw blank. The tile was ${tileUrl}.`
			});
		}

		if (measured.width !== requested.width || measured.height !== requested.height) {
			throw new RemoteImageUnusableError({
				host,
				url: tileUrl,
				reason:
					`${host} served a ${measured.width}×${measured.height} tile instead of the ` +
					`${requested.width}×${requested.height} one requested. Tiles of the wrong size draw ` +
					`the map stretched at its edges, which looks like a bad Alignment. Making an offline ` +
					`copy avoids this, because it cuts its own tiles. The tile was ${tileUrl}.`
			});
		}
	}
}

type ProbeRefusals = {
	readonly crossOrigin: (detail: string) => string;
	readonly declined: (status: number) => string;
	readonly subject: string;
};

type Failure = FetchFault | { readonly kind: 'opaque'; readonly detail: string };

class AttemptFailed extends Error {
	constructor(readonly failure: Failure) {
		super(failure.kind);
	}
}

const isTransient = (failure: Failure): boolean =>
	failure.kind === 'timeout' ||
	(failure.kind === 'status' && (failure.status >= 500 || failure.status === 429));

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function readOrRefuse(
	url: string,
	options: { fetch: FetchFn; host: string; refusals: ProbeRefusals }
): Promise<Blob> {
	let attempts = 0;
	let failure: Failure;

	for (;;) {
		if (attempts > 0) await sleep(TRANSIENT_BACKOFF_MS[attempts - 1] ?? 0);
		attempts += 1;

		try {
			// No `mode` and no `credentials`: the same request `@allmaps/maplibre` will make.
			return await fetchWithin(
				url,
				{
					fetch: options.fetch,
					timeoutMs: REMOTE_IIIF_LIMITS.timeoutMs,
					refuse: (fault) => new AttemptFailed(fault)
				},
				(response, signal) =>
					response.blob().catch((cause: unknown) => {
						throw new AttemptFailed(
							signal.aborted ? { kind: 'timeout' } : { kind: 'opaque', detail: messageOf(cause) }
						);
					})
			);
		} catch (cause) {
			if (!(cause instanceof AttemptFailed)) throw cause;
			failure = cause.failure;
		}
		if (attempts >= PROBE_ATTEMPTS || !isTransient(failure)) break;
	}

	const { host, refusals } = options;
	const refuse = (reason: string) => new RemoteImageUnusableError({ host, url, reason });
	const unavailable = (detail: string) =>
		refuse(
			`${host} couldn't serve ${refusals.subject} after ${attempts} tries: ${detail}. The host ` +
				`may be busy. Try again in a few minutes. The request was ${url}.`
		);

	switch (failure.kind) {
		case 'unreachable':
			throw refuse(refusals.crossOrigin(` (${failure.detail})`));
		case 'opaque':
			throw refuse(refusals.crossOrigin(` (the response couldn't be read: ${failure.detail})`));
		case 'status':
			if (!isTransient(failure)) throw refuse(refusals.declined(failure.status));
			throw unavailable(`the last response was ${failure.status}`);
		case 'timeout':
			throw unavailable('it timed out');
	}
}
