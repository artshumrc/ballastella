import { crc32, deflateSync } from 'node:zlib';

import { baseMap, clickAt, openNewProject } from './annotations.js';
import { expect, type Page } from './test.js';

const chunk = (type: string, data: Buffer) => {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type), data]);
	const checksum = Buffer.alloc(4);
	checksum.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, checksum]);
};

function gradientPng(width: number, height: number) {
	const pixels = Buffer.alloc((width + 1) * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			pixels[y * (width + 1) + 1 + x] = (x * 255) / width / 2 + (y * 255) / height / 2;
		}
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(pixels)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

export async function ingestMapImage(page: Page) {
	await page.goto('/');
	await openNewProject(page);
	await page.getByTestId('add-map-image').click();
	const dialog = page.locator('dialog').filter({ has: page.getByTestId('add-from-file') });
	await expect(dialog.getByTestId('remote-url')).toBeVisible();
	await dialog.getByLabel('Add a Map Image from a file').setInputFiles({
		name: 'la-floride.png',
		mimeType: 'image/png',
		buffer: gradientPng(700, 500)
	});
	const row = page.getByTestId('layer-row');
	await expect(row).toHaveCount(1, { timeout: 30_000 });
	await expect(page.getByTestId('preparing-layer')).toHaveCount(0, { timeout: 30_000 });
	return {
		imageId: (await row.getAttribute('data-image-id'))!,
		layerId: (await row.getAttribute('data-layer-id'))!
	};
}

const mapImage = (page: Page) => page.getByTestId('image-pane');
export const rows = (page: Page) => page.getByTestId('control-point-row');
const warpedStatus = (page: Page) => page.getByTestId('warped-status');

const controlPoints = (pane: ReturnType<typeof mapImage>) =>
	pane.locator('[data-testid="pane-overlay-point-control-point"]');
export const imagePoints = (page: Page) => controlPoints(mapImage(page));
export const basePoints = (page: Page) => controlPoints(baseMap(page));

export async function waitForSurface(page: Page) {
	await expect(page.getByRole('heading', { name: /^Align(?::|$)/ })).toBeVisible();
	await expect(page.getByTestId('map-image-tiles')).toHaveAttribute('data-tiles-loaded', 'true', {
		timeout: 15_000
	});
}

export async function makePair(page: Page, at: readonly [number, number]) {
	const before = await rows(page).count();
	const status = page.getByTestId('pairing-status');
	await clickAt(mapImage(page), at[0], at[1]);
	await expect(status).toHaveAttribute('data-pending', 'resource');
	await clickAt(baseMap(page), at[0], at[1]);
	await expect(status).toHaveAttribute('data-pending', '');
	await expect(rows(page)).toHaveCount(before + 1);
}

export async function expectWarpedDrawn(page: Page) {
	await expect(warpedStatus(page)).toHaveAttribute('data-warped-status', 'drawn');
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						(window.ballastellaBaseMap?.queryRenderedFeatures() ?? []).filter(
							(feature) => feature.source === 'protomaps'
						).length
				),
			{
				timeout: 30_000,
				message: 'the Base Map archive was answered but drew no geometry of its own'
			}
		)
		.toBeGreaterThan(0);
}

export const warpedTiles = (page: Page) =>
	page.evaluate(async () => {
		const { map, layer } = window.ballastellaWarped!;
		map.fitBounds(layer.getBounds(), { animate: false });
		for (let waited = 0; waited < 30_000; waited += 200) {
			const cached = layer.renderer?.tileCache?.getCachedTiles?.().length ?? 0;
			if (cached > 0) return cached;
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		return 0;
	});
