import type { FetchFn } from '../injection/store-image-fetch.js';
import {
	STATIC_HOSTING_LIMIT_BYTES,
	crossesHostingLimit,
	describeBytes,
	workspaceSize
} from '../project/workspace-size.js';
import { encodeBase64, type Bytes, type ProjectStore } from '../store/project-store.js';
import { JEKYLL_OFF_MARKER, carriesPublishedSite } from '../transfer/viewer-files.js';
import { gitBlobSha } from './blob-sha.js';
import {
	describeReset,
	githubFetch,
	parseTree,
	problemOf,
	rateLimitOf,
	repoApiUrl,
	urlPath
} from './github-api.js';
import { describeRemote, type RemoteRepository } from './remote-binding.js';
import { byPath, isOwnedPath, recognisedProjectDirectories } from './synchronization-paths.js';
import { planWorkspaceSync } from './synchronization-planner.js';
import type { SynchronizationBaseline } from './synchronization-metadata.js';
import type { PathChoice, SourcePath } from './synchronization-planner.js';

export const MAX_SENT_FILES = 40_000;

type RemoteTreeEntry = {
	readonly path: string;
	readonly sha: string;
	readonly mode: string;
	readonly bytes: number;
};

type PlannedRemoteFile = {
	readonly path: string;
	readonly sha: string;
	readonly bytes: number;
	readonly onRemote: boolean;
	readonly authored: boolean;
};

type RemoteSendWarning = {
	readonly kind: 'hosting-limit' | 'request-budget';
	readonly message: string;
};

export type PendingLocalFile = {
	readonly path: string;
	readonly bytes: number;
};

export type RemoteSendPlan = {
	readonly head: string | null;
	readonly files: readonly PlannedRemoteFile[];
	readonly pending: readonly PendingLocalFile[];
	readonly preserved: readonly RemoteTreeEntry[];
	readonly source: ReadonlyMap<string, string>;
	readonly removed: readonly string[];
	readonly retained: readonly RemoteTreeEntry[];
	readonly leftAlone: readonly string[];
	readonly incoming: readonly PathChoice[];
	readonly outgoing: readonly PathChoice[];
	readonly conflicts: readonly SourcePath[];
	readonly overwrites: readonly string[];
	readonly overwriteSource: ReadonlyMap<string, string>;
	readonly unchanged: boolean;
	readonly shareLinks: boolean;
	readonly uploads: number;
	readonly uploadBytes: number;
	readonly bytes: number;
	readonly requestsRemaining: number | null;
	readonly requestsResetAt: Date | null;
	readonly warnings: readonly RemoteSendWarning[];
};

export class RemoteSendError extends Error {
	override readonly name: string = 'RemoteSendError';
}

export class RemoteSendCredentialError extends RemoteSendError {
	override readonly name = 'RemoteSendCredentialError';
}

type RemoteSendPhase = 'blobs' | 'tree' | 'commit' | 'ref';

type RemoteSendOptions = {
	readonly token: string;
	readonly remote: RemoteRepository;
	readonly fetch?: FetchFn;
};

type PlanRemoteSendOptions = Omit<RemoteSendOptions, 'token'> & {
	readonly token: string | null;
	readonly pending?: readonly PendingLocalFile[];
	readonly baseline?: SynchronizationBaseline | null;
	readonly sending?: boolean;
};

export type SendToRemoteOptions = RemoteSendOptions & {
	readonly plan: RemoteSendPlan;
	readonly overwrite?: boolean | readonly string[];
	readonly onProgress?: (seen: {
		readonly files: number;
		readonly totalFiles: number;
		readonly requestsRemaining: number | null;
	}) => void;
};

const BLOB_MODE = '100644';
const GITLINK_MODE = '160000';
export const REQUESTS_BEYOND_BLOBS = 3;
const EMPTY_FILE: Bytes = new Uint8Array(0);
const COMMIT_MESSAGE = 'Sync from Ballastella';

type Budget = { remaining: number | null; resetAt: Date | null };

type RemoteApi = {
	readonly budget: Budget;
	readonly remote: RemoteRepository;
	call(path: string, init?: RequestInit): Promise<Response>;
};

function createRemoteApi(options: PlanRemoteSendOptions, budget: Budget): RemoteApi {
	const request = githubFetch(options.fetch, options.token);
	const base = repoApiUrl(options.remote);

	return {
		budget,
		remote: options.remote,
		async call(path, init) {
			const response = await request(`${base}${path}`, init);
			const said = rateLimitOf(response.headers);
			if (said.remaining !== null) budget.remaining = said.remaining;
			if (said.resetAt !== null) budget.resetAt = said.resetAt;
			return response;
		}
	};
}

async function failureFrom(
	response: Response,
	api: RemoteApi,
	phase: RemoteSendPhase,
	sent: number,
	total: number
): Promise<RemoteSendError> {
	if (response.status === 401) {
		return new RemoteSendCredentialError(expiredCredentialMessage(api.remote, phase, sent, total));
	}
	if (response.status === 403 && api.budget.remaining === 0) {
		return new RemoteSendError(rateLimitMessage(phase, sent, total, api.budget.resetAt));
	}
	return new RemoteSendError(
		`GitHub refused this sync: ${await problemOf(response)}. ` +
			`${describeProgress(phase, sent, total)}, and nothing on GitHub changed.`
	);
}

async function shaOf(response: Response): Promise<string> {
	const body = (await response.json()) as { sha?: unknown };
	if (typeof body.sha !== 'string') {
		throw new RemoteSendError(
			'GitHub sent an unexpected reply, so the sync stopped. Nothing on GitHub changed.'
		);
	}
	return body.sha;
}

async function assertPushable(
	api: RemoteApi,
	remote: RemoteRepository,
	sending: boolean
): Promise<void> {
	const response = await api.call('');
	if (response.status === 404) throw new RemoteSendError(noRepositoryMessage(remote));
	if (!response.ok) throw await failureFrom(response, api, 'blobs', 0, 0);
	if (!sending) return;
	const body = (await response.json().catch(() => ({}))) as { permissions?: { push?: unknown } };
	if (body.permissions?.push !== true) throw new RemoteSendError(readOnlyMessage(remote));
}

async function readHead(api: RemoteApi, remote: RemoteRepository): Promise<string | null> {
	const response = await api.call(`/git/ref/heads/${urlPath(remote.branch)}`);
	if (response.status === 409 || response.status === 404) return null;
	if (!response.ok) throw await failureFrom(response, api, 'blobs', 0, 0);
	const body = (await response.json()) as { object?: { sha?: unknown } };
	const sha = body.object?.sha;
	return typeof sha === 'string' ? sha : null;
}

async function seedEmptyRepository(
	api: RemoteApi,
	remote: RemoteRepository,
	sent: number,
	total: () => number
): Promise<string> {
	const response = await api.call(`/contents/${JEKYLL_OFF_MARKER}`, {
		method: 'PUT',
		body: JSON.stringify({
			message: COMMIT_MESSAGE,
			content: '',
			branch: remote.branch
		})
	});
	if (!response.ok) throw await failureFrom(response, api, 'blobs', sent, total());
	const body = (await response.json()) as { commit?: { sha?: unknown } };
	const sha = body.commit?.sha;
	if (typeof sha !== 'string' || sha === '') {
		throw new RemoteSendError(
			`GitHub opened ${describeRemote(remote)} but did not say which commit it made, ` +
				`so this send has nothing to build on. Try sending again.`
		);
	}
	return sha;
}

async function readRemoteTree(
	api: RemoteApi,
	remote: RemoteRepository,
	commit: string
): Promise<RemoteTreeEntry[]> {
	const response = await api.call(`/git/trees/${commit}?recursive=1`);
	if (!response.ok) throw await failureFrom(response, api, 'blobs', 0, 0);

	const { entries, truncated } = parseTree(await response.json());
	if (truncated) {
		const files = entries.filter((entry) => entry.type === 'blob').length;
		throw new RemoteSendError(truncatedMessage(files, remote));
	}

	return entries
		.filter((entry) => entry.type === 'blob' || entry.type === 'commit')
		.map((entry) => ({
			path: entry.path,
			sha: entry.sha,
			mode: entry.mode ?? (entry.type === 'commit' ? GITLINK_MODE : BLOB_MODE),
			bytes: entry.size
		}));
}

// By SHA, not path: identical bytes at two paths (blank tiles, empty files) are one blob.
function blobsToUpload(files: readonly PlannedRemoteFile[]): PlannedRemoteFile[] {
	const seen = new Set<string>();
	const uploads: PlannedRemoteFile[] = [];
	for (const file of files) {
		if (file.onRemote || seen.has(file.sha)) continue;
		seen.add(file.sha);
		uploads.push(file);
	}
	return uploads;
}

export async function planRemoteSend(
	store: ProjectStore,
	options: PlanRemoteSendOptions
): Promise<RemoteSendPlan> {
	const api = createRemoteApi(options, { remaining: null, resetAt: null });
	const workspace = await workspaceSize(store);
	if (workspace.files > MAX_SENT_FILES) {
		throw new RemoteSendError(tooManyFilesMessage(workspace.files));
	}

	await assertPushable(api, options.remote, options.sending !== false);

	const head = await readHead(api, options.remote);
	const remote = head === null ? [] : await readRemoteTree(api, options.remote, head);
	const onRemote = new Set(remote.map((entry) => entry.sha));
	const paths = await store.list('');
	const held = new Set<string>(paths);

	const projects = recognisedProjectDirectories({
		local: paths,
		remote: remote.map((entry) => entry.path),
		baseline: options.baseline?.files.keys() ?? []
	});

	const shareLinks =
		carriesPublishedSite(paths) ||
		carriesPublishedSite((options.pending ?? []).map((file) => file.path)) ||
		carriesPublishedSite(remote.map((entry) => entry.path));
	const owned = (path: string): boolean => isOwnedPath(path, projects, shareLinks);
	const marker = shareLinks && !held.has(JEKYLL_OFF_MARKER) ? [JEKYLL_OFF_MARKER] : [];
	const files: PlannedRemoteFile[] = [];
	for (const path of [...paths.filter(owned), ...marker]) {
		const authored = !held.has(path);
		const bytes = authored ? EMPTY_FILE : await store.read(path);
		const sha = await gitBlobSha(bytes);
		files.push({ path, sha, bytes: bytes.byteLength, onRemote: onRemote.has(sha), authored });
	}
	files.sort(byPath);

	const settled = planWorkspaceSync({
		local: files.map((file) => ({ path: file.path, sha: file.sha })),
		remote: remote.map((entry) => ({ path: entry.path, sha: entry.sha })),
		baseline: options.baseline ?? null
	});

	const listed = new Map(remote.map((entry) => [entry.path, entry] as const));
	const retained = settled.leftAlone.flatMap((path) => {
		const entry = listed.get(path);
		return entry === undefined ? [] : [entry];
	});

	const leftAlone = new Set(settled.leftAlone);
	const planned = new Set(files.map((file) => file.path));
	const pending = (options.pending ?? []).filter((file) => !planned.has(file.path));
	const pendingBytes = pending.reduce((sum, file) => sum + file.bytes, 0);
	const preserved = remote.filter((entry) => !owned(entry.path) && !planned.has(entry.path));
	const preservedBytes = preserved.reduce((sum, entry) => sum + entry.bytes, 0);
	const uploaded = blobsToUpload(files);
	const uploads = uploaded.length + pending.length;
	const uploadBytes = uploaded.reduce((sum, file) => sum + file.bytes, pendingBytes);
	const warnings: RemoteSendWarning[] = [];
	if (crossesHostingLimit(workspace.bytes, preservedBytes + pendingBytes)) {
		warnings.push({
			kind: 'hosting-limit',
			message: hostingLimitMessage(workspace.bytes + preservedBytes + pendingBytes)
		});
	}
	if (api.budget.remaining !== null && uploads + REQUESTS_BEYOND_BLOBS > api.budget.remaining) {
		warnings.push({
			kind: 'request-budget',
			message: requestBudgetMessage(uploads, api.budget.remaining, api.budget.resetAt)
		});
	}

	const wouldWrite = new Map<string, string>([
		...preserved.map((entry) => [entry.path, entry.sha] as const),
		...retained.map((entry) => [entry.path, entry.sha] as const),
		...files
			.filter((file) => !leftAlone.has(file.path))
			.map((file) => [file.path, file.sha] as const)
	]);
	const unchanged =
		head !== null &&
		pending.length === 0 &&
		remote.length === wouldWrite.size &&
		remote.every((entry) => wouldWrite.get(entry.path) === entry.sha);

	return {
		head,
		files,
		pending,
		preserved,
		retained,
		leftAlone: settled.leftAlone,
		incoming: settled.toGet.changes,
		outgoing: settled.toSend.changes,
		conflicts: settled.conflicts,
		unchanged,
		shareLinks,
		source: settled.toSend.advances,
		removed: settled.toSend.removed,
		overwrites: settled.toOverwrite.removed,
		overwriteSource: settled.toOverwrite.advances,
		uploads,
		uploadBytes,
		bytes: workspace.bytes + preservedBytes + pendingBytes,
		requestsRemaining: api.budget.remaining,
		requestsResetAt: api.budget.resetAt,
		warnings
	};
}

export async function sendToRemote(
	store: ProjectStore,
	options: SendToRemoteOptions
): Promise<{
	readonly commit: string;
	readonly baseline: ReadonlyMap<string, string>;
	readonly shared: readonly string[];
}> {
	const { plan, remote } = options;
	const overwriting = options.overwrite !== undefined && options.overwrite !== false;
	if (overwriting && options.overwrite !== true) {
		const consented = new Set(options.overwrite);
		const unseen = plan.overwrites.filter((path) => !consented.has(path));
		if (unseen.length > 0) {
			throw new RemoteSendError(movedSinceAgreedMessage(remote, unseen));
		}
	}
	const removed = overwriting ? plan.overwrites : plan.removed;
	const leftAlone = new Set(plan.leftAlone);
	const sending = overwriting ? plan.files : plan.files.filter((file) => !leftAlone.has(file.path));
	const api = createRemoteApi(options, {
		remaining: plan.requestsRemaining,
		resetAt: plan.requestsResetAt
	});

	const held = new Set([
		...sending.filter((file) => file.onRemote).map((file) => file.sha),
		...plan.preserved.map((entry) => entry.sha),
		...plan.retained.map((entry) => entry.sha)
	]);
	const forecast = blobsToUpload(sending).length;
	let sent = 0;
	const total = () => Math.max(forecast, sent);
	const report = () =>
		options.onProgress?.({
			files: sent,
			totalFiles: total(),
			requestsRemaining: api.budget.remaining
		});

	const head = plan.head === null ? await seedEmptyRepository(api, remote, sent, total) : plan.head;
	report();
	const written: RemoteTreeEntry[] = [];
	for (const file of sending) {
		const bytes = file.authored ? EMPTY_FILE : await store.read(file.path);
		const computed = await gitBlobSha(bytes);
		let sha = computed;
		if (!held.has(computed)) {
			const response = await api.call('/git/blobs', {
				method: 'POST',
				body: JSON.stringify({ content: encodeBase64(bytes), encoding: 'base64' })
			});
			if (!response.ok) throw await failureFrom(response, api, 'blobs', sent, total());
			sha = await shaOf(response);
			held.add(computed);
			held.add(sha);
			sent += 1;
			report();
		}
		written.push({ path: file.path, sha, mode: BLOB_MODE, bytes: bytes.byteLength });
	}

	const tree = await api.call('/git/trees', {
		method: 'POST',
		body: JSON.stringify({
			tree: [...plan.preserved, ...(overwriting ? [] : plan.retained), ...written].map((entry) => ({
				path: entry.path,
				mode: entry.mode,
				type: entry.mode === GITLINK_MODE ? 'commit' : 'blob',
				sha: entry.sha
			}))
		})
	});
	if (!tree.ok) throw await failureFrom(tree, api, 'tree', sent, total());

	const commit = await api.call('/git/commits', {
		method: 'POST',
		body: JSON.stringify({
			message: COMMIT_MESSAGE,
			tree: await shaOf(tree),
			// An orphan here would be a force push over their work.
			parents: [head]
		})
	});
	if (!commit.ok) throw await failureFrom(commit, api, 'commit', sent, total());
	const commitSha = await shaOf(commit);

	const moved = await api.call(`/git/refs/heads/${urlPath(remote.branch)}`, {
		method: 'PATCH',
		body: JSON.stringify({ sha: commitSha, force: false })
	});
	if (!moved.ok) throw await failureFrom(moved, api, 'ref', sent, total());
	const recording = overwriting ? plan.overwriteSource : plan.source;
	const baseline = new Map(
		written.filter((entry) => recording.has(entry.path)).map((entry) => [entry.path, entry.sha])
	);
	return {
		commit: commitSha,
		baseline,
		shared: [...baseline.keys(), ...removed].sort()
	};
}

const truncatedMessage = (listed: number, remote: RemoteRepository): string =>
	`${describeRemote(remote)} has too many files for GitHub to list (it stopped at ${listed}), so ` +
	`nothing was sent. Delete Map Images no Project uses to bring the count down.`;

const NAMED_PATHS = 6;

function describePaths(paths: readonly string[]): string {
	const named = paths.slice(0, NAMED_PATHS).join(', ');
	const rest = paths.length - NAMED_PATHS;
	return rest > 0 ? `${named}, and ${rest} more` : named;
}

function readOnlyMessage(remote: RemoteRepository): string {
	const where = describeRemote(remote);
	return (
		`You can read ${where} but not send to it, so nothing was sent. Use a token with ` +
		`Contents: Read and write for ${where}, or ask its owner for write access. Getting changes ` +
		`still works.`
	);
}

function movedSinceAgreedMessage(remote: RemoteRepository, unseen: readonly string[]): string {
	const where = describeRemote(remote);
	const count = unseen.length;
	return (
		`${where} changed while this sync was being prepared, so nothing was sent. ` +
		`${count === 1 ? 'A new file has' : `${count} new files have`} arrived that you haven't ` +
		`seen: ${describePaths(unseen)}. Sync again to review them.`
	);
}

const tooManyFilesMessage = (files: number): string =>
	`This Workspace has ${files} files, more than the ${MAX_SENT_FILES} GitHub can take, so ` +
	`nothing was sent. Map Image tiles are usually the bulk: delete Map Images no Project uses, ` +
	`or reference very large ones from their library instead of copying them.`;

const hostingLimitMessage = (bytes: number): string =>
	`The repository would hold ${describeBytes(bytes)}, over GitHub Pages' ` +
	`${describeBytes(STATIC_HOSTING_LIMIT_BYTES)} limit, and sending may fail. Offline Base Map ` +
	`tiles (about 152 kB each) and Map Images no Project uses are the usual causes.`;

const noRepositoryMessage = (remote: RemoteRepository): string =>
	`Couldn't find ${describeRemote(remote)}, so nothing was sent. Check that it still exists ` +
	`and that your GitHub account still has access to it.`;

const expiredCredentialMessage = (
	remote: RemoteRepository,
	phase: RemoteSendPhase,
	sent: number,
	total: number
): string =>
	`Your GitHub sign-in expired or was revoked, so the sync stopped and nothing on ` +
	`${describeRemote(remote)} changed. ${describeProgress(phase, sent, total)}. Sign in again, ` +
	`then sync.`;

function describeProgress(phase: RemoteSendPhase, sent: number, total: number): string {
	if (phase === 'blobs') return `It stopped after ${sent} of ${total} files`;
	return `It stopped while finishing, after ${total} files`;
}

const untilReset = (resetAt: Date | null): string => {
	const at = describeReset(resetAt);
	return at === '' ? 'once the limit resets' : `after ${at}`;
};

function requestBudgetMessage(uploads: number, remaining: number, resetAt: Date | null): string {
	const total = uploads + REQUESTS_BEYOND_BLOBS;
	return (
		`This sync needs ${total} GitHub requests, but only ${remaining} are left this hour, so it ` +
		`would stop part way and send nothing. Sync ${untilReset(resetAt)}.`
	);
}

function rateLimitMessage(
	phase: RemoteSendPhase,
	filesSent: number,
	totalFiles: number,
	resetAt: Date | null
): string {
	return (
		`GitHub's hourly request limit ran out. ${describeProgress(phase, filesSent, totalFiles)}, ` +
		`and nothing on GitHub changed. Sync again ${untilReset(resetAt)}; it starts from the ` +
		`beginning.`
	);
}
