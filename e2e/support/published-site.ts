import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const MEDIA_TYPES: Record<string, string> = {
	'.css': 'text/css; charset=utf-8',
	'.geojson': 'application/geo+json',
	'.html': 'text/html; charset=utf-8',
	'.jpg': 'image/jpeg',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.pbf': 'application/x-protobuf',
	'.png': 'image/png',
	'.svg': 'image/svg+xml'
};

export type SiteFiles = Record<string, string | Uint8Array>;

async function serveDirectory(directory: string, prefix: string) {
	const requests: string[] = [];
	const failures: { path: string; status: number }[] = [];

	const server = createServer(async (request, response) => {
		const asked = request.url ?? '/';
		requests.push(asked);
		const { pathname } = new URL(asked, 'http://localhost');
		let relative = decodeURIComponent(pathname.slice(prefix.length + 1));
		if (relative === '' || relative.endsWith('/')) relative += 'index.html';
		const file = path.resolve(directory, relative);
		try {
			if (!pathname.startsWith(`${prefix}/`) || !file.startsWith(`${directory}${path.sep}`)) {
				throw new Error('outside the served folder');
			}
			const body = await readFile(file);
			response.writeHead(200, {
				'content-type': MEDIA_TYPES[path.extname(file)] ?? 'application/octet-stream'
			});
			response.end(body);
		} catch {
			failures.push({ path: asked, status: 404 });
			response.writeHead(404).end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${prefix}/`,
		prefix,
		requests,
		failures,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.closeAllConnections();
				server.close((error) => (error ? reject(error) : resolve()));
			})
	};
}

export async function servePublishedSite(
	files: SiteFiles,
	{ withViewer = true, prefixes = ['', '/student/atlas-2026'] } = {}
) {
	const directory = await mkdtemp(path.join(tmpdir(), 'ballastella-site-'));
	if (withViewer) {
		await cp(path.join(repoRoot, 'apps/viewer/build'), directory, { recursive: true });
		await cp(path.join(repoRoot, 'apps/editor/static/base-map'), path.join(directory, 'base-map'), {
			recursive: true
		});
	}
	for (const [relative, contents] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(directory, relative)), { recursive: true });
		await writeFile(path.join(directory, relative), contents);
	}
	const sites = await Promise.all(prefixes.map((prefix) => serveDirectory(directory, prefix)));
	return {
		sites,
		close: async () => {
			await Promise.all(sites.map((site) => site.close()));
			await rm(directory, { recursive: true, force: true });
		}
	};
}

export const siteRecord = (projects: { directory: string; name: string; onFrontPage: boolean }[]) =>
	JSON.stringify({
		formatVersion: 1,
		viewerVersion: 'test-viewer',
		publishedAt: '2026-08-06T00:00:00.000Z',
		projects,
		baseMapBundled: false,
		baseMapAssetsBundled: true,
		baseMapCaches: []
	});

export const MAP_LAYER_ID = 'l-map';
const NOTES_LAYER_ID = 'l-notes';
const IMAGE_ID = 'aaa';
const WIDTH = 700;
const HEIGHT = 500;

const TILE_JPEG = Buffer.from(
	'/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAIAAgBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APf6KKKK/9k=',
	'base64'
);

const PYRAMID_TILES = [
	'0,0,256,256/256,256',
	'256,0,256,256/256,256',
	'512,0,188,256/188,256',
	'0,256,256,244/256,244',
	'256,256,256,244/256,244',
	'512,256,188,244/188,244',
	'0,0,512,500/256,250',
	'512,0,188,500/94,250',
	`0,0,${WIDTH},${HEIGHT}/175,125`
];

const controlPoint = (resourceCoords: number[], coordinates: number[]) => ({
	type: 'Feature',
	properties: { resourceCoords },
	geometry: { type: 'Point', coordinates }
});

export function projectFiles(directory: string, name: string): SiteFiles {
	const files: SiteFiles = {
		[`${directory}/project.json`]: JSON.stringify({
			formatVersion: 1,
			name,
			updatedAt: '2026-01-02T03:04:05.000Z',
			layers: [
				{
					kind: 'annotation',
					id: NOTES_LAYER_ID,
					name: 'Warehouses',
					visible: true,
					order: 0,
					geojsonRef: `annotations/${NOTES_LAYER_ID}.geojson`,
					defaultStyle: {}
				},
				{
					kind: 'map',
					id: MAP_LAYER_ID,
					name: 'Blaeu’s plan of 1625',
					visible: true,
					order: 1,
					opacity: 0.8,
					imageId: IMAGE_ID
				}
			],
			baseMap: null
		}),
		[`${directory}/annotations/${NOTES_LAYER_ID}.geojson`]: JSON.stringify({
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					id: '11111111-1111-4111-8111-111111111111',
					geometry: { type: 'Point', coordinates: [4.9, 52.3676] },
					properties: { title: 'A warehouse', 'marker-size': 'large', 'marker-color': '#cc0000' }
				}
			]
		}),
		[`alignments/${IMAGE_ID}.json`]: JSON.stringify({
			type: 'Annotation',
			'@context': [
				'http://iiif.io/api/extension/georef/1/context.json',
				'http://iiif.io/api/presentation/3/context.json'
			],
			motivation: 'georeferencing',
			target: {
				type: 'SpecificResource',
				source: {
					id: `https://unset.invalid/${IMAGE_ID}`,
					type: 'ImageService3',
					height: HEIGHT,
					width: WIDTH
				},
				selector: {
					type: 'SvgSelector',
					value: `<svg width="${WIDTH}" height="${HEIGHT}"><polygon points="0,0 ${WIDTH},0 ${WIDTH},${HEIGHT} 0,${HEIGHT}" /></svg>`
				}
			},
			body: {
				type: 'FeatureCollection',
				transformation: { type: 'polynomial', options: { order: 1 } },
				features: [
					controlPoint([70, 50], [4.88, 52.375]),
					controlPoint([630, 50], [4.92, 52.375]),
					controlPoint([630, 450], [4.92, 52.36]),
					controlPoint([70, 450], [4.88, 52.36])
				]
			}
		}),
		[`images/${IMAGE_ID}/info.json`]: JSON.stringify({
			'@context': 'http://iiif.io/api/image/3/context.json',
			id: `https://unset.invalid/${IMAGE_ID}`,
			type: 'ImageService3',
			protocol: 'http://iiif.io/api/image',
			profile: 'level0',
			width: WIDTH,
			height: HEIGHT,
			tiles: [{ width: 256, height: 256, scaleFactors: [1, 2, 4] }]
		})
	};
	for (const cell of PYRAMID_TILES) files[`images/${IMAGE_ID}/${cell}/0/default.jpg`] = TILE_JPEG;
	return files;
}
