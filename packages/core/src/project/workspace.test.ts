import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedAlignmentFixture } from '../alignment/alignment-fixture.js';
import { Autosave } from '../autosave/autosave.js';
import { DeletedProjects } from '../autosave/deleted-projects.js';
import { FakeJournalStorage } from '../autosave/fake-journal-storage.js';
import { MemoryProjectStore } from '../store/memory-project-store.js';
import { TEMP_PATH_SUFFIX } from '../store/project-store.js';
import { decode, encode, rejection, snapshot } from '../test-support.js';
import { imageInfoPath } from './image-files.js';
import { newMapLayer } from './layer.js';
import { ProjectFormatTooNewError, newProjectFile } from './project-file.js';
import { Workspace } from './workspace.js';

const WAS = { name: 'Amsterdam 1625', updatedAt: '2026-08-08T09:00:00.000Z' };
const NOTHING = { finished: [], refused: [], unfinished: [] };
const FUTURE = '{"formatVersion":2,"name":"Tomorrow"}';
const SORRY = expect.stringContaining('will not remove it on its own');

const readJson = async (store: MemoryProjectStore, path: string) =>
	JSON.parse(decode(await store.read(path)));

const notes = (key = 'opfs:My Workspace', storage = new FakeJournalStorage()) =>
	new DeletedProjects(storage, key);

describe('Workspace', () => {
	let store: MemoryProjectStore;
	let clock: Date;
	let workspace: Workspace;

	beforeEach(() => {
		store = new MemoryProjectStore();
		clock = new Date('2026-01-01T00:00:00.000Z');
		workspace = new Workspace(store, { now: () => clock });
	});

	const finish = (deleted: DeletedProjects) =>
		new Workspace(store, { deleted, identity: 'this-browser' }).finishInterruptedDeletions();

	const createWithAnnotation = async () => {
		const created = await workspace.createProject('Amsterdam 1625');
		await store.write(`${created.directory}/annotations/one.geojson`, new Uint8Array([1]));
		return created;
	};

	describe('creating a Project', () => {
		it('writes project.json into a directory named after the display name', async () => {
			const created = await workspace.createProject('Amsterdam 1625');
			expect(created.directory).toBe('amsterdam-1625');
			expect(await store.list('')).toEqual(['amsterdam-1625/project.json']);
			expect(await readJson(store, 'amsterdam-1625/project.json')).toEqual({
				formatVersion: 1,
				name: 'Amsterdam 1625',
				updatedAt: '2026-01-01T00:00:00.000Z',
				layers: [],
				baseMap: null
			});
		});

		it('gives a same-named Project its own directory, and names an untitled one', async () => {
			const first = await workspace.createProject('Amsterdam 1625');
			const second = await workspace.createProject('Amsterdam 1625');
			expect([first.directory, second.directory]).toEqual(['amsterdam-1625', 'amsterdam-1625-2']);
			expect(await workspace.createProject('   ')).toMatchObject({
				name: 'Untitled Project',
				directory: 'untitled-project'
			});
		});
	});

	describe('listing and opening Projects', () => {
		it.each([
			[FUTURE, { problem: 'format-too-new', onFrontPage: false }],
			['{"formatVersion":99,"onFrontPage":true}', { problem: 'format-too-new', onFrontPage: true }],
			['{ not json', { problem: 'unreadable' }]
		])('still lists the Project in %s, marked as such', async (manifest, expected) => {
			await store.write('p/project.json', encode(manifest));

			expect(await workspace.listProjects()).toMatchObject([{ directory: 'p', ...expected }]);
		});

		it('refuses a formatVersion this build does not understand, and leaves the file untouched', async () => {
			const original = '{"formatVersion":2,"name":"Tomorrow","layers":["something new"]}';
			await store.write('from-the-future/project.json', encode(original));

			await rejection(ProjectFormatTooNewError, workspace.readProject('from-the-future'));
			await workspace.listProjects();

			expect(await snapshot(store)).toEqual({ 'from-the-future/project.json': original });
		});

		it('writes nothing at all when a Project is opened and closed without an edit', async () => {
			const { directory } = await workspace.createProject('Amsterdam 1625');
			await store.write(`${directory}/annotations/one.geojson`, encode('{"w":1}'));
			const before = await snapshot(store);
			const autosave = new Autosave(store);
			const write = vi.spyOn(store, 'write');

			await new Workspace(store, { autosave, now: () => clock }).readProject(directory);
			await autosave.flush();

			expect(write).not.toHaveBeenCalled();
			expect(await snapshot(store)).toEqual(before);
		});
	});

	describe('renaming and duplicating a Project', () => {
		it('changes the display name in project.json, keeps everything else and the directory', async () => {
			await store.write(
				'p/project.json',
				encode('{"formatVersion":1,"name":"Old","baseMap":"protomaps-light"}')
			);
			clock = new Date('2026-02-02T00:00:00.000Z');

			await workspace.updateProjectDetails('p', { name: 'New' });

			expect(await readJson(store, 'p/project.json')).toEqual({
				formatVersion: 1,
				name: 'New',
				updatedAt: '2026-02-02T00:00:00.000Z',
				layers: [],
				baseMap: 'protomaps-light'
			});
			expect(await store.list('')).toEqual(['p/project.json']);
		});

		it('copies every file into a new directory marked as a copy, and leaves the original alone', async () => {
			const { directory } = await workspace.createProject('Amsterdam 1625');
			await workspace.setProjectOnFrontPage(directory, true);
			await store.write(`${directory}/annotations/one.geojson`, encode('{"w":1}'));
			const before = await snapshot(store, `${directory}/`);

			const copy = await workspace.duplicateProject(directory);

			expect(copy).toMatchObject({ name: 'Amsterdam 1625 (copy)', onFrontPage: false });
			expect(await store.list(`${copy.directory}/`)).toEqual([
				'amsterdam-1625-copy/annotations/one.geojson',
				'amsterdam-1625-copy/project.json'
			]);
			expect(decode(await store.read(`${copy.directory}/annotations/one.geojson`))).toBe('{"w":1}');
			expect(await snapshot(store, `${directory}/`)).toEqual(before);
		});
	});

	describe('deleting a Project', () => {
		it('removes every file in it, half-finished writes too, and nothing else', async () => {
			const doomed = await createWithAnnotation();
			const kept = await workspace.createProject('Boston 1775');
			store.plant(`${doomed.directory}/.project.json.abandoned${TEMP_PATH_SUFFIX}`, encode('half'));

			await workspace.deleteProject(doomed.directory);

			expect([...store.snapshot().keys()]).toEqual([`${kept.directory}/project.json`]);
		});

		it('removes the manifest last, so an interrupted deletion keeps its evidence', async () => {
			const doomed = await createWithAnnotation();
			await store.write(`${doomed.directory}/zzz-last-alphabetically.json`, new Uint8Array([1]));
			const order: string[] = [];
			const real = store.delete.bind(store);
			store.delete = async (path) => {
				order.push(path);
				return real(path);
			};

			await workspace.deleteProject(doomed.directory, doomed);

			expect(order.at(-1)).toBe(`${doomed.directory}/project.json`);
			expect(order).toHaveLength(3);
		});

		it.each([false, true])(
			'finishes at the next startup a deletion the page did not live to finish (half done: %s)',
			async (halfDone) => {
				const deleted = notes();
				const doomed = await createWithAnnotation();
				if (halfDone) {
					await store.write(`${doomed.directory}/annotations/two.geojson`, new Uint8Array([1]));
					await store.delete(`${doomed.directory}/annotations/one.geojson`);
				}
				const kept = await workspace.createProject('Boston 1775');
				deleted.record(doomed.directory, doomed);

				expect(await finish(deleted)).toEqual({ ...NOTHING, finished: [doomed.directory] });
				expect(await store.list('')).toEqual([`${kept.directory}/project.json`]);
				expect(deleted.pending()).toEqual([]);
			}
		);

		it('refuses to finish a deletion against a different Project in a same-named folder', async () => {
			const storage = new FakeJournalStorage();
			notes('folder:maps', storage).record('amsterdam-1625', WAS);
			const other = new MemoryProjectStore();
			const theirs = new Workspace(other, {
				deleted: notes('folder:maps', storage),
				identity: 'a-name-anywhere'
			});
			await theirs.writeProject(
				'amsterdam-1625',
				newProjectFile('Amsterdam 1625', new Date('2026-08-01T00:00:00.000Z'))
			);
			await other.write('amsterdam-1625/annotations/theirs.geojson', new Uint8Array([9]));

			const outcome = await theirs.finishInterruptedDeletions();

			expect(outcome).toEqual({
				...NOTHING,
				refused: [{ directory: 'amsterdam-1625', detail: SORRY }]
			});
			expect(await other.list('')).toEqual([
				'amsterdam-1625/annotations/theirs.geojson',
				'amsterdam-1625/project.json'
			]);
			expect(notes('folder:maps', storage).has('amsterdam-1625')).toBe(true);
		});

		it('refuses to finish a deletion against a Project the user has since edited', async () => {
			const deleted = notes();
			const recording = new Workspace(store, {
				deleted,
				identity: 'this-browser',
				now: () => clock
			});
			const doomed = await recording.createProject('Amsterdam 1625');
			deleted.record(doomed.directory, doomed);
			clock = new Date('2027-01-01T00:00:00.000Z');
			await recording.updateProjectDetails(doomed.directory, { name: 'Amsterdam 1625, revisited' });

			const outcome = await recording.finishInterruptedDeletions();

			expect(outcome.refused.map((entry) => entry.directory)).toEqual([doomed.directory]);
			expect((await recording.listProjects()).map((project) => project.name)).toEqual([
				'Amsterdam 1625, revisited'
			]);
		});

		it('removes nothing from a directory that has files and no manifest', async () => {
			const deleted = notes();
			await store.write('amsterdam-1625/annotations/one.geojson', new Uint8Array([1]));
			deleted.record('amsterdam-1625', WAS);

			expect(await finish(deleted)).toEqual(NOTHING);
			expect(await store.list('')).toEqual(['amsterdam-1625/annotations/one.geojson']);
		});
	});
});

describe('the Workspace’s shared Map Images (ADR-0023)', () => {
	let store: MemoryProjectStore;
	let workspace: Workspace;

	const addMapImage = async (imageId: string) => {
		await store.write(imageInfoPath(imageId), encode(`{"id":"https://unset.invalid/${imageId}"}`));
		await store.write(`images/${imageId}/0,0,256,256/256,256/0/default.jpg`, encode('tile bytes'));
		await seedAlignmentFixture(store, imageId, encode(`{"type":"Annotation","id":"${imageId}"}`));
	};

	const drawMap = async (directory: string, name: string, opacity = 1) => {
		const file = await workspace.readProject(directory);
		await workspace.writeProject(directory, {
			...file,
			layers: [{ ...newMapLayer({ id: `l-${directory}`, name, imageId: 'floride-1657' }), opacity }]
		});
	};

	beforeEach(() => {
		store = new MemoryProjectStore();
		workspace = new Workspace(store, { now: () => new Date('2026-01-01T00:00:00.000Z') });
	});

	it('lets two Projects hold a map Layer for the same image, with one pyramid on disk', async () => {
		await addMapImage('floride-1657');
		const mine = await workspace.createProject('My reading');
		const theirs = await workspace.createProject('Course copy');
		await drawMap(mine.directory, 'The 1657 survey');
		await drawMap(theirs.directory, 'Background sheet', 0.4);

		const layers = await Promise.all(
			[mine, theirs].map(async (project) => (await workspace.readProject(project.directory)).layers)
		);
		expect(layers.map((stack) => stack[0])).toMatchObject([
			{ imageId: 'floride-1657', name: 'The 1657 survey', opacity: 1 },
			{ imageId: 'floride-1657', name: 'Background sheet', opacity: 0.4 }
		]);
		expect(await store.list('images/')).toEqual([
			'images/floride-1657/0,0,256,256/256,256/0/default.jpg',
			'images/floride-1657/info.json'
		]);
		expect(await store.list('alignments/')).toEqual(['alignments/floride-1657.json']);
	});

	it('leaves every Map Image and Alignment in place when a Project is deleted', async () => {
		await addMapImage('floride-1657');
		const doomed = await workspace.createProject('A false start');
		await drawMap(doomed.directory, 'The 1657 survey');
		const shared = {
			...(await snapshot(store, 'images/')),
			...(await snapshot(store, 'alignments/'))
		};

		await workspace.deleteProject(doomed.directory);

		expect(await snapshot(store)).toEqual(shared);
	});
});
