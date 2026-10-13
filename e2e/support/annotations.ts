import { expect, type Locator, type Page } from './test.js';

const PROJECT_NAME = 'Amsterdam 1625';
export const PROJECT_DIRECTORY = 'amsterdam-1625';

export const baseMap = (page: Page) => page.getByTestId('base-map-pane');

export async function clickAt(target: Locator, fx: number, fy: number) {
	const box = (await target.boundingBox())!;
	await target.click({ position: { x: box.width * fx, y: box.height * fy } });
}

export async function openNewProject(page: Page) {
	await page.getByRole('button', { name: 'New Project' }).click();
	const dialog = page.getByRole('dialog', { name: 'New Project' });
	await dialog.getByLabel('Project name').fill(PROJECT_NAME);
	await dialog.getByRole('button', { name: 'Create' }).click();
	await expect(page.getByTestId('project-name')).toHaveText(PROJECT_NAME);
}

export const saved = (page: Page) => expect(page.getByRole('status')).toHaveText('Saved here');

export async function openAnnotationLayer(page: Page) {
	await expect(page.getByTestId('opening-view')).toHaveAttribute(
		'data-opening-view',
		/^(content|default)$/,
		{ timeout: 30_000 }
	);
	await expect
		.poll(() => page.evaluate(() => window.ballastellaLayerStack !== undefined))
		.toBe(true);
	await page.evaluate(async () => {
		const { map } = window.ballastellaLayerStack!;
		map.setZoom(10);
		map.setCenter([4.9, 52.37]);
		await new Promise<void>((resolve) => {
			map.once('idle', () => resolve());
			setTimeout(resolve, 3000);
		});
	});
	const disclosure = page.getByTestId('layer-row').first().getByTestId('layer-disclosure');
	if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click();
	await expect(page.getByTestId('layer-contents')).toBeVisible();
}

export async function startAnnotating(page: Page) {
	await page.goto('/');
	await openNewProject(page);
	await page.getByTestId('add-annotation-layer').click();
	await saved(page);
	const layerId = await page.getByTestId('layer-row').first().getAttribute('data-layer-id');
	await openAnnotationLayer(page);
	return layerId!;
}

export async function chooseTool(page: Page, tool: 'point' | 'line' | 'polygon' | 'circle') {
	if ((await page.getByTestId('annotation-tools').count()) === 0) {
		await page.getByTestId('annotation-new').click();
	}
	await page.getByTestId(`annotation-tool-${tool}`).click();
}

export async function drawPin(page: Page, fx: number, fy: number) {
	await chooseTool(page, 'point');
	await clickAt(baseMap(page), fx, fy);
	await saved(page);
}

export async function drawShape(
	page: Page,
	tool: 'line' | 'polygon',
	points: readonly (readonly [number, number])[]
) {
	await chooseTool(page, tool);
	for (const [fx, fy] of points) await clickAt(baseMap(page), fx, fy);
	await page.getByTestId('annotation-done').click();
	await saved(page);
}

export async function drawCircle(
	page: Page,
	center: readonly [number, number],
	edge: readonly [number, number]
) {
	await chooseTool(page, 'circle');
	await clickAt(baseMap(page), center[0], center[1]);
	await clickAt(baseMap(page), edge[0], edge[1]);
	await saved(page);
}

export const paintedBy = (page: Page, annotationId: string) =>
	page.evaluate(
		(id) => [
			...new Set(
				(window.ballastellaLayerStack?.map.queryRenderedFeatures() ?? [])
					.filter((feature) => feature.properties['ballastella:id'] === id)
					.map((feature) => feature.layer.id)
			)
		],
		annotationId
	);
