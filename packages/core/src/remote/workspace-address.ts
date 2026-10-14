import type { FetchFn } from '../injection/store-image-fetch.js';
import { describeReset } from './github-api.js';
import {
	DEFAULT_REMOTE_BRANCH,
	describeRemote,
	isOwnerName,
	isRepositoryName
} from './remote-binding.js';
import { RemoteTreeRefusedError, readRemoteTree } from './remote-tree.js';
import { projectDirectories } from './synchronization-paths.js';

type AddressCandidate = {
	readonly owner: string;
	readonly repository: string;
	readonly why: string;
};

export type AddressResolution =
	| {
			readonly kind: 'resolved';
			readonly remote: { readonly owner: string; readonly repository: string };
			readonly why: string;
	  }
	| { readonly kind: 'refused'; readonly message: string };

const withoutScheme = (pasted: string): string =>
	pasted
		.trim()
		.replace(/^https?:\/\//i, '')
		.replace(/^www\./i, '');

export function workspaceAddressCandidates(pasted: string): readonly AddressCandidate[] {
	const trimmed = withoutScheme(pasted)
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '');
	if (trimmed === '') return [];

	const [host = '', ...rest] = trimmed.split('/');
	if (/^github\.com$/i.test(host)) return repositoryNamed(rest);
	const pages = /^(.+)\.github\.io$/i.exec(host);
	if (pages !== null) return publishedSite(pages[1] ?? '', rest);

	if (host.includes('.')) return [];
	return repositoryNamed([host, ...rest]);
}

function repositoryNamed(segments: readonly string[]): readonly AddressCandidate[] {
	if (segments.length !== 2) return [];
	const [owner = '', repository = ''] = segments;
	if (!isOwnerName(owner) || !isRepositoryName(repository)) return [];
	return [{ owner, repository, why: `It's the repository in the address you pasted.` }];
}

function publishedSite(owner: string, rest: readonly string[]): readonly AddressCandidate[] {
	if (!isOwnerName(owner)) return [];
	const userSite = `${owner}.github.io`;
	const segment = rest[0];
	const candidates: AddressCandidate[] = [];
	if (segment !== undefined && segment !== '' && segment !== userSite) {
		if (!isRepositoryName(segment)) return [];
		candidates.push({
			owner,
			repository: segment,
			why:
				`A site at ${userSite}/${segment} usually comes from the repository ` +
				`${owner}/${segment}.`
		});
	}
	candidates.push({
		owner,
		repository: userSite,
		why:
			candidates.length === 0
				? `The site ${userSite} comes from the repository ${owner}/${userSite}.`
				: `It could also be a folder called “${segment ?? ''}” in ${owner}'s main site, ` +
					`${owner}/${userSite}.`
	});
	return candidates;
}

export async function resolveWorkspaceAddress(
	pasted: string,
	fetchFn?: FetchFn
): Promise<AddressResolution> {
	const candidates = workspaceAddressCandidates(pasted);
	if (candidates.length === 0) return { kind: 'refused', message: notAnAddressMessage(pasted) };
	const named = candidates.length === 1;

	for (const candidate of candidates) {
		const remote = { ...candidate, branch: DEFAULT_REMOTE_BRANCH };
		let paths: readonly string[];
		try {
			paths = (await readRemoteTree(remote, fetchFn)).map((blob) => blob.path);
		} catch (cause) {
			if (named && cause instanceof RemoteTreeRefusedError && cause.refusal === 'empty') {
				return { kind: 'resolved', remote: candidate, why: candidate.why };
			}
			const stop = stopsTheProbe(candidate, cause);
			if (stop !== null) return { kind: 'refused', message: stop };
			continue;
		}
		if (named || projectDirectories(paths).size > 0) {
			return { kind: 'resolved', remote: candidate, why: candidate.why };
		}
	}
	return { kind: 'refused', message: noWorkspaceMessage(candidates) };
}

function stopsTheProbe(candidate: AddressCandidate, cause: unknown): string | null {
	const name = describeRemote(candidate);
	if (!(cause instanceof RemoteTreeRefusedError)) {
		return `Couldn't reach GitHub to read ${name}: ${String(cause)}.`;
	}
	switch (cause.refusal) {
		case 'no-repository':
		case 'not-public':
		case 'empty':
			return null;
		case 'rate-limited':
			return rateLimitedMessage(name, cause.resetAt);
		case 'truncated':
			return (
				`GitHub listed only the first ${cause.listed} files in ${name}, so Ballastella can't ` +
				`tell whether it's the repository you meant. Ask its owner for the address in ` +
				`owner/repository form.`
			);
		case 'unreachable':
			return (
				`Couldn't reach GitHub to read ${name}: ${cause.detail}. Check your connection and ` +
				`try again.`
			);
		case 'refused':
			return `GitHub refused to list ${name}: ${cause.detail}.`;
	}
}

function rateLimitedMessage(name: string, resetAt: Date | null): string {
	const at = describeReset(resetAt);
	return (
		`GitHub's hourly limit for reading without signing in is used up, so ${name} couldn't be ` +
		`read. On a shared network, such as a university or a classroom, everyone's reads count ` +
		`towards the same limit. ` +
		`${at === '' ? 'Wait for the limit to reset and try again' : `Try again after ${at}`}.`
	);
}

function notAnAddressMessage(pasted: string): string {
	const shown = pasted.trim();
	const [host = ''] = withoutScheme(pasted).split('/');
	return host.includes('.')
		? `“${shown}” is a site with its own domain, so Ballastella can't tell which GitHub ` +
				`repository it comes from. Paste the GitHub address instead: owner/repository, or ` +
				`https://github.com/owner/repository.`
		: `“${shown}” isn't an address Ballastella can open. Use owner/repository, ` +
				`https://github.com/owner/repository, or a github.io site address.`;
}

function noWorkspaceMessage(candidates: readonly AddressCandidate[]): string {
	const names = candidates.map(describeRemote).join(' or ');
	return (
		`Couldn't find Ballastella work at ${names}. The repository may be private, or may not ` +
		`hold a Workspace. Check the address with whoever gave it to you.`
	);
}
