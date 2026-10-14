import { PROJECT_FILE_NAME } from '../project/project-file.js';
import { foldName, takenDirectoryNames, unusedDirectoryName } from '../project/workspace.js';
import { describeRemote, isSameRemote } from '../remote/remote-binding.js';
import {
	RemoteStatusUnavailableError,
	readRemoteInventory,
	type RemoteStatusRefusal
} from '../remote/remote-status.js';
import type { RemoteRepository } from '../remote/remote-binding.js';
import type { SynchronizationBaseline } from '../remote/synchronization-metadata.js';
import { recognisedProjectDirectories } from '../remote/synchronization-paths.js';
import type { StorePath } from '../store/project-store.js';
import {
	isSharedClosurePath,
	type ClosurePath,
	type ProjectImportOrigin,
	type ProjectImportSource
} from './project-import-source.js';
import { ImportRefusedError } from './project-import-transaction.js';

interface ImportDestination {
	readonly names?: Iterable<string>;
	readonly local?: Iterable<string>;
	readonly remote?: Iterable<string>;
	readonly baseline?: Iterable<string>;
}

interface ProjectImportAllocation {
	readonly name: string;
	readonly directory: string;
	readonly destinations: ReadonlyMap<ClosurePath, StorePath>;
}

export function allocateProjectImport(
	closure: ProjectImportSource,
	destination: ImportDestination = {}
): ProjectImportAllocation {
	const shown = new Set([...(destination.names ?? [])].map(foldName));
	let name = closure.project.name;
	for (let suffix = 1; shown.has(foldName(name)); suffix += 1) {
		name =
			suffix === 1
				? `${closure.project.name} (imported)`
				: `${closure.project.name} (imported ${suffix})`;
	}

	const taken = takenDirectoryNames(destination.local ?? []);
	const shared = recognisedProjectDirectories({
		remote: destination.remote ?? [],
		baseline: destination.baseline ?? []
	});
	for (const held of shared) taken.add(foldName(held));
	const directory = unusedDirectoryName(name, taken);

	const destinations = new Map<ClosurePath, StorePath>(
		closure.paths.map((path) => [path, isSharedClosurePath(path) ? path : `${directory}/${path}`])
	);

	const existing = new Map<string, string>();
	for (const path of destination.local ?? []) existing.set(foldName(path), path);
	for (const [path, at] of destinations) {
		const held = existing.get(foldName(at));
		if (held === undefined) continue;
		throw new ImportRefusedError(
			`This Workspace already holds “${held}”, and importing would write ` +
				`${path === PROJECT_FILE_NAME ? 'the Project' : `“${path}”`} to “${at}”. ` +
				'Nothing was added to your Workspace.'
		);
	}
	return { name, directory, destinations };
}

export interface ImportIntoWorkspace {
	readonly remote: RemoteRepository | null;
	readonly baseline?: SynchronizationBaseline | null;
	readonly local: Iterable<string>;
	readonly token?: string | null;
}

export function assertNotOwnRemote(check: {
	readonly origin: ProjectImportOrigin;
	readonly remote: RemoteRepository | null;
	readonly local: Iterable<string>;
	readonly remotePaths: Iterable<string>;
	readonly baselinePaths?: Iterable<string>;
}): void {
	const { remote, origin } = check;
	if (remote === null || origin.kind !== 'github' || !isSameRemote(origin, remote)) return;
	const here = recognisedProjectDirectories({ local: check.local }).has(origin.directory);
	const synchronized = recognisedProjectDirectories({
		remote: check.remotePaths,
		baseline: check.baselinePaths ?? []
	});
	if (!here && !synchronized.has(origin.directory)) return;
	const named = describeRemote(remote);
	throw new ImportRefusedError(
		here
			? `“${origin.projectName}” is already in this Workspace, which syncs with ${named}. ` +
					`Importing it would give you two copies, and only one would sync. Open it from your ` +
					`Projects instead.`
			: `“${origin.projectName}” is a Project in ${named}, the repository this Workspace ` +
					`syncs with. Use Sync to bring it into this Workspace.`
	);
}

export async function readImportEvidence(
	origin: ProjectImportOrigin,
	workspace: ImportIntoWorkspace
): Promise<Pick<ImportDestination, 'remote' | 'baseline'>> {
	const remote = workspace.remote;
	if (remote === null) return {};
	let paths: readonly string[];
	try {
		const inventory = await readRemoteInventory({ remote, token: workspace.token ?? null });
		paths = inventory.map((entry) => entry.path);
	} catch (cause) {
		if (!(cause instanceof RemoteStatusUnavailableError)) throw cause;
		throw new ImportRefusedError(uninventoriable(remote, cause.refusal));
	}

	const baseline = workspace.baseline?.files;
	assertNotOwnRemote({
		origin,
		remote,
		local: workspace.local,
		remotePaths: paths,
		...(baseline === undefined ? {} : { baselinePaths: baseline.keys() })
	});
	return { remote: paths, ...(baseline === undefined ? {} : { baseline: [...baseline.keys()] }) };
}

function uninventoriable(remote: RemoteRepository, refusal: RemoteStatusRefusal): string {
	const named = describeRemote(remote);
	const because: Record<RemoteStatusRefusal, string> = {
		unreachable: `Couldn't reach GitHub to read ${named}`,
		credential: `GitHub didn't accept this browser's sign-in for ${named}`,
		'rate-limited': `GitHub's hourly request limit is used up, so ${named} couldn't be read`,
		'no-repository': `This browser can't see a repository at ${named}`,
		'not-public': `${named} can only be read when you're signed in`,
		truncated: `GitHub listed only part of ${named}`,
		refused: `GitHub refused to list ${named}`
	};
	return (
		`${because[refusal]}, so Ballastella can't check which Projects are already there. ` +
		`Importing without checking could clash with a Project that exists only on GitHub. Try ` +
		`again once ${named} can be read.`
	);
}
