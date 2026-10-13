import { sdfImage } from './pin-icon.js';

export const LABEL_CHIP_IMAGE_ID = 'ballastella-label-chip';
export const LABEL_CHIP_PIXEL_RATIO = 2;
const CORNER_RADIUS = 16;
const SPREAD = 8 * LABEL_CHIP_PIXEL_RATIO;
const EDGE_ALPHA = 192 / 256;
const MARGIN = Math.ceil(EDGE_ALPHA * SPREAD);
const FLAT = 16;
const SIZE = 2 * (MARGIN + CORNER_RADIUS) + FLAT;

export const LABEL_CHIP_CONTENT: readonly [number, number, number, number] = [
	MARGIN + CORNER_RADIUS,
	MARGIN + CORNER_RADIUS,
	MARGIN + CORNER_RADIUS + FLAT,
	MARGIN + CORNER_RADIUS + FLAT
];

export const LABEL_CHIP_STRETCH: readonly (readonly [number, number])[] = [
	[MARGIN + CORNER_RADIUS, MARGIN + CORNER_RADIUS + FLAT]
];

export const LABEL_CHIP_PADDING: readonly [number, number, number, number] = [4, 8, 4, 8];

export const LABEL_TEXT_SIZE: Record<'small' | 'medium' | 'large', number> = {
	small: 12,
	medium: 16,
	large: 22
};

export const labelChipImage = (): { width: number; height: number; data: Uint8ClampedArray } => {
	const alpha = new Uint8ClampedArray(SIZE * SIZE);
	const half = SIZE / 2;
	const halfExtent = half - MARGIN;
	for (let y = 0; y < SIZE; y += 1) {
		for (let x = 0; x < SIZE; x += 1) {
			const dx = Math.max(Math.abs(x + 0.5 - half) - halfExtent + CORNER_RADIUS, 0);
			const dy = Math.max(Math.abs(y + 0.5 - half) - halfExtent + CORNER_RADIUS, 0);
			const signed = CORNER_RADIUS - Math.hypot(dx, dy);
			alpha[y * SIZE + x] = Math.round((EDGE_ALPHA + signed / SPREAD) * 255);
		}
	}
	return sdfImage(alpha, SIZE);
};
