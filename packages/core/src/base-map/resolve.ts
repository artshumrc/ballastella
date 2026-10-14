import { BASE_MAP_CATALOG } from './catalog';
import type { BaseMapCatalog, BaseMapEntry } from './entry';
import { isAbsoluteUrl } from './style';

type BaseMapResolution = {
	readonly entry: BaseMapEntry;
	readonly requestedId: string | null;
	readonly fellBack: boolean;
};

export function resolveBaseMap(
	requestedId: string | null | undefined,
	catalog: BaseMapCatalog = BASE_MAP_CATALOG
): BaseMapResolution {
	const fallback = defaultEntry(catalog);
	const asked = requestedId ?? null;
	if (asked === null) return { entry: fallback, requestedId: null, fellBack: false };
	const found = catalog.entries.find((entry) => entry.id === asked);
	if (found) return { entry: found, requestedId: asked, fellBack: false };
	return { entry: fallback, requestedId: asked, fellBack: true };
}

function defaultEntry(catalog: BaseMapCatalog = BASE_MAP_CATALOG): BaseMapEntry {
	const first = catalog.entries[0];
	if (first === undefined) {
		throw new Error('The Base Map catalog is empty; this deployment can show no Base Map.');
	}
	return catalog.entries.find((entry) => entry.id === catalog.defaultId) ?? first;
}

export function baseMapFallbackNotice(resolution: BaseMapResolution): string | null {
	if (!resolution.fellBack) return null;
	return (
		`This Project uses a Base Map called “${resolution.requestedId}”, which isn’t ` +
		`available here. Showing “${resolution.entry.label}” instead.`
	);
}

export function baseMapUnavailableNotice(entry: BaseMapEntry, host: string | null): string {
	const where = host === null ? 'this site' : host;
	return (
		`The Base Map “${entry.label}” couldn’t load from ${where}. ` +
		'Your work is safe: Map Images, Alignments and Annotations are still here and still ' +
		'saving, and they’ll draw over a Base Map again once one loads. ' +
		(entry.needsNetwork
			? 'This Base Map comes from another server, so the problem is probably that server, not ' +
				'your connection. Try another Base Map, or make this Project available offline while ' +
				'one is working, so it keeps drawing next time.'
			: 'This Base Map is served by this site, and the site is missing a file it needs. The ' +
				'site’s author needs to restore it.')
	);
}

export function baseMapArchiveHost(entry: BaseMapEntry): string | null {
	try {
		return new URL(entry.archive).host;
	} catch {
		return null;
	}
}

export function baseMapNotInSiteNotice(
	entry: BaseMapEntry,
	site: { readonly bundledAssets: boolean; readonly cachedTiles: boolean }
): string {
	if (site.bundledAssets) return '';
	if (!site.cachedTiles && !isAbsoluteUrl(entry.archive)) {
		return (
			'This site has no copy of the Base Map, so only the Map Images and the Pins, Lines and ' +
			'Shapes are drawn. The author’s Labels aren’t drawn, because the site lacks the ' +
			'typefaces they need. Base Maps marked “needs network” still work.'
		);
	}
	return (
		'This site doesn’t include the Base Map’s labels and symbols, so the Base Map shows no ' +
		'place names and the author’s Labels aren’t drawn. The Map Images and the other ' +
		'Annotations are unaffected.'
	);
}
