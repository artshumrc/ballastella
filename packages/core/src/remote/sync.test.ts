import { describe, expect, it } from 'vitest';

import { newAnnotationLayer, newMapLayer } from '../project/layer.js';
import { newProjectFile, parseProjectFile, serialiseProjectFile } from '../project/project-file.js';
import { MemoryProjectStore } from '../store/memory-project-store.js';
import type { Bytes, ProjectStore, WritablePath } from '../store/project-store.js';
import { decode, encode, rejection, seeded, snapshot } from '../test-support.js';
import { gitBlobSha } from './blob-sha.js';
import { createFakeGitHub, type FakeGitHub } from './fake-github.js';
import { FakeMetadataStorage } from './fake-metadata-storage.js';
import { getFromRemote } from './get-from-remote.js';
import { RemoteSendError } from './send-to-remote.js';
import {
	SynchronizationMetadata,
	type SynchronizationBaseline
} from './synchronization-metadata.js';
import { sendWorkspaceToRemote } from './synchronization-send.js';
import { readUpdateTransaction, recoverWorkspaceUpdate } from './update-transaction.js';

const REMOTE = { owner: 'ada', repository: 'atlas', branch: 'main' };
const EMPTY = '{"type":"FeatureCollection","features":[]}';
const features = (id: string) => `{"type":"FeatureCollection","features":[{"id":"${id}"}]}`;

const projectFile = (name: string, layers: Parameters<typeof serialiseProjectFile>[0]['layers']) =>
	decode(serialiseProjectFile({ ...newProjectFile(name, new Date('2026-01-01')), layers }));

const baselineOf = async (files: Record<string, string>): Promise<SynchronizationBaseline> => ({
	remote: REMOTE,
	commit: 'c0ffee',
	files: new Map(
		await Promise.all(
			Object.entries(files).map(
				async ([path, text]) => [path, await gitBlobSha(encode(text))] as const
			)
		)
	)
});

const remoteText = (github: FakeGitHub, path: string) =>
	decode(github.files().get(path) ?? new Uint8Array());

const storedText = async (store: ProjectStore, path: string) => decode(await store.read(path));

describe('gitBlobSha', () => {
	it.each([
		['empty content', new Uint8Array(0), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'],
		['a short text blob', encode('hello'), 'b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0'],
		[
			'a multi-byte character, counted in bytes',
			encode('€'),
			'eca7d6d81cace4d7fdc1808a5d7619cfe98a6bde'
		]
	])("gives git's SHA for %s", async (_, bytes, sha) => {
		expect(await gitBlobSha(bytes)).toBe(sha);
	});
});

describe('Send', () => {
	const PROJECT = 'amsterdam-1625/project.json';
	const NOTES = 'amsterdam-1625/annotations/notes.json';
	const FLORIDA = { 'florida-1657/project.json': '{"formatVersion":1,"name":"Florida"}' };
	const A2 = '{"formatVersion":1,"name":"A2"}';
	const SOURCE: Record<string, string> = {
		[PROJECT]: '{"formatVersion":1,"name":"Amsterdam"}',
		[NOTES]: EMPTY,
		'images/blaeu/info.json': '{"id":"https://unset.invalid/blaeu"}',
		'images/blaeu/0,0,256,256/256,256/0/default.jpg': 'jpeg-bytes',
		'alignments/blaeu.json': '{"type":"Annotation"}'
	};

	const workspace = async (tree: Record<string, string> = {}, submodules = {}) => {
		const store = await seeded({
			...SOURCE,
			'ballastella-site.json': '{"formatVersion":2,"projects":[{"directory":"amsterdam-1625"}]}',
			'index.html': '<!doctype html>',
			'_app/immutable/entry/start.AAAA.js': 'export const start = 1;'
		});
		const github = await createFakeGitHub({
			...REMOTE,
			tree: { 'README.md': '# Atlas\n', ...tree },
			submodules
		});
		const metadata = new SynchronizationMetadata(new FakeMetadataStorage(), 'opfs:Atlas');
		const send = (options: { overwrite?: readonly string[] } = {}) =>
			sendWorkspaceToRemote(store, {
				token: 'ghp_a-token',
				remote: REMOTE,
				metadata,
				fetch: github.fetch,
				...options
			});
		const baseline = () => metadata.readBaseline(REMOTE);
		return { store, github, send, baseline };
	};

	const afterSomebodyElseSent = async (files: Record<string, string | null>) => {
		const kit = await workspace();
		await kit.send();
		await kit.github.commitFiles(files);
		return kit;
	};

	it('sends the generated site and local work, recording only source in the Baseline', async () => {
		const kit = await workspace();
		const sent = await kit.send();

		expect(sent.plan.conflicts).toEqual([]);
		expect((await kit.baseline())?.commit).toBe(sent.commit);
		expect([...(await kit.baseline())!.files.keys()].sort()).toEqual(Object.keys(SOURCE).sort());
		expect([...kit.github.files().keys()]).toEqual(
			expect.arrayContaining(['index.html', '_app/immutable/entry/start.AAAA.js', '.nojekyll'])
		);

		await kit.store.write(NOTES, encode(features('mine')));
		await kit.send();
		expect(remoteText(kit.github, NOTES)).toBe(features('mine'));
		expect((await kit.baseline())?.files.get(NOTES)).toBe(
			await gitBlobSha(encode(features('mine')))
		);
	});

	it('preserves the repository’s own files and its submodules', async () => {
		const own = { CNAME: 'atlas.example\n', '.github/workflows/ci.yml': 'on: push\n' };
		const gitlink = 'a'.repeat(40);
		const kit = await workspace(own, { 'vendor/iiif': gitlink });

		await kit.send();

		for (const [path, text] of Object.entries({ 'README.md': '# Atlas\n', ...own })) {
			expect(remoteText(kit.github, path)).toBe(text);
		}
		expect(kit.github.gitlinks().get('vendor/iiif')).toBe(gitlink);
	});

	it('leaves a Conflict and Remote-only work alone on both sides and sends everything else', async () => {
		const remoteOnly = 'amsterdam-1625/annotations/l2.geojson';
		const kit = await afterSomebodyElseSent({
			[NOTES]: features('theirs'),
			[remoteOnly]: EMPTY,
			...FLORIDA
		});
		await kit.store.write(NOTES, encode(features('mine')));
		await kit.store.write(PROJECT, encode(A2));

		const sent = await kit.send();

		expect(sent.plan.conflicts.map((row) => row.path)).toEqual([NOTES]);
		expect(remoteText(kit.github, NOTES)).toBe(features('theirs'));
		expect(await storedText(kit.store, NOTES)).toBe(features('mine'));
		expect(remoteText(kit.github, remoteOnly)).toBe(EMPTY);
		expect(remoteText(kit.github, 'florida-1657/project.json')).toBe(
			FLORIDA['florida-1657/project.json']
		);
		expect(remoteText(kit.github, PROJECT)).toBe(A2);
	});

	it('overwrites only what the author was shown', async () => {
		const unseen = 'amsterdam-1625/annotations/l2.geojson';
		const refused = await afterSomebodyElseSent({ [unseen]: EMPTY, ...FLORIDA });
		const before = { head: refused.github.head(), files: refused.github.files() };

		const refusal = await rejection(RemoteSendError, refused.send({ overwrite: [unseen] }));

		expect(refusal.message).toContain('florida-1657/project.json');
		expect({ head: refused.github.head(), files: refused.github.files() }).toEqual(before);

		const agreed = await afterSomebodyElseSent({ [NOTES]: features('theirs') });
		await agreed.store.write(NOTES, encode(features('mine')));
		await agreed.send({ overwrite: [NOTES] });
		expect(remoteText(agreed.github, NOTES)).toBe(features('mine'));
	});

	it.each([
		['the account cannot push', { permissions: { push: false, admin: false } }],
		['the sign-in has expired', { rejectCredential: true }],
		['the tree listing came back truncated', { truncateAfter: 2 }],
		['a write phase is refused part way', { refuseWrites: true }]
	])('leaves the Remote and the Baseline unchanged when %s', async (_when, fault) => {
		const kit = await workspace();
		const first = await kit.send();
		await kit.store.write(PROJECT, encode(A2));
		Object.assign(kit.github, fault);

		await expect(kit.send()).rejects.toThrow(RemoteSendError);

		expect(kit.github.head()).toBe(first.commit);
		expect((await kit.baseline())?.commit).toBe(first.commit);
		expect(remoteText(kit.github, PROJECT)).toBe(SOURCE[PROJECT]);
	});
});

describe('Update from the Remote', () => {
	const NOTES = 'amsterdam-1625/annotations/l2.geojson';
	const TILE_0 = 'images/map-1/0/0/0.jpg';
	const TILE_1 = 'images/map-1/0/0/1.jpg';
	const warehouses = newAnnotationLayer({ id: 'l2', name: 'Warehouses' });
	const SHARED: Record<string, string> = {
		'amsterdam-1625/project.json': projectFile('Amsterdam 1625', [
			newMapLayer({ id: 'l1', name: 'The sheet', imageId: 'map-1' }),
			warehouses
		]),
		[NOTES]: EMPTY,
		'images/map-1/info.json': '{"width":1024,"height":768}',
		[TILE_0]: 'tile-zero',
		'alignments/map-1.json': '{"formatVersion":1,"controlPoints":[]}'
	};
	const DELFT: Record<string, string> = {
		'delft/project.json': projectFile('Delft 1650', [
			newAnnotationLayer({ id: 'l3', name: 'Canals' })
		]),
		'delft/annotations/l3.geojson': EMPTY
	};

	const github = (files: Record<string, string>) => createFakeGitHub({ ...REMOTE, tree: files });

	const applied = (files: Record<string, string>, changes: Record<string, string | null>) =>
		Object.fromEntries(
			Object.entries({ ...files, ...changes }).filter(([, text]) => text !== null)
		);

	const fromShared = async (
		changes: Record<string, string | null>,
		local: Record<string, string> = SHARED
	) => {
		const fake = await github(SHARED);
		await fake.commitFiles(changes);
		return { fake, store: await seeded(local), baseline: await baselineOf(SHARED) };
	};

	const update = (
		store: ProjectStore,
		fake: FakeGitHub,
		baseline: SynchronizationBaseline | null,
		options: Partial<Parameters<typeof getFromRemote>[1]> = {}
	) =>
		getFromRemote(store, { remote: REMOTE, token: null, baseline, fetch: fake.fetch, ...options });

	it('brings every kind of Remote-only source addition in byte for byte, and never the generated site', async () => {
		const added = {
			...DELFT,
			'images/map-2/info.json': '{"width":512,"height":512}',
			'images/map-2/0/0/0.jpg': 'another-tile',
			'images/map-3/remote.json': '{"formatVersion":1,"service":"https://library.example/iiif"}',
			'alignments/map-2.json': '{"formatVersion":1,"controlPoints":[{"id":"cp1"}]}',
			'base-map/tiles/3/4/5.pbf': 'offline-base-map-tile'
		};
		const generated = { 'index.html': '<!doctype html>', 'README.md': '# Atlas, by hand\n' };
		const fake = await github({
			...SHARED,
			...generated,
			...added,
			'index.html': '<!doctype html><title>rebuilt by another editor</title>'
		});
		const store = await seeded({ ...SHARED, ...generated });

		const result = await update(store, fake, await baselineOf(SHARED));

		expect([result.added, result.replaced]).toEqual([Object.keys(added).sort(), []]);
		expect(await snapshot(store)).toEqual({ ...SHARED, ...generated, ...added });
	});

	it('replaces and removes locally unchanged files as the Remote did, leaving no transaction', async () => {
		const changes = {
			[NOTES]: features('a-whole-afternoon'),
			[TILE_0]: null,
			[TILE_1]: 'a tile they added'
		};
		const { fake, store, baseline } = await fromShared(changes);

		const result = await update(store, fake, baseline);

		expect(await snapshot(store)).toEqual(applied(SHARED, changes));
		expect([result.replaced, result.removed, result.added]).toEqual([[NOTES], [TILE_0], [TILE_1]]);
		expect(result.baseline.has(TILE_0)).toBe(false);
		expect(await readUpdateTransaction(store)).toBeNull();
	});

	it('leaves a local-only change exactly as it was, and advances only the shared paths', async () => {
		const mine = features('mine, unsent');
		const { fake, store, baseline } = await fromShared(
			{ [TILE_1]: 'a tile they added' },
			{ ...SHARED, [NOTES]: mine }
		);

		const result = await update(store, fake, baseline);

		expect(result.added).toEqual([TILE_1]);
		expect(await storedText(store, NOTES)).toBe(mine);
		expect(result.baseline.get(NOTES)).toBe(baseline.files.get(NOTES));
		expect(result.shared).not.toContain(NOTES);
	});

	describe('a conflict becomes a copy', () => {
		it('adds theirs as a second Layer, keeps mine, and moves everything else', async () => {
			const { fake, store, baseline } = await fromShared(
				{ [NOTES]: features('theirs'), ...DELFT },
				{ ...SHARED, [NOTES]: features('mine') }
			);

			const result = await update(store, fake, baseline, { mintLayerId: () => 'copy-1' });

			expect(await storedText(store, NOTES)).toBe(features('mine'));
			expect(await storedText(store, 'amsterdam-1625/annotations/copy-1.geojson')).toBe(
				features('theirs')
			);
			const manifest = parseProjectFile(await store.read('amsterdam-1625/project.json'));
			expect(manifest.layers.map((layer) => layer.name)).toEqual([
				'The sheet',
				'Warehouses',
				'Warehouses (from GitHub)'
			]);
			expect(result.added).toEqual(expect.arrayContaining(Object.keys(DELFT)));
			expect(result.baseline.get(NOTES)).toBe(await gitBlobSha(encode(features('theirs'))));
			expect(result.shared).not.toContain(NOTES);
		});

		it('doubles a Project whose manifest is contested, without doubling its Layers', async () => {
			const { fake, store, baseline } = await fromShared(
				{
					'amsterdam-1625/project.json': projectFile('Amsterdam, theirs', [warehouses]),
					[NOTES]: features('theirs')
				},
				{
					...SHARED,
					'amsterdam-1625/project.json': projectFile('Amsterdam, mine', [warehouses]),
					[NOTES]: features('mine')
				}
			);

			await update(store, fake, baseline);

			expect(
				parseProjectFile(await store.read('amsterdam-theirs-from-github/project.json')).name
			).toBe('Amsterdam, theirs (from GitHub)');
			expect(await storedText(store, 'amsterdam-theirs-from-github/annotations/l2.geojson')).toBe(
				features('theirs')
			);
			expect(await storedText(store, NOTES)).toBe(features('mine'));
			const mine = parseProjectFile(await store.read('amsterdam-1625/project.json'));
			expect(mine.layers.map((layer) => layer.name)).toEqual(['Warehouses']);
		});
	});

	describe('applied as one transaction', () => {
		const BEFORE = { ...SHARED, ...DELFT };
		const CHANGES: Record<string, string | null> = {
			'amsterdam-1625/project.json': null,
			[NOTES]: null,
			'alignments/map-1.json': null,
			'delft/annotations/l3.geojson': features('their canal'),
			[TILE_1]: 'a tile they added'
		};
		const AFTER = applied(BEFORE, CHANGES);

		class DyingStore extends MemoryProjectStore {
			mutations = 0;
			dieAt = Number.MAX_SAFE_INTEGER;

			override write(path: WritablePath, bytes: Bytes) {
				this.#tick();
				return super.write(path, bytes);
			}

			override delete(path: string) {
				this.#tick();
				return super.delete(path);
			}

			#tick() {
				this.mutations += 1;
				if (this.mutations === this.dieAt) this.becomeUnreachable(new Error('the tab went away'));
			}
		}

		const dyingAt = (dieAt: number) => {
			const store = new DyingStore();
			for (const [path, text] of Object.entries(BEFORE)) store.plant(path, encode(text));
			store.dieAt = dieAt;
			return store;
		};

		it('is the complete before or the complete after wherever the tab dies', async () => {
			const fake = await github(BEFORE);
			await fake.commitFiles(CHANGES);
			const baseline = await baselineOf(BEFORE);
			const run = (store: ProjectStore) => update(store, fake, baseline, { workspace: 'Atlas' });

			const counting = dyingAt(Number.MAX_SAFE_INTEGER);
			await run(counting);
			expect(counting.mutations).toBeGreaterThan(10);

			for (let nth = 1; nth <= counting.mutations; nth += 1) {
				const dead = dyingAt(nth);
				await run(dead).catch(() => undefined);

				const restarted = new MemoryProjectStore();
				for (const [path, bytes] of dead.snapshot()) restarted.plant(path, bytes);
				await recoverWorkspaceUpdate(restarted);

				expect([BEFORE, AFTER], `boundary ${nth}`).toContainEqual(await snapshot(restarted));
				expect(await readUpdateTransaction(restarted), `boundary ${nth}`).toBeNull();
			}
		});
	});
});
