import { RemoteIiifRejectedError, remoteIiifUrl } from './remote-resource.js';
import { canonicalServiceUri } from './service-uri.js';

export function imageServiceUriCrossingBoundary(selected: string): string {
	const trimmed = selected.trim();
	if (trimmed === '') {
		throw new RemoteIiifRejectedError({
			url: '',
			reason:
				`That canvas does not paint a IIIF image service, so there is nothing to align. It may ` +
				`be a video, a plain image file, or a choice of layers — any of those can still be ` +
				`viewed, but aligning needs a tiled image service (ADR-0014).`
		});
	}
	return canonicalServiceUri(remoteIiifUrl(trimmed).href);
}
