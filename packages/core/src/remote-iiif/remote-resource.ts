import { IIIF, type Collection, type Image, type Manifest } from '@allmaps/iiif-parser';

import type { FetchFn } from '../injection/store-image-fetch.js';
import {
	RemoteRefusal,
	fetchWithin,
	isImageContentType,
	readCapped
} from '../remote-image/fetch-within.js';
import { asRecord, messageOf } from '../store/project-store.js';

export const REMOTE_IIIF_LIMITS = {
	documentBytes: 8 * 1024 * 1024,
	timeoutMs: 20_000,
	canvases: 2_000,
	collectionItems: 2_000
};

export class RemoteIiifRejectedError extends RemoteRefusal {
	override readonly name: string = 'RemoteIiifRejectedError';
}

export class RemoteImageResponseError extends RemoteIiifRejectedError {
	override readonly name = 'RemoteImageResponseError';

	constructor(options: { url: string; host: string; contentType: string }) {
		super({
			url: options.url,
			host: options.host,
			reason:
				`${options.host} sent an image file (${options.contentType}) instead of a IIIF ` +
				`Manifest, Collection, or image description.`
		});
	}
}

export function remoteIiifUrl(input: string): URL {
	const text = input.trim();

	if (text === '') {
		throw new RemoteIiifRejectedError({
			url: text,
			reason: 'Paste the address of a IIIF Manifest, Collection, or image service.'
		});
	}

	let url: URL;
	try {
		url = new URL(text);
	} catch {
		throw new RemoteIiifRejectedError({
			url: text,
			reason: `“${text}” isn't a full web address. Paste the whole address, starting with https://.`
		});
	}

	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new RemoteIiifRejectedError({
			url: text,
			host: url.hostname,
			reason:
				`Only https:// and http:// addresses can be added. This one starts with ` +
				`${url.protocol.replace(':', '')}:.`
		});
	}

	if (url.username !== '' || url.password !== '') {
		throw new RemoteIiifRejectedError({
			url: text,
			host: url.hostname,
			reason:
				`That address contains a username or password, which would be saved in this Project's ` +
				`files and anything exported from it. Use ${url.origin}${url.pathname} instead. If it ` +
				`needs a login, download the image and add it from a file.`
		});
	}

	// `generateId` hashes the whole string, so a viewer deep link would mint a second identity.
	url.hash = '';
	return url;
}

export type RemoteIiifResource = {
	readonly kind: 'image' | 'manifest' | 'collection';
	readonly url: string;
	readonly document: unknown;
	readonly parsed: Image | Manifest | Collection;
};

export async function readRemoteIiifResource(
	input: string | URL,
	options: { readonly fetch: FetchFn }
): Promise<RemoteIiifResource> {
	const url = input instanceof URL ? input : remoteIiifUrl(input);
	const document = await fetchRemoteJson(url, options.fetch);
	const { canvases, collectionItems } = REMOTE_IIIF_LIMITS;
	const refuse = (reason: string) =>
		new RemoteIiifRejectedError({ url: url.href, host: url.hostname, reason });

	let parsed: Image | Manifest | Collection;
	try {
		parsed = IIIF.parse(document);
	} catch (cause) {
		throw refuse(
			looksLikeImageService(document)
				? `${url.hostname} describes this image but serves no tiles or regions of it, so it ` +
						`can't be drawn or aligned: ${messageOf(cause)}. Download the image and add it from ` +
						`a file instead.`
				: `${url.hostname} didn't send a IIIF Manifest, Collection, or image description: ` +
						`${messageOf(cause)}. If you copied a viewer page's address, look for a IIIF link ` +
						`on that page.`
		);
	}

	if (parsed.type === 'manifest' && parsed.canvases.length > canvases) {
		throw refuse(
			`That Manifest lists ${parsed.canvases.length} canvases. Ballastella can browse up to ` +
				`${canvases} at once. If it belongs to a Collection of volumes, paste the Collection's ` +
				`address instead to open one volume at a time.`
		);
	}

	if (parsed.type === 'collection' && parsed.items.length > collectionItems) {
		throw refuse(
			`That Collection lists ${parsed.items.length} items. Ballastella can browse up to ` +
				`${collectionItems} at once.`
		);
	}

	return { kind: parsed.type, url: url.href, document, parsed };
}

export async function fetchRemoteJson(url: URL, fetch: FetchFn): Promise<unknown> {
	const host = url.hostname;
	const { documentBytes, timeoutMs } = REMOTE_IIIF_LIMITS;
	const refuse = (reason: string) => new RemoteIiifRejectedError({ url: url.href, host, reason });

	const text = await fetchWithin(
		url.href,
		{
			fetch,
			timeoutMs,
			headers: { accept: 'application/ld+json, application/json;q=0.9' },
			refuse: (fault) =>
				refuse(
					fault.kind === 'timeout'
						? `${host} didn't respond within ${Math.round(timeoutMs / 1000)} seconds. Try ` +
								`again, or check the address.`
						: fault.kind === 'unreachable'
							? `Couldn't reach ${host}: ${fault.detail}. You may be offline, the host may be ` +
								`down, or it may not allow other websites to read its files.`
							: `${host} returned ${fault.answered} for that address.`
				)
		},
		async (response) => {
			const contentType = response.headers.get('content-type') ?? '';

			if (isImageContentType(contentType)) {
				throw new RemoteImageResponseError({
					url: url.href,
					host,
					contentType: contentType.split(';')[0]?.trim() ?? contentType
				});
			}

			if (/^\s*text\/html\b/i.test(contentType)) {
				throw refuse(
					`${host} sent a web page instead of a IIIF description. Look for a IIIF or ` +
						`Manifest link on the page you copied the address from.`
				);
			}

			const bytes = await readCapped(response, documentBytes, (read) =>
				refuse(
					`${host} is sending a IIIF description larger than ${Math.round(documentBytes / 1024)} ` +
						`kB (${read} bytes so far), which is more than Ballastella reads.`
				)
			);
			return bytes.text();
		}
	);

	try {
		return JSON.parse(text) as unknown;
	} catch (cause) {
		throw refuse(`${host} sent something that isn't JSON: ${messageOf(cause)}.`);
	}
}

function looksLikeImageService(document: unknown): boolean {
	const record = asRecord(document);
	if (record === null) return false;

	if (record['protocol'] === 'http://iiif.io/api/image') return true;

	for (const key of ['type', '@type']) {
		const value = record[key];
		if (typeof value === 'string' && value.startsWith('ImageService')) return true;
	}

	const contexts = record['@context'];
	for (const context of Array.isArray(contexts) ? contexts : [contexts]) {
		if (typeof context === 'string' && context.includes('/api/image/')) return true;
	}

	return false;
}
