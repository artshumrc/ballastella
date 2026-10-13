import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryProjectStore } from '../store/memory-project-store.js';
import { exportWorkspaceTar } from '../transfer/export-workspace-tar.js';
import { restoreWorkspaceTar } from '../transfer/restore-workspace-tar.js';
import { collect, decode, encode, seeded, streamOf } from '../test-support.js';
import { Autosave } from './autosave.js';
import { DeletedProjects } from './deleted-projects.js';
import { FakeJournalStorage } from './fake-journal-storage.js';
import { WriteAheadJournal, fingerprintOf, readHeldCopies, readJournal } from './journal.js';
import { replayIsNoteworthy, replayJournal } from './replay.js';

const DEBOUNCE = 400;
const WORKSPACE = 'Marking 2026';
const PATH = 'amsterdam-1625/annotations/warehouses.geojson';
const MANIFEST = 'amsterdam-1625/project.json';
const ALIGNMENT = 'alignments/floride-1657.json';
const PROJECT_JSON = '{"formatVersion":1,"name":"Amsterdam 1625","layers":[],"baseMap":null}';

describe('Autosave', () => {
	let store: MemoryProjectStore;
	let storage: FakeJournalStorage;
	let autosave: Autosave;
	const journalled = () => readJournal(storage, WORKSPACE).entries.map((e) => decode(e.bytes));

	beforeEach(() => {
		vi.useFakeTimers();
		store = new MemoryProjectStore();
		storage = new FakeJournalStorage();
		autosave = new Autosave(store, { journal: new WriteAheadJournal(storage, WORKSPACE) });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('has the bytes in the journal before the debounce, and drops them once the store has them', async () => {
		autosave.queue('a/project.json', encode('renamed'));
		expect(journalled()).toEqual(['renamed']);

		await vi.advanceTimersByTimeAsync(DEBOUNCE);

		expect(journalled()).toEqual([]);
		expect(decode(await store.read('a/project.json'))).toBe('renamed');
	});

	it('flushes every pending file without waiting for a window to close', async () => {
		autosave.queue('a/project.json', encode('a'));
		autosave.queue('b/project.json', encode('b'));

		await autosave.flush();

		expect(await store.list('')).toEqual(['a/project.json', 'b/project.json']);
		expect([autosave.state, journalled()]).toEqual(['saved', []]);
	});

	it('keeps the bytes and the journal entry when the store rejects, until a later flush lands them', async () => {
		const write = vi.spyOn(store, 'write').mockRejectedValueOnce(new Error('the disk is full'));

		await expect(autosave.commit('a/project.json', encode('renamed'))).rejects.toThrow(
			'the disk is full'
		);
		await vi.advanceTimersByTimeAsync(DEBOUNCE * 100);

		expect(write).toHaveBeenCalledTimes(1);
		expect([autosave.state, journalled()]).toEqual(['unsaved', ['renamed']]);

		await autosave.flush();

		expect(decode(await store.read('a/project.json'))).toBe('renamed');
		expect([autosave.state, journalled()]).toEqual(['saved', []]);
	});

	it('keeps the newer bytes in the journal when an edit lands while a write is in flight', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const real = store.write.bind(store);
		let calls = 0;
		vi.spyOn(store, 'write').mockImplementation(async (path, bytes) => {
			calls += 1;
			if (calls > 1) return new Promise<void>(() => {});
			await held;
			await real(path, bytes);
		});

		void autosave.commit('a/project.json', encode('first'));
		autosave.queue('a/project.json', encode('second'));
		release();
		await vi.advanceTimersByTimeAsync(0);

		expect(journalled()).toEqual(['second']);
	});

	it('does not resurrect a Project abandoned while a flush is sweeping', async () => {
		autosave.queue('a/project.json', encode('a1'));
		autosave.queue(MANIFEST, encode('b1'));
		let abandoned = false;
		autosave.subscribe((state) => {
			if (state !== 'saving' || abandoned) return;
			abandoned = true;
			void autosave.abandon('amsterdam-1625/');
		});

		await autosave.flush();

		expect(await store.list('')).toEqual(['a/project.json']);
		expect(journalled()).toEqual([]);
	});
});

describe('replaying the journal after a crash', () => {
	let storage: FakeJournalStorage;
	let store: MemoryProjectStore;
	let journal: WriteAheadJournal;

	beforeEach(() => {
		storage = new FakeJournalStorage();
		store = new MemoryProjectStore();
		journal = new WriteAheadJournal(storage, WORKSPACE);
	});

	const replay = (options?: Parameters<typeof replayJournal>[3]) =>
		replayJournal(storage, store, WORKSPACE, options);
	const read = async (path: string) => decode(await store.read(path));
	const journalled = () => readJournal(storage, WORKSPACE).entries;
	const held = () => readHeldCopies(storage, WORKSPACE).copies.map((copy) => decode(copy.bytes));
	const seedProject = (directory: string) =>
		store.write(`${directory}/project.json`, encode(PROJECT_JSON));

	const strandAnEdit = async (path: string, onDisk: string, edited: string) => {
		await seedProject('amsterdam-1625');
		await store.write('images/floride-1657/info.json', encode('{}'));
		await store.write(path, encode(onDisk));
		journal.record(path, encode(onDisk));
		journal.forget(path);
		journal.record(path, encode(edited));
	};

	it('puts a journalled edit back into the store, says so, and drops the entry', async () => {
		await strandAnEdit(MANIFEST, PROJECT_JSON, 'renamed');

		const report = await replay();

		expect(report.restored).toEqual([MANIFEST]);
		expect(replayIsNoteworthy(report)).toBe(true);
		expect(await read(MANIFEST)).toBe('renamed');
		expect(journalled()).toEqual([]);
		expect((await replay()).restored).toEqual([]);
	});

	it("leaves another Workspace's entries strictly alone", async () => {
		await seedProject('amsterdam-1625');
		new WriteAheadJournal(storage, 'Teaching').record(MANIFEST, encode('typed elsewhere'));

		const report = await replay();

		expect(report.restored).toEqual([]);
		expect(await read(MANIFEST)).toBe(PROJECT_JSON);
		expect(readJournal(storage, 'Teaching').entries).toHaveLength(1);
	});

	it.each([
		['v1', 'the edit that stranded', 'v2-NEWER'],
		['v1-long-baseline', 'the edit that stranded', 'v1-long']
	])(
		'refuses to put back over %s → %s → %s, holding the edit aside and saying so',
		async (baseline, edited, newer) => {
			await strandAnEdit(PATH, baseline, edited);
			expect(journalled()[0]?.held).toBe(fingerprintOf(encode(baseline)));
			await store.write(PATH, encode(newer));

			const report = await replay();

			expect(await read(PATH)).toBe(newer);
			expect(report.restored).toEqual([]);
			expect(report.skipped).toMatchObject([{ path: PATH, reason: 'superseded' }]);
			expect(replayIsNoteworthy(report)).toBe(true);
			expect([journalled(), held()]).toEqual([[], [edited]]);
		}
	);

	it('refuses an Alignment over newer bytes too', async () => {
		await strandAnEdit(ALIGNMENT, 'v1', 'the control points');
		await store.write(ALIGNMENT, encode('a colleague’s'));

		const report = await replay();

		expect(report.skipped).toMatchObject([{ reason: 'superseded' }]);
		expect(await read(ALIGNMENT)).toBe('a colleague’s');
		expect(held()).toEqual(['the control points']);
	});

	it.each([
		[MANIFEST, false],
		[PATH, true]
	])('does not put %s back into a Project the user deleted', async (path, projectOnDisk) => {
		journal.record(path, encode('{}'));
		const deleted = new DeletedProjects(storage, WORKSPACE);
		deleted.record('amsterdam-1625', null);
		if (projectOnDisk) await seedProject('amsterdam-1625');

		const report = await replay({ deleted });

		expect(report.restored).toEqual([]);
		expect(report.skipped).toMatchObject([{ path, reason: 'project-deleted' }]);
		expect(await store.list(path)).toEqual([]);
		expect(journalled()).toEqual([]);
	});

	it('does not undo a Workspace tar restored over the open Workspace', async () => {
		await strandAnEdit(PATH, 'v1', 'the edit that stranded');
		const source = await seeded({ [MANIFEST]: PROJECT_JSON, [PATH]: 'v2-NEWER' });
		const archive = await collect((await exportWorkspaceTar(source, 'W')).body);

		await restoreWorkspaceTar(streamOf(archive), async () => ({
			name: WORKSPACE,
			store,
			origin: null,
			discard: async () => undefined
		}));
		const report = await replay();

		expect(await read(PATH)).toBe('v2-NEWER');
		expect(report.restored).toEqual([]);
		expect(report.skipped).toMatchObject([{ reason: 'superseded' }]);
	});
});
