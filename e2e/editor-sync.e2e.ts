import { createFakeGitHub } from '../packages/core/src/remote/fake-github.js';
import { routeBaseMapArchive } from './support/editor-deployment.js';
import { servePublishedSite, type SiteFiles } from './support/published-site.js';
import { writeStoredFiles } from './support/stored-file.js';
import { expect, test, type Page } from './support/test.js';
import {
	createWorkspace,
	doorButton,
	editOpenWorkspace,
	seedGitHubCredential,
	seedRemoteRelationship
} from './support/workspace.js';

const OWNER = 'ada';
const REPOSITORY = 'atlas';
const REMOTE = `${OWNER}/${REPOSITORY}`;
const TILE = 'images/aaa/0,0,256,256/256,256/0/default.jpg';
const REMOTE_FILES = {
	'README.md': '# Atlas\n',
	CNAME: 'atlas.example\n',
	'docs/guide.md': 'How to\n'
};

const projectFiles = (directory: string, name: string) => ({
	[`${directory}/project.json`]: JSON.stringify({
		formatVersion: 1,
		name,
		updatedAt: '2026-01-02T03:04:05.000Z',
		onFrontPage: true,
		layers: [
			{
				id: 'l1',
				name: 'The 1625 plan',
				visible: true,
				order: 0,
				kind: 'map',
				opacity: 0.8,
				imageId: 'aaa'
			},
			{
				id: 'l2',
				name: 'Warehouses',
				visible: true,
				order: 1,
				kind: 'annotation',
				geojsonRef: 'annotations/l2.geojson',
				defaultStyle: {}
			}
		],
		baseMap: null,
		baseMapAppearance: { streets: false, relief: true, highContrast: false }
	}),
	[`${directory}/annotations/l2.geojson`]: '{"type":"FeatureCollection","features":[]}',
	'alignments/aaa.json': '{"type":"Annotation","id":"aaa"}',
	'images/aaa/info.json': JSON.stringify({
		'@context': 'http://iiif.io/api/image/3/context.json',
		id: 'https://unset.invalid/aaa',
		type: 'ImageService3',
		protocol: 'http://iiif.io/api/image',
		profile: 'level0',
		width: 1024,
		height: 768,
		tiles: [{ width: 256, height: 256, scaleFactors: [1, 2, 4] }]
	}),
	[TILE]: 'stands in for a tile'
});

async function openWorkspace(page: Page, files: Record<string, string>) {
	const github = await createFakeGitHub({
		owner: OWNER,
		repository: REPOSITORY,
		tree: REMOTE_FILES
	});
	await page.route('https://api.github.com/**', async (route) => {
		const request = route.request();
		const method = request.method();
		const response = await github.fetch(request.url(), {
			method,
			headers: await request.allHeaders(),
			body: method === 'GET' || method === 'HEAD' ? undefined : (request.postData() ?? undefined)
		});
		await route.fulfill({
			status: response.status,
			headers: Object.fromEntries(response.headers),
			body: Buffer.from(await response.arrayBuffer())
		});
	});
	await routeBaseMapArchive(page);

	await page.goto('./');
	await writeStoredFiles(page, files);
	await seedRemoteRelationship(page, OWNER, REPOSITORY);
	await seedGitHubCredential(page, 'github_pat_11ABCDE0000abcdefghijklmnop');
	await page.reload();
	await expect(page.getByRole('heading', { level: 2, name: 'Projects' })).toBeVisible();
	return github;
}

const syncDialog = (page: Page) => page.getByRole('dialog', { name: 'Sync with GitHub' });

async function sync(page: Page) {
	await editOpenWorkspace(page);
	await page.getByTestId('enable-pages').click();
	await expect(page.getByTestId('pages-enabled')).toBeVisible({ timeout: 60_000 });
	await page.keyboard.press('Escape');
	await doorButton(page).click();
	const dialog = syncDialog(page);
	await expect(dialog.getByTestId('sync-site-breakdown')).toBeVisible();
	await expect(dialog.getByTestId('sync-budget')).toBeVisible({ timeout: 60_000 });
	await dialog.getByTestId('sync-send').click();
	await expect(page.getByTestId('sync-status')).toContainText(`Sent to ${REMOTE}`, {
		timeout: 120_000
	});
}

async function takeWorkspace(page: Page): Promise<SiteFiles> {
	const encoded = await page.evaluate(async () => {
		const files: Record<string, string> = {};
		const walk = async (directory: FileSystemDirectoryHandle, prefix: string) => {
			for await (const [name, entry] of directory.entries()) {
				if (entry.kind === 'directory') {
					await walk(entry as FileSystemDirectoryHandle, `${prefix}${name}/`);
					continue;
				}
				const file = await (entry as FileSystemFileHandle).getFile();
				let binary = '';
				for (const byte of new Uint8Array(await file.arrayBuffer())) {
					binary += String.fromCharCode(byte);
				}
				files[`${prefix}${name}`] = btoa(binary);
			}
		};
		await walk(await workspaceRoot(), '');
		return files;
	});
	return Object.fromEntries(
		Object.entries(encoded).map(([path, base64]) => [path, Buffer.from(base64, 'base64')])
	);
}

test('sends the Workspace, .nojekyll and all; then has nothing to resend, and clears for the next Workspace', async ({
	page
}) => {
	const github = await openWorkspace(page, projectFiles('amsterdam-1625', 'Amsterdam 1625'));

	await sync(page);

	const arrived = [...github.files().keys()];
	expect(arrived).toEqual(
		expect.arrayContaining([
			'.nojekyll',
			'index.html',
			'ballastella-site.json',
			'amsterdam-1625/project.json',
			TILE,
			...Object.keys(REMOTE_FILES)
		])
	);
	expect(arrived.filter((path) => path.startsWith('_app/')).length).toBeGreaterThan(5);
	const text = (path: string) => new TextDecoder().decode(github.files().get(path));
	expect(text(TILE)).toBe('stands in for a tile');
	expect(text('CNAME')).toBe(REMOTE_FILES.CNAME);
	expect(text('docs/guide.md')).toBe(REMOTE_FILES['docs/guide.md']);

	const sent = github.blobPosts;
	const commit = github.head();
	await doorButton(page).click();
	const again = syncDialog(page);
	await expect(again.getByTestId('sync-nothing-to-do')).toContainText(REMOTE);
	await expect(again.getByTestId('sync-send')).toHaveAttribute('aria-disabled', 'true');
	expect(github.blobPosts).toBe(sent);
	expect(github.head()).toBe(commit);

	await page.keyboard.press('Escape');
	await createWorkspace(page, 'Marking 2026');
	for (const testid of ['sync-status', 'sync-stale', 'sync-failure']) {
		await expect(page.getByTestId(testid)).toHaveCount(0);
	}
});

test('a Sync writes a hub page that a static host serves as a Front Page listing every Project', async ({
	page
}) => {
	await openWorkspace(page, {
		...projectFiles('amsterdam-1625', 'Amsterdam 1625'),
		...projectFiles('boston-1775', 'Boston 1775')
	});

	await sync(page);

	const site = await servePublishedSite(await takeWorkspace(page), {
		withViewer: false,
		prefixes: ['/student/atlas-2026']
	});
	try {
		const [served] = site.sites;
		await page.goto(served.url);

		await expect(page.getByTestId('front-page-projects')).toContainText('Amsterdam 1625');
		await expect(page.getByTestId('front-page-projects')).toContainText('Boston 1775');
		expect(served.failures).toEqual([]);
	} finally {
		await site.close();
	}
});
