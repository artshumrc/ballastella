import type { FetchFn } from '../injection/store-image-fetch.js';
import { remoteIiifUrl } from '../remote-iiif/remote-resource.js';
import { RemoteRefusal, fetchWithin, isImageContentType, readCapped } from './fetch-within.js';

export const REMOTE_IMAGE_LIMITS = {
	responseBytes: 256 * 1024 * 1024,
	timeoutMs: 120_000
};

class RemoteImageRefusedError extends RemoteRefusal {
	override readonly name = 'RemoteImageRefusedError';
}

export async function fetchRemoteImageFile(
	input: string | URL,
	options: { readonly fetch: FetchFn }
): Promise<File> {
	const url = input instanceof URL ? input : remoteIiifUrl(input);
	const host = url.hostname;
	const { responseBytes, timeoutMs } = REMOTE_IMAGE_LIMITS;
	const refuse = (reason: string) => new RemoteImageRefusedError({ url: url.href, host, reason });

	return fetchWithin(
		url.href,
		{
			fetch: options.fetch,
			timeoutMs,
			refuse: (fault) =>
				refuse(
					fault.kind === 'timeout'
						? `${host} didn't finish sending that image within ` +
								`${Math.round(timeoutMs / 1000)} seconds. Try again.`
						: fault.kind === 'unreachable'
							? `Couldn't reach ${host}: ${fault.detail}. You may be offline, the host may be ` +
								`down, or it may not allow other websites to read its files. If you can open the ` +
								`image in a browser tab, save it and add it from a file instead.`
							: `${host} returned ${fault.answered} for that address.`
				)
		},
		async (response) => {
			const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';

			if (!isImageContentType(contentType)) {
				throw refuse(
					`${host} sent ${contentType || 'a response with no type'} instead of an image.`
				);
			}

			// An SVG has no pixel dimensions to cut a pyramid to.
			if (/^image\/svg\b/i.test(contentType)) {
				throw refuse(
					`That address is an SVG drawing, not a scanned image. Export it as a PNG or JPEG ` +
						`at the size you want, and add that instead.`
				);
			}

			const bytes = await readCapped(response, responseBytes, (read) =>
				refuse(
					`${host} is sending an image larger than ` +
						`${Math.round(responseBytes / (1024 * 1024))} MB (${read} bytes so far), which is ` +
						`more than Ballastella can take in one piece.`
				)
			);
			return new File([bytes], fileNameFor(url, contentType), { type: contentType });
		}
	);
}

function fileNameFor(url: URL, contentType: string): string {
	const segment = url.pathname.split('/').filter(Boolean).pop() ?? '';
	let name: string;
	try {
		name = decodeURIComponent(segment);
	} catch {
		name = segment;
	}
	if (name === '') name = url.hostname;
	if (/\.[a-z0-9]{2,4}$/i.test(name)) return name;
	const subtype = contentType.slice('image/'.length).toLowerCase();
	return `${name}.${subtype === 'jpeg' ? 'jpg' : /^[a-z0-9]+$/.test(subtype) ? subtype : 'img'}`;
}
