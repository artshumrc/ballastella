import { routeBaseMapArchive } from './support/editor-deployment.js';
import {
	MAP_LAYER_ID,
	projectFiles,
	servePublishedSite,
	siteRecord
} from './support/published-site.js';
import { expect, test, type Page } from './support/test.js';

test.beforeEach(async ({ page }) => routeBaseMapArchive(page));

const layerStack = (page: Page) => page.getByRole('list', { name: 'Layers, top first' });

async function mapReady(page: Page) {
	await expect(page.getByTestId('reader-map-pane')).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => window.ballastellaReaderMap !== undefined), { timeout: 30_000 })
		.toBe(true);
}

const tilesOnceFitted = (page: Page) =>
	page.evaluate(async (id) => {
		const { map, warped } = window.ballastellaReaderMap!;
		map.fitBounds(warped[id].getBounds(), { animate: false });
		await new Promise((resolve) => setTimeout(resolve, 500));
		return warped[id].renderer?.tileCache?.getCachedTiles?.().length ?? 0;
	}, MAP_LAYER_ID);

test('serves the hub and its Projects over plain HTTP, at a domain root and in a subdirectory, listing only those on the Front Page', async ({
	page
}) => {
	const site = await servePublishedSite({
		'ballastella-site.json': siteRecord([
			{ directory: 'amsterdam-1625', name: 'Amsterdam 1625', onFrontPage: false },
			{ directory: 'boston-1775', name: 'Boston 1775', onFrontPage: true }
		]),
		...projectFiles('amsterdam-1625', 'Amsterdam 1625'),
		...projectFiles('boston-1775', 'Boston 1775')
	});
	try {
		for (const served of site.sites) {
			await page.goto(served.url);

			await expect(page.getByRole('heading', { level: 1, name: 'Front Page' })).toBeVisible();
			await expect(page.getByTestId('front-page-projects')).toContainText('Boston 1775');
			await expect(page.getByTestId('front-page-projects')).not.toContainText('Amsterdam 1625');

			await page.getByRole('link', { name: 'Boston 1775' }).click();
			await expect(page.getByTestId('page-heading')).toHaveText('Boston 1775');
			await expect(page).toHaveURL(`${served.url}?p=boston-1775`);
			await expect(layerStack(page)).toContainText('Blaeu’s plan of 1625');
			await expect(layerStack(page)).toContainText('Warehouses');
			await mapReady(page);

			await page.goto(`${served.url}?p=amsterdam-1625`);
			await expect(page.getByTestId('page-heading')).toHaveText('Amsterdam 1625');
			await expect(layerStack(page)).toContainText('Blaeu’s plan of 1625');
			await expect(layerStack(page)).toContainText('Warehouses');
			await mapReady(page);
			await expect(page.getByTestId('stack-status')).toHaveAttribute('data-drawn', '2');
			await expect.poll(() => tilesOnceFitted(page)).toBeGreaterThan(0);

			expect(served.requests.filter((asked) => !asked.startsWith(`${served.prefix}/`))).toEqual([]);
			expect(served.failures).toEqual([]);
		}
	} finally {
		await site.close();
	}
});
