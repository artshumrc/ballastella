import AxeBuilder from '@axe-core/playwright';

import { waitForSurface } from './support/alignment-workspace.js';
import { routeBaseMapArchive } from './support/editor-deployment.js';
import {
	MAP_LAYER_ID,
	projectFiles,
	servePublishedSite,
	siteRecord
} from './support/published-site.js';
import { writeStoredFiles } from './support/stored-file.js';
import { expect, test, type Page } from './support/test.js';

const PROJECT = 'boston-1775';
const PROJECT_NAME = 'Boston 1775';
const PROJECT_FILES = projectFiles(PROJECT, PROJECT_NAME);

const EDITOR_ROUTES: { path: string; ready: (page: Page) => Promise<void> }[] = [
	{
		path: '/',
		ready: (page) => expect(page.getByRole('main')).toContainText(PROJECT_NAME)
	},
	{
		path: `/?p=${PROJECT}`,
		ready: (page) => expect(page.getByTestId('project-name')).toHaveText(PROJECT_NAME)
	},
	{
		path: `/align?p=${PROJECT}&layer=${MAP_LAYER_ID}`,
		ready: waitForSurface
	}
];

const VIEWER_ROUTES: { path: string; ready: (page: Page) => Promise<void> }[] = [
	{
		path: '/',
		ready: (page) => expect(page.getByTestId('front-page-projects')).toContainText(PROJECT_NAME)
	},
	{
		path: `/?p=${PROJECT}`,
		ready: (page) => expect(page.getByTestId('reader-map-pane')).toBeVisible()
	},
	{
		path: `/?p=${PROJECT}&unwarped=${MAP_LAYER_ID}`,
		ready: (page) =>
			expect(page.getByRole('heading', { level: 2, name: 'Blaeu’s plan of 1625' })).toBeVisible()
	}
];

const violations = async (page: Page) =>
	(
		await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
	).violations.map(({ id, help, nodes }) => ({ id, help, targets: nodes.map((n) => n.target) }));

test.beforeEach(async ({ page }) => routeBaseMapArchive(page));

test('reports a violation it is shown', async ({ page }) => {
	await page.goto('/');
	await page.evaluate(() => document.body.append(document.createElement('img')));
	expect((await violations(page)).map(({ id }) => id)).toContain('image-alt');
});

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(`${colorScheme} theme`, () => {
		test.use({ colorScheme });

		const expectAccessible = async (page: Page) => {
			await expect(page.locator('html')).toHaveAttribute('data-theme', `carto-${colorScheme}`);
			expect(await violations(page)).toEqual([]);
		};

		for (const { path, ready } of EDITOR_ROUTES) {
			test(`editor ${path}`, async ({ page }) => {
				await page.goto('/');
				await writeStoredFiles(page, PROJECT_FILES);
				await page.goto(path);
				await ready(page);
				await expectAccessible(page);
			});
		}

		for (const { path, ready } of VIEWER_ROUTES) {
			test(`viewer ${path}`, async ({ page }) => {
				const site = await servePublishedSite(
					{
						'ballastella-site.json': siteRecord([
							{ directory: PROJECT, name: PROJECT_NAME, onFrontPage: true }
						]),
						...PROJECT_FILES
					},
					{ prefixes: [''] }
				);
				// The placeholder id makes the unwarped view refuse the sheet; a configured site has a real one.
				await page.route('**/info.json', async (route) => {
					const response = await route.fetch();
					const id = route
						.request()
						.url()
						.replace(/\/info\.json$/, '');
					await route.fulfill({ response, json: { ...(await response.json()), id } });
				});
				try {
					await page.goto(new URL(path, site.sites[0].url).href);
					await ready(page);
					await expectAccessible(page);
				} finally {
					await site.close();
				}
			});
		}
	});
}
