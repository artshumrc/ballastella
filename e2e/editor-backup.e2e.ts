import { unpackTar } from 'modern-tar';
import { readFile } from 'node:fs/promises';

import { paintedBy } from './support/annotations.js';
import { routeBaseMapArchive } from './support/editor-deployment.js';
import { storedPaths, writeStoredFiles } from './support/stored-file.js';
import { DEFAULT_WORKSPACE, expect, test } from './support/test.js';
import {
	doorButton,
	editOpenWorkspace,
	expectWorkspaceNamed,
	seedRemoteRelationship
} from './support/workspace.js';

const projectJson = (name: string, annotationRef?: string) =>
	JSON.stringify({
		formatVersion: 1,
		name,
		updatedAt: '2025-03-04T11:22:33.000Z',
		layers: [
			{
				id: 'l1',
				name: 'The 1625 plan',
				visible: true,
				order: 0,
				kind: 'map',
				opacity: 0.8,
				imageId: 'amsterdam-1625'
			},
			...(annotationRef
				? [
						{
							id: 'l2',
							name: 'Names on the water',
							visible: true,
							order: 1,
							kind: 'annotation',
							geojsonRef: annotationRef
						}
					]
				: [])
		],
		baseMap: null
	});

const WORKSPACE_FILES = {
	'amsterdam-1625/project.json': projectJson('Amsterdam 1625', 'annotations/warehouses.geojson'),
	'amsterdam-1625/annotations/warehouses.geojson': JSON.stringify({
		type: 'FeatureCollection',
		features: [
			{
				type: 'Feature',
				id: 'label',
				geometry: { type: 'Point', coordinates: [4.9, 52.3676] },
				properties: { 'marker-symbol': 'label', title: 'Zuiderzee', 'marker-size': 'large' }
			}
		]
	}),
	'the-canal-ring/project.json': projectJson('The Canal Ring'),
	'alignments/amsterdam-1625.json': '{"type":"Annotation","id":"amsterdam-1625"}',
	'images/amsterdam-1625/info.json': '{"width":4096,"height":3072}',
	'images/amsterdam-1625/0,0,256,256/256,256/0/default.jpg': 'stands in for a tile',
	'index.html': '<!doctype html><title>a stale site</title>',
	'ballastella-site.json': '{"projects":[]}',
	'_app/immutable/chunks/abc123.js': 'export{}'
};

const expectOnlyTheWork = (paths: string[], workspace: string) => {
	const at = (path: string) => `${workspace}/${path}`;
	for (const path of [
		'amsterdam-1625/project.json',
		'the-canal-ring/project.json',
		'alignments/amsterdam-1625.json'
	]) {
		expect(paths).toContain(at(path));
	}
	expect(paths.filter((path) => path.startsWith(at('images/amsterdam-1625/')))).toHaveLength(2);
	expect(paths).not.toContain(at('index.html'));
	expect(paths).not.toContain(at('ballastella-site.json'));
	expect(paths.filter((path) => path.startsWith(at('_app/')))).toEqual([]);
};

test('backs up the work and not the site, then restores it as a new unbound Workspace that draws', async ({
	page
}) => {
	await routeBaseMapArchive(page);
	await page.goto('./');
	await writeStoredFiles(page, WORKSPACE_FILES);
	await seedRemoteRelationship(page, 'ada', 'atlas');
	await page.reload();
	await expect(doorButton(page)).toHaveText('Sync');

	await editOpenWorkspace(page);
	const downloading = page.waitForEvent('download');
	await page.getByTestId('back-up-workspace').click();
	const download = await downloading;
	expect(download.suggestedFilename()).toBe(`${DEFAULT_WORKSPACE}.tar`);
	const backup = await readFile(await download.path());
	const names = (await unpackTar(new Uint8Array(backup), { strict: true })).map(
		(entry) => entry.header.name
	);
	expect(names[0]).toBe(`${DEFAULT_WORKSPACE}/`);
	expectOnlyTheWork(names, DEFAULT_WORKSPACE);
	const outcome = page.getByTestId('transfer-outcome');
	await expect(outcome).toContainText(`${DEFAULT_WORKSPACE}.tar`);

	await page.getByTestId('restore-file').setInputFiles({
		name: `${DEFAULT_WORKSPACE}.tar`,
		mimeType: 'application/x-tar',
		buffer: backup
	});
	await expect(outcome).toContainText('Share Links', { timeout: 30_000 });
	await expect(outcome).toContainText('not been touched');

	const restored = `${DEFAULT_WORKSPACE} (2)`;
	await expectWorkspaceNamed(page, restored);
	const paths = await storedPaths(page);
	for (const path of Object.keys(WORKSPACE_FILES)) {
		expect(paths).toContain(`${DEFAULT_WORKSPACE}/${path}`);
	}
	expectOnlyTheWork(paths, restored);
	await expect(doorButton(page)).toHaveText('Sync with GitHub');
	await expect(page.getByTestId('remote-status-slot')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Amsterdam 1625' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'The Canal Ring' })).toBeVisible();

	await page.keyboard.press('Escape');
	await page.getByRole('link', { name: 'Amsterdam 1625' }).click();
	await expect
		.poll(() => paintedBy(page, 'label'), { timeout: 20_000 })
		.toEqual(['ballastella-layer-l2-label']);
});
