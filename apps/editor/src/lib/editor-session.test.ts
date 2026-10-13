import {
	alignmentPath,
	annotationPath,
	imageInfoPath,
	newProjectFile,
	projectFilePath,
	serialiseAlignment,
	serialiseProjectFile,
	type Alignment,
	type Bytes,
	type StorePath
} from '@ballastella/core';
import { MemoryProjectStore } from '@ballastella/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { EditorSession } from './editor-session.svelte.js';

const DIRECTORY = 'amsterdam-1625';
const MAP = 'floride-1657';
const IMAGE = { width: 1000, height: 800 };
const encode = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;
const decoded = (bytes: Bytes | undefined): string => new TextDecoder().decode(bytes);
const present = <T>(value: T | null | undefined): T => {
	if (value === null || value === undefined) throw new Error('expected a value');
	return value;
};

const withPoints = (alignment: Alignment, count: number): Alignment => ({
	...alignment,
	controlPoints: Array.from({ length: count }, (_, index) => ({
		id: `p${index}`,
		ordinal: index + 1,
		resource: { x: 10 * index, y: 20 * index },
		geo: { lng: 4.9 + index / 100, lat: 52.3 + index / 100 }
	}))
});

let store: MemoryProjectStore;
let session: EditorSession;

beforeEach(async () => {
	store = new MemoryProjectStore();
	await store.write(
		projectFilePath(DIRECTORY),
		serialiseProjectFile(newProjectFile('Amsterdam 1625', new Date('2026-08-08T00:00:00Z')))
	);
	await store.write(imageInfoPath(MAP), encode(JSON.stringify(IMAGE)));
	session = new EditorSession(store, '', null, null);
	await session.open(DIRECTORY);
});

async function stepped(way: 'undo' | 'redo', subject = DIRECTORY): Promise<void> {
	expect(await session.historyFor(subject)[way]()).toBe(true);
	await session.flush();
}

describe('the record of what is on disk for an Alignment', () => {
	const THEIRS = '{"type":"Annotation","from":"a colleague"}\n';
	const path = `alignments/${MAP}.json` as StorePath;
	let alignment: Alignment;

	beforeEach(async () => {
		alignment = await session.readAlignment(MAP, IMAGE);
	});

	const save = (count: number) => session.writeAlignment(withPoints(alignment, count));

	it('does not raise a concurrent-edit alarm on a session’s own successive saves', async () => {
		for (const count of [1, 2, 3]) {
			await save(count);
			expect(session.saveError).toBe('');
			expect(session.alignmentChangedElsewhere).toBeNull();
		}
	});

	it('raises it when the file really changed underneath, offers the displaced version back, and stops warning once it is restored', async () => {
		await save(1);
		await store.write(path, encode(THEIRS));
		await save(2);
		expect(session.alignmentChangedElsewhere?.imageId).toBe(MAP);
		expect(decoded(session.alignmentChangedElsewhere?.displaced)).toContain('a colleague');

		await session.restoreAlignmentChangedElsewhere();

		expect(decoded(await store.read(path))).toBe(THEIRS);
		expect(session.alignmentChangedElsewhere).toBeNull();
		await save(3);
		expect(session.alignmentChangedElsewhere).toBeNull();
	});
});

describe('the Edit History (ADR-0039)', () => {
	it('puts a deleted Layer’s stack entry and file back byte-identically', async () => {
		const layer = present(await session.addAnnotationLayer('Trade routes'));
		await session.flush();
		const file = `${DIRECTORY}/${annotationPath(layer.id)}` as StorePath;
		const fileBefore = await store.read(file);
		const stackBefore = session.openProject?.layers;

		await session.deleteLayer(layer.id);
		await session.flush();
		expect(await store.list(file)).toEqual([]);

		await stepped('undo');

		expect(await store.read(file)).toEqual(fileBefore);
		expect(session.openProject?.layers).toEqual(stackBefore);
	});

	it('undoes adding a Map Image, leaving its Alignment and its record exactly where they are', async () => {
		const layer = present(await session.addWorkspaceMap(MAP));
		await session.flush();
		const alignment = await store.read(alignmentPath(MAP));
		const info = await store.read(imageInfoPath(MAP));

		await stepped('undo');

		expect(session.openProject?.layers).toEqual([]);
		expect(await store.read(alignmentPath(MAP))).toEqual(alignment);
		expect(await store.read(imageInfoPath(MAP))).toEqual(info);

		await stepped('redo');
		expect(session.openProject?.layers.map((one) => one.id)).toEqual([layer.id]);
	});

	it('undoes and redoes an Alignment edit byte for byte', async () => {
		await session.addWorkspaceMap(MAP);
		await session.flush();
		const onDisk = () => store.read(alignmentPath(MAP));
		const before = await onDisk();
		const edit = withPoints(await session.readAlignment(MAP, IMAGE), 1);

		await session
			.historyFor(MAP)
			.step('Undo placing Control Point 1', [alignmentPath(MAP)], () =>
				session.writeAlignment(edit)
			);
		await session.flush();
		const after = await onDisk();
		expect(after).not.toEqual(before);

		await stepped('undo', MAP);
		expect(await onDisk()).toEqual(before);
		await stepped('redo', MAP);
		expect(await onDisk()).toEqual(after);
	});
});

describe('adding a Map Image that already has a worked Alignment', () => {
	it('keeps the Alignment', async () => {
		const worked = serialiseAlignment(withPoints(await session.readAlignment(MAP, IMAGE), 3));
		await store.write(`alignments/${MAP}.json` as StorePath, worked);

		await session.addWorkspaceMap(MAP);

		expect(await store.read(alignmentPath(MAP))).toEqual(worked);
	});
});
