import { packTar, unpackTar, type TarEntry } from 'modern-tar';
import { describe, expect, it } from 'vitest';

import { newAnnotationLayer, newMapLayer } from '../project/layer.js';
import {
	PROJECT_FILE_NAME,
	ProjectFormatTooNewError,
	newProjectFile,
	parseProjectFile,
	serialiseProjectFile
} from '../project/project-file.js';
import { Workspace } from '../project/workspace.js';
import { MemoryProjectStore } from '../store/memory-project-store.js';
import type { Bytes, StorePath } from '../store/project-store.js';
import { collect, decode, encode, rejection, streamOf } from '../test-support.js';
import { BackupRejectedError, TAR_ENTRY_MTIME } from './archive.js';
import { exportProjectBundle } from './export-project-bundle.js';
import { exportWorkspaceTar } from './export-workspace-tar.js';
import { allocateProjectImport } from './project-import-allocation.js';
import { remapProjectImport } from './project-import-remapping.js';
import {
	createProjectImportSource,
	type ClosurePath,
	type ProjectImportSource
} from './project-import-source.js';
import {
	ImportRefusedError,
	commitProjectImport,
	readImportTransaction,
	recoverProjectImport
} from './project-import-transaction.js';
import { restoreWorkspaceTar } from './restore-workspace-tar.js';

const EMPTY = '{"type":"FeatureCollection","features":[]}';
const INFO = '{"width":4096,"height":3072}';
const TILE_PATH = 'images/amsterdam-1625/0,0,256,256/256,256/0/default.jpg';

const projectFile = (name: string, layers: Parameters<typeof serialiseProjectFile>[0]['layers']) =>
	decode(serialiseProjectFile({ ...newProjectFile(name, new Date('2026-01-01')), layers }));

const MANIFEST = projectFile('Amsterdam 1625', [
	newMapLayer({ id: 'l1', name: 'The 1625 plan', imageId: 'amsterdam-1625' }),
	newAnnotationLayer({ id: 'l2', name: 'Warehouses' })
]);

const WORKSPACE: Record<string, string> = {
	'amsterdam-1625/project.json': MANIFEST,
	'amsterdam-1625/annotations/l2.geojson': EMPTY,
	'the-canal-ring/project.json': projectFile('The Canal Ring', [
		newMapLayer({ id: 'l9', name: 'Blaeu', imageId: 'blaeu-1649' })
	]),
	'alignments/amsterdam-1625.json': '{"type":"Annotation","id":"amsterdam-1625"}',
	'images/amsterdam-1625/info.json': INFO,
	[TILE_PATH]: 'not really a jpeg, but bytes',
	'images/blaeu-1649/info.json': '{"width":2048,"height":2048}',
	'images/blaeu-1649/0,0,256,256/256,256/0/default.jpg': 'somebody else’s tile'
};

const planted = <T extends MemoryProjectStore>(
	files: Record<string, string>,
	store: T = new MemoryProjectStore() as T
): T => {
	for (const [path, text] of Object.entries(files)) store.plant(path, encode(text));
	return store;
};

const contents = (store: MemoryProjectStore): Record<string, string> =>
	Object.fromEntries([...store.snapshot()].map(([path, bytes]) => [path, decode(bytes)]));

const namesIn = async (archive: Uint8Array) =>
	(await unpackTar(archive, { strict: true })).map((entry) => entry.header.name);

const tarOf = async (entries: readonly (readonly [name: string, body?: string])[]) =>
	(await packTar(
		entries.map(([name, body]): TarEntry => {
			const mtime = TAR_ENTRY_MTIME;
			if (body === undefined) return { header: { name, size: 0, type: 'directory', mtime } };
			const bytes = encode(body);
			return { header: { name, size: bytes.length, type: 'file', mtime }, body: bytes };
		})
	)) as Bytes;

const backupOf = async (files = WORKSPACE, name = 'Marking 2026') =>
	collect((await exportWorkspaceTar(planted(files), name)).body);

function destination(name = 'Restored') {
	const store = new MemoryProjectStore();
	let discarded = false;
	return {
		store,
		discarded: () => discarded,
		open: async () => ({
			name,
			store,
			discard: async () => {
				discarded = true;
				for (const path of await store.list('')) await store.delete(path);
			}
		})
	};
}

describe('a Workspace backs up to one tar and restores from it', () => {
	it('carries every Project and shared Map Image under one Workspace folder, without the published viewer files, in a stable order', async () => {
		const viewer = { 'index.html': '<!doctype html>', '_app/immutable/chunks/abc.js': 'export{}' };
		const backwards = Object.fromEntries(Object.entries({ ...WORKSPACE, ...viewer }).reverse());

		const archive = await backupOf({ ...WORKSPACE, ...viewer });

		expect(await namesIn(archive)).toEqual([
			'Marking 2026/',
			...Object.keys(WORKSPACE)
				.sort()
				.map((path) => `Marking 2026/${path}`)
		]);
		expect(await backupOf(backwards)).toEqual(archive);
	});

	it('restores every file byte for byte, manifests last, into a new Workspace, touching none other', async () => {
		const mine = planted({ 'my-project/project.json': projectFile('My own work', []) });
		const before = contents(mine);
		const there = destination('Marking 2026 (2)');

		const order: string[] = [];

		const restored = await restoreWorkspaceTar(streamOf(await backupOf()), there.open, {
			onProgress: ({ path }) => void (path !== null && order.push(path))
		});

		expect(order.slice(-2)).toEqual(['amsterdam-1625/project.json', 'the-canal-ring/project.json']);
		expect(contents(there.store)).toEqual(WORKSPACE);
		expect(contents(mine)).toEqual(before);
		expect([restored.backupName, restored.workspaceName]).toEqual([
			'Marking 2026',
			'Marking 2026 (2)'
		]);
		const projects = await new Workspace(there.store).listProjects();
		expect(projects.map(({ directory, problem }) => [directory, problem]).sort()).toEqual([
			['amsterdam-1625', null],
			['the-canal-ring', null]
		]);
	});

	it.each([
		['the archive is truncated part way through', true],
		['a write fails part way through', false]
	])('lists nothing on the hub when %s', async (_when, truncate) => {
		const archive = await backupOf();
		const there = destination();
		if (!truncate) there.store.failNextWrite('rename');
		const source = truncate ? archive.subarray(0, Math.floor(archive.length / 2)) : archive;

		await expect(restoreWorkspaceTar(streamOf(source), there.open)).rejects.toThrow();

		expect(await new Workspace(there.store).listProjects()).toEqual([]);
		expect([there.discarded(), await there.store.list('')]).toEqual([true, []]);
	});

	it('refuses a backup from a newer version of the app, restoring nothing', async () => {
		const newer = { 'a-project/project.json': '{"formatVersion":99,"name":"From the future"}' };
		const there = destination();

		await rejection(
			ProjectFormatTooNewError,
			restoreWorkspaceTar(streamOf(await backupOf(newer)), there.open)
		);

		expect([there.discarded(), await there.store.list('')]).toEqual([true, []]);
	});

	it.each([
		['an empty file', async () => new Uint8Array(0), 'could not be read as a Ballastella backup'],
		[
			'text that is not an archive',
			async () => encode('a JPEG, or a shopping list'),
			'could not be read as a Ballastella backup'
		],
		[
			'an archive with no Workspace folder',
			() => tarOf([['project.json', '{}']]),
			'begins with the folder it is a backup of'
		],
		[
			'an entry that climbs out of the Workspace',
			() => tarOf([['W/'], ['W/../../elsewhere.txt', 'x']]),
			'would not stay inside the Workspace'
		]
	])('refuses %s, restoring nothing', async (_what, archive, message) => {
		const there = destination();

		const refusal = await rejection(
			BackupRejectedError,
			restoreWorkspaceTar(streamOf(await archive()), there.open)
		);

		expect(refusal.message).toContain(message);
		expect(await there.store.list('')).toEqual([]);
	});
});

describe('a Project exports to one self-contained bundle', () => {
	it('carries the Project and only the shared material its Layers reference', async () => {
		const bundle = await exportProjectBundle(planted(WORKSPACE), 'amsterdam-1625');

		expect(bundle.fileName).toBe('amsterdam-1625.project.tar');
		expect(await namesIn(await collect(bundle.body))).toEqual([
			'alignments/amsterdam-1625.json',
			'annotations/l2.geojson',
			TILE_PATH,
			'images/amsterdam-1625/info.json',
			'project.json'
		]);
	});
});

describe('a Project Import', () => {
	const CLOSURE: Record<ClosurePath, string> = {
		[PROJECT_FILE_NAME]: MANIFEST,
		'annotations/l2.geojson': EMPTY,
		'images/amsterdam-1625/info.json': INFO,
		[TILE_PATH]: 'not really a jpeg, but bytes'
	};
	const WRITES = Object.keys(CLOSURE).length + 2;
	const BEFORE: Record<string, string> = {
		'the-canal-ring/project.json': WORKSPACE['the-canal-ring/project.json'] as string,
		'images/blaeu-1649/info.json': '{"width":2048,"height":2048}'
	};
	const OPTIONS = { transaction: () => 'tx-1', now: () => new Date('2026-08-22T10:00:00.000Z') };

	const incoming = async (
		prefix = 'fresh',
		between?: () => Promise<void>
	): Promise<ProjectImportSource> => {
		let next = 0;
		const source = createProjectImportSource({
			origin: { kind: 'review', projectName: 'Amsterdam 1625', directory: 'amsterdam-1625' },
			project: parseProjectFile(encode(MANIFEST)),
			projectFileBytes: encode(MANIFEST),
			offered: Object.entries(CLOSURE).map(([path, text]) => ({
				path,
				bytes: encode(text).byteLength
			})),
			files: async function* (wanted) {
				const first = [PROJECT_FILE_NAME, ...wanted.filter((path) => path !== PROJECT_FILE_NAME)];
				for (const path of first) {
					yield { path, bytes: encode(CLOSURE[path] as string) };
					await between?.();
				}
			}
		});
		return (await remapProjectImport(source, { imageId: () => `${prefix}-${(next += 1)}` }))
			.closure;
	};

	const plannedFor = async (store: MemoryProjectStore, closure: ProjectImportSource) =>
		allocateProjectImport(closure, {
			names: (await new Workspace(store).listProjects()).map((project) => project.name),
			local: [...store.snapshot().keys()]
		});

	const importInto = async (store: MemoryProjectStore, prefix?: string) => {
		const closure = await incoming(prefix);
		const allocated = await plannedFor(store, closure);
		await commitProjectImport(store, closure, allocated.destinations, OPTIONS);
		return allocated;
	};

	const completed = async () => {
		const store = planted(BEFORE);
		await importInto(store);
		return contents(store);
	};

	it('adds exactly the closure, holding a marker until the manifest, written last, lands', async () => {
		const store = planted(BEFORE);
		const seen: unknown[] = [];
		const closure = await incoming('fresh', async () => {
			seen.push([
				(await readImportTransaction(store))?.state,
				store.snapshot().has('amsterdam-1625/project.json')
			]);
		});

		await commitProjectImport(
			store,
			closure,
			(await plannedFor(store, closure)).destinations,
			OPTIONS
		);

		const imported = contents(store);
		expect(seen).toEqual(Object.keys(CLOSURE).map(() => ['writing', false]));
		expect(Object.keys(imported).sort()).toEqual(
			[
				...Object.keys(BEFORE),
				'amsterdam-1625/project.json',
				'amsterdam-1625/annotations/l2.geojson',
				'images/fresh-1/info.json',
				'images/fresh-1/0,0,256,256/256,256/0/default.jpg'
			].sort()
		);
		expect(imported['images/fresh-1/0,0,256,256/256,256/0/default.jpg']).toBe(CLOSURE[TILE_PATH]);
		expect(await readImportTransaction(store)).toBeNull();
	});

	it('imports a source twice as two Projects with their own Map Images, and keeps the first intact', async () => {
		const store = planted(BEFORE);
		const first = await importInto(store, 'first');
		const afterFirst = contents(store);

		const second = await importInto(store, 'second');

		expect([first.directory, second.directory]).toEqual([
			'amsterdam-1625',
			'amsterdam-1625-imported'
		]);
		expect(second.name).toBe('Amsterdam 1625 (imported)');
		expect(contents(store)).toMatchObject(afterFirst);
		expect(Object.keys(contents(store))).toContain('images/second-1/info.json');
	});

	it.each([
		['a Project file', 'amsterdam-1625/project.json'],
		['an Annotation', 'amsterdam-1625/annotations/l2.geojson'],
		['a Map Image', 'images/fresh-1/0,0,256,256/256,256/0/default.jpg']
	])(
		'refuses an Import that would overwrite %s, leaving every byte as it was',
		async (_kind, path) => {
			const closure = await incoming();
			const { destinations } = await plannedFor(planted(BEFORE), closure);
			const store = planted({ ...BEFORE, [path]: 'the author’s own work' });
			const before = contents(store);

			const refusal = await rejection(
				ImportRefusedError,
				commitProjectImport(store, closure, destinations, OPTIONS)
			);

			expect(refusal.message).toContain('already holds');
			expect(contents(store)).toEqual(before);
		}
	);

	it.each(
		Array.from({ length: WRITES }, (_, i) =>
			(['bytes', 'rename'] as const).map((step) => [i + 1, step] as const)
		).flat()
	)('leaves the Workspace exactly as it was when write %i fails at %s', async (nth, step) => {
		const store = planted(BEFORE);
		store.failWriteAt(nth, step);

		await expect(importInto(store)).rejects.toThrow();

		expect(contents(store)).toEqual(BEFORE);
		expect(await readImportTransaction(store)).toBeNull();
	});

	class CrashingStore extends MemoryProjectStore {
		#landed = { bytes: 0, rename: 0 };
		crashAfter: { readonly after: number; readonly step: 'bytes' | 'rename' } | undefined;

		protected override async writeBytes(path: StorePath, bytes: Bytes): Promise<void> {
			await super.writeBytes(path, bytes);
			this.#count('bytes');
		}

		protected override async renameTempFile(from: StorePath, to: StorePath): Promise<void> {
			await super.renameTempFile(from, to);
			this.#count('rename');
		}

		#count(step: 'bytes' | 'rename'): void {
			this.#landed[step] += 1;
			if (this.crashAfter?.step === step && this.#landed[step] === this.crashAfter.after) {
				this.becomeUnreachable(new Error('the tab was closed'));
			}
		}
	}

	it.each(
		Array.from({ length: WRITES }, (_, i) => i + 1).flatMap((landed) => [
			[landed, 'rename'] as const,
			...(landed === WRITES ? [] : ([[landed + 1, 'bytes']] as const))
		])
	)(
		'settles to the complete Import or the Workspace as it was when the tab dies at write %i (%s)',
		async (after, step) => {
			const crashing = planted(BEFORE, new CrashingStore());
			crashing.crashAfter = { after, step };
			await expect(importInto(crashing)).rejects.toThrow();
			const restarted = planted(contents(crashing));

			await recoverProjectImport(restarted);

			expect([BEFORE, await completed()]).toContainEqual(contents(restarted));
			expect(await readImportTransaction(restarted)).toBeNull();
		}
	);
});
