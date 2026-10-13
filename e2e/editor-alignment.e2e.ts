import { parseAnnotation, validateAnnotation } from '@allmaps/annotation';

import {
	basePoints,
	expectWarpedDrawn,
	imagePoints,
	ingestMapImage,
	makePair,
	rows,
	waitForSurface,
	warpedTiles
} from './support/alignment-workspace.js';
import { PROJECT_DIRECTORY } from './support/annotations.js';
import { routeBaseMapArchive } from './support/editor-deployment.js';
import { readStoredJson, storedPaths } from './support/stored-file.js';
import { expect, test } from './support/test.js';

test.beforeEach(async ({ page }) => routeBaseMapArchive(page));

test('an Alignment is a valid Georeference Annotation on disk, draws warped, and restores across a reload', async ({
	page
}) => {
	const { imageId, layerId } = await ingestMapImage(page);

	const stored = await storedPaths(page);
	const pyramid = stored.filter((path) => path.includes(`/images/${imageId}/`));
	expect(pyramid.filter((path) => path.endsWith('/0/default.jpg'))).toHaveLength(9);
	expect(pyramid.some((path) => path.endsWith('/manifest.json'))).toBe(true);
	expect(await readStoredJson(page, `images/${imageId}/info.json`)).toMatchObject({
		id: `https://unset.invalid/${imageId}`,
		profile: 'level0',
		width: 700,
		height: 500,
		tiles: [{ width: 256, height: 256, scaleFactors: [1, 2, 4] }]
	});

	await page.goto(`/align/?p=${PROJECT_DIRECTORY}&layer=${layerId}`);
	await waitForSurface(page);
	await makePair(page, [0.3, 0.3]);
	await makePair(page, [0.55, 0.45]);
	await makePair(page, [0.75, 0.65]);

	const alignmentPath = `alignments/${imageId}.json`;
	await expect
		.poll(
			async () =>
				(await readStoredJson<{ body: { features: unknown[] } }>(page, alignmentPath))?.body
					.features.length
		)
		.toBe(3);
	const annotation = await readStoredJson(page, alignmentPath);
	expect(() => validateAnnotation(annotation)).not.toThrow();
	const [map] = parseAnnotation(annotation);
	expect(map.gcps).toHaveLength(3);
	expect(map.resourceMask).toHaveLength(4);
	expect(map.resource).toMatchObject({
		id: `https://unset.invalid/${imageId}`,
		width: 700,
		height: 500
	});
	expect(map.transformation).toStrictEqual({ type: 'polynomial', options: { order: 1 } });

	await expectWarpedDrawn(page);
	expect(await warpedTiles(page)).toBeGreaterThan(0);

	const coordinates = await rows(page).allInnerTexts();
	await page.reload();
	await waitForSurface(page);

	await expect(rows(page)).toHaveCount(3);
	await expect(imagePoints(page)).toHaveText(['1', '2', '3']);
	await expect(basePoints(page)).toHaveText(['1', '2', '3']);
	expect(await rows(page).allInnerTexts()).toEqual(coordinates);
	await expectWarpedDrawn(page);
	expect(await warpedTiles(page)).toBeGreaterThan(0);
});
