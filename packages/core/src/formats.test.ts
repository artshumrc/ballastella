import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseAnnotation, validateAnnotation } from '@allmaps/annotation';

import {
	TRANSFORMATION_CHOICES,
	collectControlPoints,
	newAlignment,
	type Alignment
} from './alignment/alignment.js';
import {
	AlignmentUnpreservableError,
	AlignmentUnreadableError,
	parseAlignment,
	serialiseAlignment
} from './alignment/georeference-annotation.js';
import {
	DASHED_DASHARRAY,
	LABEL_MARKER_SYMBOL,
	addAnnotation,
	emptyCollection,
	newAnnotation,
	setStyle,
	setText,
	type Annotation,
	type AnnotationCollection
} from './annotation/annotation.js';
import {
	AnnotationsUnreadableError,
	parseAnnotations,
	serialiseAnnotations
} from './annotation/geojson.js';
import { newMapLayer, parseLayers, serialiseLayers } from './project/layer.js';
import {
	ProjectFormatTooNewError,
	newProjectFile,
	parseProjectFile,
	serialiseProjectFile
} from './project/project-file.js';
import { decode, encode } from './test-support.js';

const tabbed = (document: unknown): string => `${JSON.stringify(document, null, '\t')}\n`;

describe('the Alignment file, a Georeference Annotation', () => {
	const IMAGE_ID = 'floride-1657';
	const SHEET = { width: 1200, height: 851 };

	const fixture = (name: string): Uint8Array =>
		readFileSync(fileURLToPath(new URL(`./alignment/fixtures/${name}.json`, import.meta.url)));
	const readFixture = (name: string, imageId = name): Alignment =>
		parseAlignment(fixture(name), { imageId });
	const writtenJson = (alignment: Alignment) => JSON.parse(decode(serialiseAlignment(alignment)));
	const afterPasses = (alignment: Alignment, imageId: string, passes = 5): Alignment => {
		for (let pass = 0; pass < passes; pass += 1) {
			alignment = parseAlignment(serialiseAlignment(alignment), { imageId });
		}
		return alignment;
	};

	it.each([
		{ name: 'floride-1657', points: 6, vertices: 4, byteIdentical: true },
		{ name: 'awkward-coordinates', points: 5, vertices: 6, byteIdentical: true },
		{ name: 'allmaps-shaped', points: 4, vertices: 4, byteIdentical: false },
		{
			name: 'third-party-with-unknown-fields',
			imageId: IMAGE_ID,
			points: 6,
			vertices: 4,
			byteIdentical: false
		}
	])(
		'$name reads its Control Points and Resource Mask, and survives round-trips as a valid Annotation',
		({ name, imageId = name, points, vertices, byteIdentical }) => {
			const original = readFixture(name, imageId);
			expect(original.controlPoints).toHaveLength(points);
			expect(original.resourceMask).toHaveLength(vertices);
			expect(afterPasses(original, imageId, 1)).toStrictEqual(original);
			expect(afterPasses(original, imageId)).toStrictEqual(original);

			const written = writtenJson(original);
			expect(() => validateAnnotation(written)).not.toThrow();
			expect(parseAnnotation(written)).toHaveLength(1);
			if (byteIdentical) expect(decode(serialiseAlignment(original))).toBe(decode(fixture(name)));
		}
	);

	it('writes a Resource Mask vertex below 1e-6 in plain decimal, and recovers it exactly', () => {
		const alignment = readFixture('awkward-coordinates');
		expect(alignment.resourceMask[0]).toStrictEqual({ x: 1.5e-7, y: 2.5e-7 });
		const written = decode(serialiseAlignment(alignment));
		expect(written).toContain('0.00000015,0.00000025');
		expect(written).not.toMatch(/points="[^"]*e-/);
	});

	it.each(TRANSFORMATION_CHOICES.map((choice) => choice.type))(
		'transformation %s survives as itself, written under no banned name',
		(type) => {
			const alignment: Alignment = {
				...newAlignment(IMAGE_ID, SHEET),
				controlPoints: collectControlPoints(
					Array.from({ length: 10 }, (_, index) => ({
						id: `p${index}`,
						resource: { x: 40 + index * 90, y: 30 + index * 60 },
						geo: { lng: -87.2 + index * 0.7, lat: 30.4 - index * 0.5 }
					}))
				),
				transformationType: type
			};
			const written = decode(serialiseAlignment(alignment));
			expect(() => validateAnnotation(JSON.parse(written))).not.toThrow();
			expect(written).not.toContain('straight');
			expect(written).not.toContain('linear');

			const back = parseAlignment(encode(written), { imageId: IMAGE_ID });
			expect(back.transformationType).toBe(type);
			expect(afterPasses(back, IMAGE_ID)).toStrictEqual(back);
		}
	);

	it('reads a document written by Allmaps itself, full of fields we never write', () => {
		const alignment = readFixture('allmaps-shaped');
		expect(alignment.controlPoints[0]?.resource).toStrictEqual({ x: 1204, y: 892 });
		expect(alignment.controlPoints[0]?.geo).toStrictEqual({ lng: 4.88969, lat: 52.37403 });
		expect(alignment.image).toStrictEqual({ width: 5120, height: 4096 });
		expect(alignment.transformationType).toBe('polynomial1');
		expect(alignment.resourceMask[0]).toStrictEqual({ x: 312, y: 204 });
		expect(alignment.resourceMask.at(-1)).toStrictEqual({ x: 296, y: 3914 });
	});

	it.each([
		['bytes that are not JSON', '{ not json'],
		['a JSON document that is not a Georeference Annotation', '{"hello":"world"}']
	])('refuses %s, naming the Map Image', (_name, bytes) => {
		const read = () => parseAlignment(encode(bytes), { imageId: IMAGE_ID });
		expect(read).toThrow(AlignmentUnreadableError);
		expect(read).toThrow(IMAGE_ID);
	});

	describe('members of a third party’s document that this build does not model', () => {
		const NAME = 'third-party-with-unknown-fields';

		it('come back out exactly, beside the members this build recomputes, still valid', () => {
			const source = JSON.parse(decode(fixture(NAME)));
			const out = writtenJson(readFixture(NAME, IMAGE_ID));

			expect(out.target.source.partOf).toEqual(source.target.source.partOf);
			expect(out.body._allmaps).toEqual(source.body._allmaps);
			expect(out.created).toBe(source.created);
			expect(out.creator).toEqual(source.creator);
			expect(out['http://example.org/vocab#sheetNumber']).toBe(7);
			expect(() => validateAnnotation(out)).not.toThrow();
		});

		it('survive five passes, so an autosave loop cannot erode them', () => {
			const alignment = afterPasses(readFixture(NAME, IMAGE_ID), IMAGE_ID);
			expect(alignment.unmodelled?.['http://example.org/vocab#sheetNumber']).toBe(7);
			expect(alignment.unmodelled?.creator).toEqual({
				id: 'https://scholar.example/people/vermeer',
				type: 'Person',
				name: 'A colleague'
			});
		});

		it('that cannot be carried still read, but refuse the write, naming the member', () => {
			const alignment = readFixture('third-party-with-unwritable-field', IMAGE_ID);
			expect(alignment.controlPoints).toHaveLength(6);
			expect(() => serialiseAlignment(alignment)).toThrow(AlignmentUnpreservableError);
			expect(() => serialiseAlignment(alignment)).toThrow(/confidence/);
		});
	});
});

describe('an annotation Layer file, GeoJSON', () => {
	const point = { type: 'Point', coordinates: [4.9, 52.37] };
	const pin = (id: string) =>
		newAnnotation({ id, geometry: { type: 'Point', coordinates: [4.9, 52.37] } });
	const collectionOf = (...annotations: Annotation[]): AnnotationCollection =>
		annotations.reduce(addAnnotation, emptyCollection());
	const feature = (id: string, properties: object, geometry: unknown) => ({
		type: 'Feature',
		id,
		properties,
		geometry
	});
	const fileOf = (collection: AnnotationCollection) => decode(serialiseAnnotations(collection));
	const rewritten = (original: string) => fileOf(parseAnnotations(encode(original)));

	it.each([
		[
			'a file this app wrote',
			fileOf(
				setStyle(
					setText(collectionOf(pin('a1'), pin('a2')), 'a1', {
						title: 'Warehouses',
						description: 'The *west* quay, per [the survey](https://example.org/s).'
					}),
					'a2',
					{ stroke: '#aa3311', 'stroke-dasharray': DASHED_DASHARRAY }
				)
			)
		],
		[
			'a Layer containing a Label',
			fileOf(
				collectionOf(
					newAnnotation({
						id: 'a1',
						geometry: { type: 'Point', coordinates: [4.9, 52.37] },
						title: 'Zuiderzee',
						style: { 'marker-symbol': LABEL_MARKER_SYMBOL, fill: '#1976d2', 'marker-size': 'large' }
					})
				)
			)
		],
		[
			'unknown collection and Annotation fields',
			tabbed({
				type: 'FeatureCollection',
				features: [
					{
						...feature('a1', { title: 'x', 'stroke-linecap': 'round' }, point),
						bbox: [1, 2, 1, 2]
					}
				],
				name: 'trade routes'
			})
		],
		[
			'a tuple from another tool',
			tabbed({
				type: 'FeatureCollection',
				features: [feature('a1', { 'stroke-dasharray': [4, 2, 1, 2] }, null)]
			})
		],
		[
			'a geometry kind this build cannot draw',
			tabbed({
				type: 'FeatureCollection',
				features: [feature('a1', {}, { type: 'MultiPolygon', coordinates: [] })]
			})
		]
	])('%s is written back to the identical bytes', (_name, original) => {
		expect(rewritten(original)).toBe(original);
	});

	it('surfaces bytes that are not JSON, never replacing them with an empty collection', () => {
		expect(() => parseAnnotations(encode('{not json'), { path: 'annotations/x.geojson' })).toThrow(
			AnnotationsUnreadableError
		);
	});
});

describe('project.json', () => {
	const NAME = 'Amsterdam 1625';

	it.each([
		['a new Project', serialiseProjectFile(newProjectFile(NAME, new Date(0)))],
		[
			'one with every field this build writes',
			serialiseProjectFile({
				...newProjectFile(NAME, new Date(0), 'The siege, sheet by sheet.'),
				borders: 'none',
				borderStyle: { color: '#c1272d', lineStyle: 'dotted', width: 2.5 },
				onFrontPage: true
			})
		],
		[
			'one carrying a field a newer build added',
			encode(
				tabbed({
					formatVersion: 1,
					name: NAME,
					updatedAt: '2026-01-01T00:00:00.000Z',
					layers: [],
					baseMap: null,
					somethingNewer: { deep: ['value'] }
				})
			)
		]
	])('%s is written back to the identical bytes', (_name, bytes) => {
		expect(serialiseProjectFile(parseProjectFile(bytes))).toEqual(bytes);
	});

	it('refuses a formatVersion above what this build understands', () => {
		expect(() => parseProjectFile(encode('{"formatVersion":7,"name":"From the future"}'))).toThrow(
			ProjectFormatTooNewError
		);
	});

	it('keeps a field a newer build added to a Layer it does know', () => {
		const raw = {
			...newMapLayer({ id: 'l-map', name: 'La Floride', imageId: 'floride-1657' }),
			blendMode: 'multiply'
		};
		expect(serialiseLayers(parseLayers([raw]))[0]).toEqual(raw);
	});
});
