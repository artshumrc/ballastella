import type { FetchFn } from '../injection/store-image-fetch.js';
import { assertNotReviewing, readReviewMark } from '../project/review-workspace.js';
import { githubFetch, problemOf, repoApiUrl } from './github-api.js';
import { DEFAULT_REMOTE_BRANCH, describeRemote, type RemoteReference } from './remote-binding.js';
import { messageOf, type ProjectStore } from '../store/project-store.js';

type BindRemoteOptions = {
	readonly token: string;
	readonly remote: RemoteReference;
	readonly fetch?: FetchFn;
};

type ConnectRemoteOptions = Omit<BindRemoteOptions, 'token'> & {
	readonly token: string | null;
};

export class RemoteBindRefusedError extends Error {
	override readonly name = 'RemoteBindRefusedError';
}

export type RemoteRights = {
	readonly canPush: boolean;
};

type RemotePagesNext = 'none' | 'sync-first' | 'guided';

export type RemotePagesOutcome = {
	readonly enabled: boolean;
	readonly next: RemotePagesNext;
	readonly instruction: string;
	readonly settingsUrl: string;
	readonly branch: string;
};

export type RemotePagesWithdrawal = {
	readonly disabled: boolean;
	readonly notice: string;
};

export type RemoteBindOutcome = {
	readonly remote: Required<RemoteReference>;
	readonly canPush: boolean;
	readonly rightsNotice: string;
};

const pagesUrl = (remote: RemoteReference): string => `${repoApiUrl(remote)}/pages`;

export async function readRemoteRights(options: ConnectRemoteOptions): Promise<RemoteRights> {
	const { remote, token } = options;
	const response = await githubFetch(
		options.fetch,
		token
	)(repoApiUrl(remote)).catch((cause) => {
		throw new RemoteBindRefusedError(unreachableMessage(remote, cause));
	});
	if (response.status === 401) throw new RemoteBindRefusedError(credentialMessage());
	if (response.status === 404) {
		throw new RemoteBindRefusedError(
			token === null ? noPublicRepositoryMessage(remote) : noRepositoryMessage(remote)
		);
	}
	if (!response.ok) {
		throw new RemoteBindRefusedError(refusedMessage(remote, await problemOf(response)));
	}

	const body = (await response.json().catch(() => ({}))) as { permissions?: { push?: unknown } };
	return { canPush: body.permissions?.push === true };
}

export const pagesSettingsUrl = (remote: RemoteReference): string =>
	`https://github.com/${encodeURIComponent(remote.owner)}/` +
	`${encodeURIComponent(remote.repository)}/settings/pages`;

export function publishedSiteUrl(remote: RemoteReference): string {
	const host = `${remote.owner.toLowerCase()}.github.io`;
	return remote.repository.toLowerCase() === host
		? `https://${host}/`
		: `https://${host}/${remote.repository}/`;
}

export function projectShareUrl(remote: RemoteReference, directory: string): string {
	return `${publishedSiteUrl(remote)}?p=${encodeURIComponent(directory)}`;
}

const pagesOn: RemotePagesOutcome = {
	enabled: true,
	next: 'none',
	instruction: '',
	settingsUrl: '',
	branch: ''
};

const pagesOff = (
	remote: RemoteReference,
	next: RemotePagesNext,
	instruction: (remote: RemoteReference) => string
): RemotePagesOutcome => {
	const branch = remote.branch ?? DEFAULT_REMOTE_BRANCH;
	return {
		enabled: false,
		next,
		instruction: instruction(remote),
		settingsUrl: pagesSettingsUrl(remote),
		branch
	};
};

export async function enableRemotePages(options: BindRemoteOptions): Promise<RemotePagesOutcome> {
	const { remote, token } = options;
	const response = await githubFetch(options.fetch, token)(pagesUrl(remote), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ source: { branch: remote.branch ?? DEFAULT_REMOTE_BRANCH, path: '/' } })
	}).catch(() => null);
	if (response?.status === 409 || response?.ok) return pagesOn;
	if (response?.status === 422) return pagesOff(remote, 'sync-first', noBranchYet);
	return pagesOff(remote, 'guided', pagesInstruction);
}

export const guidedPagesStep = (remote: RemoteReference): RemotePagesOutcome =>
	pagesOff(remote, 'guided', pagesByHandMessage);

const PAGES_POLL_DELAYS = [0, 2_000, 4_000, 8_000, 16_000];

export async function readRemotePages(options: BindRemoteOptions): Promise<boolean> {
	const response = await githubFetch(
		options.fetch,
		options.token
	)(pagesUrl(options.remote)).catch(() => null);
	return response?.ok === true;
}

export async function awaitRemotePages(options: BindRemoteOptions): Promise<RemotePagesOutcome> {
	for (const delay of PAGES_POLL_DELAYS) {
		if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
		if (await readRemotePages(options)) return pagesOn;
	}
	return pagesOff(options.remote, 'guided', pagesInstruction);
}

export async function disableRemotePages(
	options: BindRemoteOptions
): Promise<RemotePagesWithdrawal> {
	const response = await githubFetch(options.fetch, options.token)(pagesUrl(options.remote), {
		method: 'DELETE'
	}).catch(() => null);
	if (response?.ok || response?.status === 404) return { disabled: true, notice: '' };
	return { disabled: false, notice: siteStillUpMessage(options.remote) };
}

export async function bindWorkspaceToRemote(
	store: ProjectStore,
	workspaceName: string,
	options: ConnectRemoteOptions
): Promise<RemoteBindOutcome> {
	assertNotReviewing(workspaceName, await readReviewMark(store), 'given a repository on GitHub');
	const rights = await readRemoteRights(options);

	return {
		remote: {
			owner: options.remote.owner,
			repository: options.remote.repository,
			branch: options.remote.branch ?? DEFAULT_REMOTE_BRANCH
		},
		canPush: rights.canPush,
		rightsNotice: rights.canPush || options.token === null ? '' : noPushMessage(options.remote)
	};
}

const credentialMessage = (): string =>
	`GitHub didn't accept that token. It may be mistyped, expired or revoked. Create a new one ` +
	`and paste all of it.`;

const noRepositoryMessage = (remote: RemoteReference): string =>
	`This token can't find ${describeRemote(remote)}. Check the owner and the name, and that the ` +
	`token was given access to this repository. If you haven't created the repository yet, ` +
	`create it on GitHub first.`;

const noPublicRepositoryMessage = (remote: RemoteReference): string =>
	`There is no public repository at ${describeRemote(remote)}. Check the address. If the ` +
	`repository is private, sign in first.`;

const refusedMessage = (remote: RemoteReference, detail: string): string =>
	`GitHub refused to open ${describeRemote(remote)}: ${detail}.`;

const unreachableMessage = (remote: RemoteReference, cause: unknown): string =>
	`Couldn't reach GitHub to open ${describeRemote(remote)}: ${messageOf(cause)}. Check your ` +
	`connection and try again.`;

const noPushMessage = (remote: RemoteReference): string =>
	`This token can read ${describeRemote(remote)} but can't send to it. To send, use a token ` +
	`with Contents: Read and write, or ask the repository's owner for write access.`;

const noBranchYet = (remote: RemoteReference): string =>
	`${describeRemote(remote)} is still empty, so GitHub Pages can't be turned on yet. Sync once, ` +
	`then turn it on:`;

const pagesInstruction = (remote: RemoteReference): string =>
	`GitHub Pages isn't on yet for ${describeRemote(remote)}. Turn it on to finish setting up ` +
	`Share Links:`;

const pagesByHandMessage = (remote: RemoteReference): string =>
	`One more step: turn on GitHub Pages for ${describeRemote(remote)}.`;

const siteStillUpMessage = (remote: RemoteReference): string =>
	`GitHub didn't turn off the site for ${describeRemote(remote)}, so it may still be online. ` +
	`To turn it off yourself, open ${pagesSettingsUrl(remote)} and set Source to “None”. The ` +
	`site's files are removed from the repository on your next sync.`;

export const withdrawalNotRecordedMessage = (remote: RemoteReference): string =>
	`This browser couldn't save that Share Links are off for ${describeRemote(remote)}, so your ` +
	`next sync would put the site back. Check that this site is allowed to store data, then turn ` +
	`off Share Links again.`;

export const shareLinksWithdrawalMessage = (remote: RemoteReference): string =>
	`Turning off Share Links takes the site for ${describeRemote(remote)} down on your next sync. ` +
	`Every link you've shared stops working, though caches may serve it for a while, and anything ` +
	`people already downloaded stays with them. Your own files aren't affected.`;
