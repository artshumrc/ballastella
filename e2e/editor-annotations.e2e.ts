import {
	baseMap,
	chooseTool,
	clickAt,
	drawCircle,
	drawPin,
	drawShape,
	openAnnotationLayer,
	paintedBy,
	PROJECT_DIRECTORY,
	saved,
	startAnnotating
} from './support/annotations.js';
import { routeBaseMapArchive } from './support/editor-deployment.js';
import { readStoredJson } from './support/stored-file.js';
import { expect, test } from './support/test.js';

type Collection = {
	type: string;
	features: {
		id: string;
		geometry: { type: string; coordinates: number[][][] };
		'ballastella:circle'?: { radiusMeters: number };
	}[];
};

test.beforeEach(async ({ page }) => routeBaseMapArchive(page));

test('a pin, a line, an announced shape, and a circle land in the Annotation Layer’s own file as portable GeoJSON', async ({
	page
}) => {
	const layerId = await startAnnotating(page);
	const status = page.getByTestId('annotation-status');

	await drawPin(page, 0.3, 0.3);
	await drawShape(page, 'line', [
		[0.4, 0.4],
		[0.6, 0.45]
	]);
	await chooseTool(page, 'polygon');
	await expect(status).toContainText('Click the map to start');
	await clickAt(baseMap(page), 0.5, 0.6);
	await expect(status).toContainText('1 point. 2 more needed');
	await clickAt(baseMap(page), 0.7, 0.6);
	await clickAt(baseMap(page), 0.6, 0.8);
	await expect(status).toContainText('3 points. Done to finish');
	await page.getByTestId('annotation-done').click();
	await expect(status).toContainText('Shape added');
	await expect(status).toHaveAttribute('data-tool', 'select');
	await saved(page);
	await drawCircle(page, [0.3, 0.65], [0.45, 0.8]);

	const file = `${PROJECT_DIRECTORY}/annotations/${layerId}.geojson`;
	const collection = (await readStoredJson<Collection>(page, file))!;
	const [pin, line, polygon, circle] = collection.features;
	expect(collection.type).toBe('FeatureCollection');
	expect(collection.features.map((feature) => feature.geometry.type)).toEqual([
		'Point',
		'LineString',
		'Polygon',
		'Polygon'
	]);
	for (const [feature, length] of [
		[polygon, 4],
		[circle, 65]
	] as const) {
		const ring = feature.geometry.coordinates[0];
		expect(ring).toHaveLength(length);
		expect(ring.at(0)).toEqual(ring.at(-1));
	}
	expect(circle['ballastella:circle']?.radiusMeters).toBeGreaterThan(0);
	expect(
		(await readStoredJson<{ layers: { geojsonRef: string }[] }>(
			page,
			`${PROJECT_DIRECTORY}/project.json`
		))!.layers[0].geojsonRef
	).toBe(`annotations/${layerId}.geojson`);

	const painted = `ballastella-layer-${layerId}`;
	await expect.poll(() => paintedBy(page, pin.id)).toContain(`${painted}-point`);
	await expect.poll(() => paintedBy(page, line.id)).toContain(`${painted}-line-solid`);
	await expect.poll(() => paintedBy(page, polygon.id)).toContain(`${painted}-fill`);
	await expect.poll(() => paintedBy(page, circle.id)).toContain(`${painted}-fill`);

	await page.reload();
	await openAnnotationLayer(page);
	await expect(page.getByTestId('annotation-row')).toHaveCount(4);
	await expect.poll(() => paintedBy(page, circle.id)).toContain(`${painted}-fill`);
	expect(await readStoredJson(page, file)).toEqual(collection);
});
