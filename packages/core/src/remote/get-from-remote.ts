import { eachInTurn } from '../each-in-turn.js';
import { isProjectManifest } from '../project/project-file.js';
import { describeBytes } from '../project/workspace-size.js';
import {
	messageOf,
	readIfPresent,
	type Bytes,
	type ProjectStore,
	type StorePath
} from '../store/project-store.js';
import { storageRoom, type EstimateStorage } from '../store/persistent-storage.js';
import { gitBlobSha } from './blob-sha.js';
import { authorisedFetch, describeReset, verifiedReader } from './github-api.js';
import { DEFAULT_REMOTE_BRANCH, describeRemote, type RemoteReference } from './remote-binding.js';
import {
	RemoteTreeRefusedError,
	readRemoteHeadCommit,
	readRemoteTree,
	type RemoteBlob
} from './remote-tree.js';
import { count } from './shared-remote.js';
import {
	describeGraphFailure,
	describeGraphViolations,
	planWorkspaceSync,
	validateProspectiveWorkspace
} from './synchronization-planner.js';
import { resolveConflicts, type AlignmentChoice } from './conflict-resolution.js';
import {
	UPDATE_BEFORE_DIRECTORY,
	UPDATE_TRANSACTION_PATH,
	UpdateRefusedError,
	recoverWorkspaceUpdate,
	writeInbound,
	writeUpdate
} from './update-transaction.js';
import type { FetchFn } from '../injection/store-image-fetch.js';
import type { TransferProgressListener } from '../transfer/transfer.js';
import type { RemoteRelationship, SynchronizationBaseline } from './synchronization-metadata.js';
import type {
	GraphVerdict,
	InventoryEntry,
	PathChoice,
	WorkspaceSyncPlan
} from './synchronization-planner.js';
import type { ConflictCopy, ConflictResolution } from './conflict-resolution.js';

interface GetFromRemoteOptions {
	readonly remote: RemoteReference;
	readonly token: string | null;
	readonly baseline: SynchronizationBaseline | null;
	readonly fetch?: FetchFn;
	readonly onProgress?: TransferProgressListener;
	readonly estimateStorage?: EstimateStorage;
	readonly workspace?: string;
	readonly alignmentChoices?: ReadonlyMap<string, AlignmentChoice>;
	readonly mintLayerId?: () => string;
}

export interface WorkspaceUpdate {
	readonly commit: string;
	readonly added: readonly string[];
	readonly replaced: readonly string[];
	readonly removed: readonly string[];
	readonly baseline: ReadonlyMap<string, string>;
	readonly shared: readonly string[];
	readonly notice: string;
}

type PlannedFile = {
	readonly path: StorePath;
	readonly sha: string;
	readonly bytes: number;
	readonly effect: 'add' | 'replace';
	readonly fetched: Bytes | null;
	readonly answered?: boolean;
};

export const UPDATE_DOWNLOAD_CONCURRENCY = 6;

export async function getFromRemote(
	store: ProjectStore,
	options: GetFromRemoteOptions
): Promise<WorkspaceUpdate> {
	const branch = options.remote.branch ?? DEFAULT_REMOTE_BRANCH;
	const remote: RemoteRelationship = { ...options.remote, branch };

	await recoverWorkspaceUpdate(store);

	const { token } = options;
	const refuse = (cause: unknown): never => {
		throw asUpdateRefusal(remote, token, cause);
	};
	const commit = await readRemoteHeadCommit(remote, options.fetch, token).catch(refuse);
	const blobs = await readRemoteTree({ ...remote, branch: commit }, options.fetch, token).catch(
		refuse
	);
	const listed = new Map(blobs.map((blob) => [blob.path, blob]));
	const local = await hashWorkspace(store);
	const localShas = new Map(local.map((entry) => [entry.path, entry.sha]));
	const inventory = { local, remote: blobs.map(({ path, sha }) => ({ path, sha })) };
	const planned = planWorkspaceSync({ ...inventory, baseline: options.baseline });
	assertGettable(remote, planned.graph);

	const rawFetch = token === null ? options.fetch : authorisedFetch(options.fetch, token);
	const read = verifiedReader(remote, commit, rawFetch, {
		missing: (path, cause) => new UpdateRefusedError(missingFileMessage(remote, path, cause)),
		corrupt: (path) => new UpdateRefusedError(corruptFileMessage(remote, path))
	});

	const manifests = await prospectiveManifests(store, read, planned, localShas);
	const plan = planWorkspaceSync({
		...inventory,
		baseline: options.baseline,
		projectFiles: manifests.byShaOnly
	});
	assertGettable(remote, plan.graph);

	const files: PlannedFile[] = plan.toGet.changes
		.filter((change): change is PathChoice & { sha: string } => change.sha !== null)
		.map((change) => ({
			path: change.path as StorePath,
			sha: change.sha,
			bytes: listed.get(change.path)?.bytes ?? 0,
			effect: change.effect === 'replace' ? 'replace' : 'add',
			fetched: manifests.byPath.get(change.path) ?? null
		}));

	const resolution = await resolveConflicts({
		conflicts: plan.conflicts,
		remote: blobs.map((blob) => blob.path),
		local: local.map((entry) => entry.path),
		...(options.baseline === null ? {} : { baseline: [...options.baseline.files.keys()] }),
		readRemote: (path) => read(path, listed.get(path)?.sha ?? ''),
		readManifest: async (path) =>
			manifests.byPath.get(path) ?? (await store.read(path as StorePath)),
		...(options.mintLayerId === undefined ? {} : { mintLayerId: options.mintLayerId })
	});
	const answered = await answerAlignments(read, listed, localShas, resolution, options);
	files.push(...copiedFiles(resolution, localShas), ...answered.files);

	assertProspectiveWorkspace(remote, plan, files, manifests.byShaOnly);
	const removals = plan.toGet.removed.map((path) => path as StorePath);

	await assertRoomToUpdate(store, files, removals, options.estimateStorage);
	await transfer(store, read, files, removals, commit, options);
	const settled = new Map<string, string>();
	for (const path of [...resolution.settled, ...answered.settled]) {
		const sha = listed.get(path)?.sha;
		if (sha !== undefined) settled.set(path, sha);
	}

	return {
		commit,
		added: pathsWith(files, 'add'),
		replaced: pathsWith(files, 'replace'),
		removed: removals,
		baseline: advancedBaseline(options.baseline, plan, settled),
		// A settled path is not shared: the file there is still the author's own, still to be sent.
		shared: [...plan.toGet.advances.keys(), ...plan.toGet.retires].sort(),
		notice: updateNotice(remote, plan, files, removals, resolution)
	};
}

const pathsWith = (files: readonly PlannedFile[], effect: PlannedFile['effect']): StorePath[] =>
	files
		.filter((file) => file.effect === effect)
		.map((file) => file.path)
		.sort();

function copiedFiles(
	resolution: ConflictResolution,
	localShas: ReadonlyMap<string, string>
): PlannedFile[] {
	return resolution.files.map((file) => ({
		path: file.path as StorePath,
		sha: localShas.get(file.path) ?? '',
		bytes: file.bytes.byteLength,
		effect: file.effect,
		fetched: file.bytes
	}));
}

type VerifiedRead = (path: string, sha: string) => Promise<Bytes>;

async function answerAlignments(
	read: VerifiedRead,
	listed: ReadonlyMap<string, RemoteBlob>,
	localShas: ReadonlyMap<string, string>,
	resolution: ConflictResolution,
	options: GetFromRemoteOptions
): Promise<{ files: PlannedFile[]; settled: string[] }> {
	const files: PlannedFile[] = [];
	const settled: string[] = [];
	for (const contested of resolution.alignments) {
		const choice = options.alignmentChoices?.get(contested.path);
		if (choice === undefined) continue;
		settled.push(contested.path);
		if (choice === 'keep-mine') continue;
		const blob = listed.get(contested.path);
		if (blob === undefined) continue;
		files.push({
			path: contested.path as StorePath,
			sha: blob.sha,
			bytes: blob.bytes,
			effect: localShas.has(contested.path) ? 'replace' : 'add',
			fetched: await read(contested.path, blob.sha),
			answered: true
		});
	}
	return { files, settled };
}

function advancedBaseline(
	previous: SynchronizationBaseline | null,
	plan: WorkspaceSyncPlan,
	settled: ReadonlyMap<string, string>
): ReadonlyMap<string, string> {
	const files = new Map(previous?.files ?? []);
	for (const path of plan.toGet.retires) files.delete(path);
	for (const [path, sha] of plan.toGet.advances) files.set(path, sha);
	for (const [path, sha] of settled) files.set(path, sha);
	return files;
}

function assertProspectiveWorkspace(
	remote: RemoteRelationship,
	plan: WorkspaceSyncPlan,
	files: readonly PlannedFile[],
	manifests: ReadonlyMap<string, Bytes>
): void {
	const prospective = new Map(plan.prospective);
	const bySha = new Map(manifests);
	for (const file of files) {
		const sha = file.sha === '' ? `written:${file.path}` : file.sha;
		prospective.set(file.path, sha);
		if (file.fetched !== null) bySha.set(sha, file.fetched);
	}
	assertGettable(remote, validateProspectiveWorkspace(prospective, bySha));
}

async function hashWorkspace(store: ProjectStore): Promise<InventoryEntry[]> {
	let paths: readonly StorePath[];
	try {
		paths = await store.list('');
	} catch (cause) {
		throw new UpdateRefusedError(unreadableWorkspaceMessage(cause));
	}
	const inventory: InventoryEntry[] = [];
	for (const path of paths) {
		if (path === UPDATE_TRANSACTION_PATH || path.startsWith(UPDATE_BEFORE_DIRECTORY)) continue;
		const bytes = await readIfPresent(store, path).catch((cause: unknown) => {
			throw new UpdateRefusedError(unreadableWorkspaceMessage(cause));
		});
		if (bytes !== null) inventory.push({ path, sha: await gitBlobSha(bytes) });
	}
	return inventory;
}

async function prospectiveManifests(
	store: ProjectStore,
	read: VerifiedRead,
	plan: WorkspaceSyncPlan,
	localShas: ReadonlyMap<string, string>
): Promise<{ byShaOnly: Map<string, Bytes>; byPath: Map<string, Bytes> }> {
	const prospective = new Map(localShas);
	for (const change of plan.toGet.changes) {
		if (change.sha === null) prospective.delete(change.path);
		else prospective.set(change.path, change.sha);
	}

	const byShaOnly = new Map<string, Bytes>();
	const byPath = new Map<string, Bytes>();
	for (const [path, sha] of prospective) {
		if (!isProjectManifest(path)) continue;
		if (localShas.get(path) === sha) {
			const bytes = await store.read(path).catch(() => null);
			if (bytes !== null) byShaOnly.set(sha, bytes);
			continue;
		}
		const bytes = await read(path, sha);
		byShaOnly.set(sha, bytes);
		byPath.set(path, bytes);
	}
	return { byShaOnly, byPath };
}

async function assertRoomToUpdate(
	store: ProjectStore,
	files: readonly PlannedFile[],
	removals: readonly StorePath[],
	estimateStorage: EstimateStorage | undefined
): Promise<void> {
	const room = await storageRoom(estimateStorage);
	if (room === null) return;
	let needed = 0;
	for (const file of files) {
		needed += file.bytes;
		if (file.effect === 'replace') needed += await store.size(file.path).catch(() => 0);
	}
	for (const path of removals) needed += await store.size(path).catch(() => 0);
	const { free } = room;
	if (free >= needed) return;

	throw new UpdateRefusedError(
		`Getting these changes needs about ${describeBytes(needed)}, but only ${describeBytes(
			Math.max(0, free)
		)} is free. Delete a Workspace you no longer need, or free up space on this device, and try ` +
			`again.`
	);
}

async function transfer(
	store: ProjectStore,
	read: VerifiedRead,
	files: readonly PlannedFile[],
	removals: readonly StorePath[],
	commit: string,
	options: GetFromRemoteOptions
): Promise<void> {
	const planned = {
		transaction: crypto.randomUUID(),
		workspace: options.workspace ?? '',
		commit,
		added: pathsWith(files, 'add'),
		replaced: files.filter((file) => file.effect === 'replace').map((file) => file.path),
		deleted: removals,
		startedAt: new Date().toISOString()
	};
	const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
	let written = 0;
	let bytes = 0;
	const report = (path: string | null): void =>
		options.onProgress?.({ files: written, totalFiles: files.length, bytes, totalBytes, path });

	report(null);
	await writeUpdate(store, planned, async () => {
		await eachInTurn(files, UPDATE_DOWNLOAD_CONCURRENCY, async (file) => {
			const content = file.fetched ?? (await read(file.path, file.sha));
			await writeInbound(
				store,
				file.path,
				content,
				file.answered === true ? 'answered' : file.effect
			);
			written += 1;
			bytes += content.byteLength;
			report(file.path);
		});
		report(null);
	});
}

function asUpdateRefusal(
	remote: RemoteRelationship,
	token: string | null,
	cause: unknown
): UpdateRefusedError {
	const named = describeRemote(remote);
	if (!(cause instanceof RemoteTreeRefusedError)) {
		return new UpdateRefusedError(unreachableMessage(remote, cause));
	}
	switch (cause.refusal) {
		case 'no-repository':
			return new UpdateRefusedError(
				token === null
					? `${named} couldn't be read without signing in. If it's private, sign in to GitHub ` +
							`and get again. Otherwise, check the address.`
					: `This sign-in can't see a repository at ${named}. Check the address, or ask its ` +
							`owner for access.`
			);
		case 'not-public':
			return new UpdateRefusedError(
				token === null
					? `${named} can only be read when you're signed in. Sign in to GitHub and get again.`
					: `This sign-in can't read ${named}. Sign in again, or ask its owner for access.`
			);
		case 'rate-limited': {
			const at = describeReset(cause.resetAt);
			return new UpdateRefusedError(
				token === null
					? `GitHub's hourly limit for reading without signing in is used up, so ${named} ` +
							`couldn't be read. On a shared network, such as a university or a classroom, ` +
							`everyone's reads count towards the same limit. Sign in to GitHub for a higher ` +
							`limit, ${at === '' ? 'or wait for it to reset and try again' : `or try again after ${at}`}.`
					: `GitHub's hourly request limit is used up, so ${named} couldn't be read. ` +
							`${at === '' ? 'Wait for the limit to reset and try again' : `Try again after ${at}`}.`
			);
		}
		case 'empty':
			return new UpdateRefusedError(`${named} is empty, so there's nothing to get.`);
		case 'truncated':
			return new UpdateRefusedError(
				`GitHub listed only the first ${cause.listed} files in ${named}. Getting from a partial ` +
					`list could treat the rest as deleted, so nothing was changed. The repository needs ` +
					`fewer files before you can get from it.`
			);
		case 'unreachable':
			return new UpdateRefusedError(unreachableMessage(remote, cause.detail));
		case 'refused':
			return new UpdateRefusedError(`GitHub refused to read ${named}: ${cause.detail}.`);
	}
}

function assertGettable(remote: RemoteRelationship, graph: GraphVerdict): void {
	const named = describeRemote(remote);
	if (graph.outcome === 'failed') {
		const unsupported = graph.failures.find((failure) => failure.kind === 'unsupported');
		throw new UpdateRefusedError(
			unsupported
				? `${unsupported.path} in ${named} was made by a newer version of Ballastella, and ` +
						`getting it with this version could lose work. Reload the page to update ` +
						`Ballastella, then try again.`
				: `${named} couldn't be checked: ${describeGraphFailure(graph.failures)} Nothing was ` +
						`changed, because the result might not open.`
		);
	}
	if (graph.outcome === 'invalid') {
		throw new UpdateRefusedError(describeGraphViolations(graph.violations));
	}
}

const missingFileMessage = (remote: RemoteRelationship, path: string, cause: unknown): string =>
	`${path} is listed in ${describeRemote(remote)} but couldn't be downloaded: ${messageOf(cause)}. ` +
	`The get stopped, and everything it had already written has been put back.`;

const corruptFileMessage = (remote: RemoteRelationship, path: string): string =>
	`${path} from ${describeRemote(remote)} didn't match its expected contents, so the get stopped. ` +
	`A proxy or cache between you and GitHub may have changed it. Everything the get had already ` +
	`written has been put back. Try again to fetch the file afresh.`;

const unreadableWorkspaceMessage = (cause: unknown): string =>
	`Couldn't read this Workspace, so the get didn't start: ${messageOf(cause)}.`;

const unreachableMessage = (remote: RemoteRelationship, cause: unknown): string =>
	`Couldn't reach GitHub to read ${describeRemote(remote)}: ${messageOf(cause)}. Check your ` +
	`connection and try again.`;

function updateNotice(
	remote: RemoteRelationship,
	plan: WorkspaceSyncPlan,
	files: readonly PlannedFile[],
	removals: readonly StorePath[],
	resolution: ConflictResolution
): string {
	const named = describeRemote(remote);
	const copied = describeConflictCopies(resolution.copies);
	if (files.length === 0 && removals.length === 0) {
		return (
			`${named} has nothing new, so nothing was downloaded.` +
			(plan.retained.length === 0
				? ''
				: ` Your ${count(plan.retained.length, 'unsent change')} ` +
					`${plan.retained.length === 1 ? 'is' : 'are'} still here to send.`) +
			copied
		);
	}
	const retained =
		plan.retained.length === 0
			? ''
			: ` Your ${count(plan.retained.length, 'unsent change')} ` +
				`${plan.retained.length === 1 ? 'is' : 'are'} still here to send.`;
	if (files.length === 0) {
		return `Removed ${count(removals.length, 'file')} that ${named} no longer has.${retained}${copied}`;
	}
	const added = files.filter((file) => file.effect === 'add').length;
	const replaced = files.length - added;
	const brought = [
		added === 0 ? '' : count(added, 'new file'),
		replaced === 0 ? '' : count(replaced, 'changed file')
	]
		.filter((part) => part !== '')
		.join(' and ');
	const took =
		removals.length === 0
			? ''
			: ` Removed ${count(removals.length, 'file')} that GitHub no longer has.`;
	return `Got ${brought} from ${named}.${took}${retained}${copied}`;
}

function describeConflictCopies(copies: readonly ConflictCopy[]): string {
	if (copies.length === 0) return '';
	const named = copies
		.map((copy) =>
			copy.kind === 'layer' ? `the Layer “${copy.name}”` : `the Project “${copy.name}”`
		)
		.join(', ');
	return (
		` ${copies.length === 1 ? 'One thing' : `${copies.length} things`} changed both here and on ` +
		`GitHub since your last sync, so GitHub's ` +
		`${copies.length === 1 ? 'version is' : 'versions are'} here too: ${named}. Look at both ` +
		`and delete the one you don't want.`
	);
}
