import { RemoteIiifRejectedError, remoteIiifUrl } from './remote-resource.js';
import { canonicalServiceUri } from './service-uri.js';

export function imageServiceUriCrossingBoundary(selected: string): string {
	const trimmed = selected.trim();
	if (trimmed === '') {
		throw new RemoteIiifRejectedError({
			url: '',
			reason:
				`That canvas has no IIIF image service, so it can't be aligned. It may be a video, a ` +
				`plain image file, or a choice of layers.`
		});
	}
	return canonicalServiceUri(remoteIiifUrl(trimmed).href);
}
