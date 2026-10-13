import { readFile } from 'node:fs/promises';

import type { Page, Route } from './test.js';

const fixture = (name: string) =>
	readFile(new URL(`../fixtures/base-map/${name}`, import.meta.url));

const fulfillRange = (route: Route, archive: Buffer) => {
	const asked = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
	const start = Number(asked?.[1] ?? 0);
	const end = Math.min(Number(asked?.[2] || archive.length - 1), archive.length - 1);
	return route.fulfill({
		status: asked ? 206 : 200,
		headers: {
			'access-control-allow-origin': '*',
			'content-type': 'application/octet-stream',
			...(asked && { 'content-range': `bytes ${start}-${end}/${archive.length}` })
		},
		body: archive.subarray(start, end + 1)
	});
};

export async function routeBaseMapArchive(page: Page) {
	const archive = await fixture('amsterdam-centre.pmtiles');
	const raster = await fixture('terrain-tile.png');
	await page.route(/\.pmtiles$/, (route) => fulfillRange(route, archive));
	await page.route(/elevation-tiles-prod\/terrarium\/|s2cloudless|USGSNAIPImagery/, (route) =>
		route.fulfill({
			headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' },
			body: raster
		})
	);
}
