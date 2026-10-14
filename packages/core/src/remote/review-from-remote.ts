import { writeArrivedFile } from '../alignment/alignment-file.js';
import { alignmentPath } from '../alignment/alignment.js';
import type { FetchFn } from '../injection/store-image-fetch.js';
import { IMAGE_DIRECTORY, imageDirectory, imageInfoPath } from '../project/image-files.js';
import { parseProjectFile, projectFilePath, type ProjectFile } from '../project/project-file.js';
import { REVIEW_MARK_FORMAT_VERSION, REVIEW_MARK_PATH } from '../project/review-workspace.js';
import { imageDescriptionPaths } from '../remote-iiif/referenced-image.js';
import { messageOf, serialiseJson, type StorePath } from '../store/project-store.js';
import { layerReferences } from '../project/layer.js';
import type {
	OpenReviewDestination,
	ReviewDestination
} from '../transfer/project-import-source.js';
import type { EstimateStorage } from '../store/persistent-storage.js';
import { storageShortfall, type TransferProgressListener } from '../transfer/transfer.js';
import { isViewerFile } from '../transfer/viewer-files.js';
import { describeReset, verifiedReader } from './github-api.js';
import { projectDirectories } from './synchronization-paths.js';
import {
	RemoteTreeRefusedError,
	readRemoteHeadCommit,
	readRemoteTree,
	type RemoteBlob
} from './remote-tree.js';
import { DEFAULT_REMOTE_BRANCH, describeRemote, type RemoteReference } from './remote-binding.js';

export type ReviewReference = RemoteReference & {
	readonly project: string;
};

export class ReviewRefusedError extends Error {
	override readonly name = 'ReviewRefusedError';
	constructor(message: string) {
		super(message);
	}
}

interface UnmetReference {
	readonly reference: string;
	readonly layer: string;
	readonly kind: 'image' | 'annotation';
}

export interface ReviewedProject {
	readonly workspaceName: string;
	readonly totalFiles: number;
	readonly notice: string;
}

type ReviewEntry = RemoteBlob & { readonly path: StorePath };

export async function reviewFromRemote(
	open: OpenReviewDestination,
	options: {
		readonly remote: ReviewReference;
		readonly fetch?: FetchFn;
		readonly onProgress?: TransferProgressListener;
		readonly estimateStorage?: EstimateStorage;
	}
): Promise<ReviewedProject> {
	const branch = options.remote.branch ?? DEFAULT_REMOTE_BRANCH;
	const remote = { ...options.remote, branch };
	const blobs = await readReviewTree(remote, options.fetch);
	const { directory, manifest: manifestEntry } = findProject(remote, blobs);

	const read = verifiedReader(remote, branch, options.fetch, {
		missing: (path, cause) => new ReviewRefusedError(missingFileMessage(remote, path, cause)),
		corrupt: (path) => new ReviewRefusedError(corruptFileMessage(remote, path))
	});

	const manifestBytes = await read(manifestEntry.path, manifestEntry.sha);
	const project = parseProjectFile(manifestBytes, 'Nothing has been opened.');

	const { wanted, unmet } = gather(blobs, directory, project);
	const totalBytes = wanted.reduce((sum, entry) => sum + entry.bytes, 0) + manifestEntry.bytes;
	await assertRoomToReview(totalBytes, options.estimateStorage);

	let destination: ReviewDestination | null = null;
	try {
		destination = await open(remote.repository);
		const store = destination.store;
		await store.write(
			REVIEW_MARK_PATH,
			serialiseJson({
				formatVersion: REVIEW_MARK_FORMAT_VERSION,
				project: project.name || directory,
				directory,
				openedAt: new Date().toISOString(),
				origin: destination.origin
			})
		);

		let files = 0;
		let bytes = 0;
		const total = wanted.length + 1;
		const report = (path: string | null): void =>
			options.onProgress?.({ files, totalFiles: total, bytes, totalBytes, path });

		report(null);
		for (const entry of wanted) {
			const content = await read(entry.path, entry.sha);
			if ((await writeArrivedFile(store, entry.path, content)) === 'declined') {
				throw new ReviewRefusedError(declinedFileMessage(entry.path));
			}
			files += 1;
			bytes += content.byteLength;
			report(entry.path);
		}

		await store.write(projectFilePath(directory) as StorePath, manifestBytes);
		files += 1;
		bytes += manifestBytes.byteLength;
		report(null);

		return {
			workspaceName: destination.name,
			totalFiles: files,
			notice:
				`Opened “${project.name || directory}” from ${describeRemote(remote)} in a review copy ` +
				`called “${destination.name}”. Your own Workspaces aren't affected. Import the Project ` +
				`to keep it; discarding the review copy deletes everything in it.` +
				unmetSentence(unmet)
		};
	} catch (cause) {
		if (destination) await destination.discard().catch(() => undefined);
		throw cause;
	}
}

export const readReviewTree = (
	remote: Required<ReviewReference>,
	fetchFn: FetchFn | undefined
): Promise<readonly RemoteBlob[]> =>
	readRemoteTree(remote, fetchFn).catch((cause: unknown) => {
		throw reviewRefusalFor(cause, remote);
	});

export const readReviewHeadCommit = (
	remote: Required<ReviewReference>,
	fetchFn: FetchFn | undefined
): Promise<string> =>
	readRemoteHeadCommit(remote, fetchFn).catch((cause: unknown) => {
		throw reviewRefusalFor(cause, remote);
	});

function reviewRefusalFor(cause: unknown, remote: Required<ReviewReference>): ReviewRefusedError {
	if (!(cause instanceof RemoteTreeRefusedError)) {
		return new ReviewRefusedError(unreachableMessage(remote, cause));
	}
	switch (cause.refusal) {
		case 'no-repository':
			return new ReviewRefusedError(noRepositoryMessage(remote));
		case 'not-public':
			return new ReviewRefusedError(notPublicMessage(remote));
		case 'rate-limited':
			return new ReviewRefusedError(rateLimitedMessage(remote, cause.resetAt));
		case 'empty':
			return new ReviewRefusedError(emptyMessage(remote));
		case 'truncated':
			return new ReviewRefusedError(truncatedMessage(cause.listed, remote));
		case 'unreachable':
			return new ReviewRefusedError(unreachableMessage(remote, cause.detail));
		case 'refused':
			return new ReviewRefusedError(refusedMessage(remote, cause.detail));
	}
}

export function findProject(
	remote: Required<ReviewReference>,
	blobs: readonly RemoteBlob[]
): { directory: string; manifest: ReviewEntry } {
	const projects = projectDirectories(blobs.map((entry) => entry.path));
	const manifest = projects.has(remote.project)
		? blobs.find((entry) => entry.path === projectFilePath(remote.project))
		: undefined;
	if (manifest === undefined) {
		throw new ReviewRefusedError(noProjectMessage(remote, [...projects].sort()));
	}
	return { directory: remote.project, manifest: { ...manifest, path: manifest.path as StorePath } };
}

function gather(
	blobs: readonly RemoteBlob[],
	directory: string,
	project: ProjectFile
): { wanted: readonly ReviewEntry[]; unmet: readonly UnmetReference[] } {
	const prefix = `${directory}/`;
	const manifest = projectFilePath(directory);
	const wanted: ReviewEntry[] = [];
	const inProject = new Set<string>();
	const byImage = new Map<string, ReviewEntry[]>();
	const byPath = new Map<string, ReviewEntry>();

	for (const blob of blobs) {
		const entry: ReviewEntry = { ...blob, path: blob.path as StorePath };
		if (blob.path.startsWith(prefix)) {
			if (blob.path === manifest) continue;
			if (isViewerFile(blob.path.slice(prefix.length))) continue;
			inProject.add(blob.path);
			wanted.push(entry);
			continue;
		}
		const segments = blob.path.split('/');
		if (segments[0] === IMAGE_DIRECTORY && segments.length > 2) {
			const imageId = segments[1] ?? '';
			const held = byImage.get(imageId);
			if (held === undefined) byImage.set(imageId, [entry]);
			else held.push(entry);
			continue;
		}
		byPath.set(blob.path, entry);
	}

	const unmet: UnmetReference[] = [];
	const taken = new Set<string>();
	for (const layer of project.layers) {
		const named = layer.name || layer.id;
		for (const reference of layerReferences(layer)) {
			if (reference === '') continue;
			if (!inProject.has(`${prefix}${reference}`)) {
				unmet.push({ reference: `${prefix}${reference}`, layer: named, kind: 'annotation' });
			}
		}

		if (layer.kind !== 'map' || layer.imageId === '') continue;
		const files = byImage.get(layer.imageId) ?? [];
		const described = imageDescriptionPaths(layer.imageId);
		if (!files.some((entry) => described.includes(entry.path))) {
			unmet.push({
				reference:
					files.length === 0 ? `${imageDirectory(layer.imageId)}/` : imageInfoPath(layer.imageId),
				layer: named,
				kind: 'image'
			});
			continue;
		}
		if (taken.has(layer.imageId)) continue;
		taken.add(layer.imageId);
		wanted.push(...files);
		const alignment = byPath.get(alignmentPath(layer.imageId));
		if (alignment !== undefined) wanted.push(alignment);
	}

	return { wanted, unmet };
}

function unmetSentence(unmet: readonly UnmetReference[]): string {
	if (unmet.length === 0) return '';
	const describe = (one: UnmetReference): string => `“${one.layer}” (${one.reference})`;
	const images = unmet.filter((one) => one.kind === 'image');
	const annotations = unmet.filter((one) => one.kind === 'annotation');
	const said: string[] = [];
	if (images.length > 0) {
		said.push(
			`${images.length} ${images.length === 1 ? 'Layer uses a Map Image' : 'Layers use Map Images'} ` +
				`the repository doesn't have, so ${images.length === 1 ? 'it draws' : 'they draw'} nothing: ` +
				`${images.map(describe).join(', ')}`
		);
	}
	if (annotations.length > 0) {
		said.push(
			`${annotations.length} ${annotations.length === 1 ? 'Layer uses an Annotation file' : 'Layers use Annotation files'} ` +
				`the repository doesn't have: ${annotations.map(describe).join(', ')}`
		);
	}
	return ` This review copy is incomplete because the repository is missing some files: ${said.join('; ')}.`;
}

async function assertRoomToReview(
	needed: number,
	estimateStorage: EstimateStorage | undefined
): Promise<void> {
	const short = await storageShortfall(needed, estimateStorage);
	if (short === null) return;
	throw new ReviewRefusedError(
		`This Project ${short} Discard a review copy you've finished with, delete a Workspace you ` +
			`no longer need, or free up space on this device, and try again.`
	);
}

const noRepositoryMessage = (remote: RemoteReference): string =>
	`There's no public repository at ${describeRemote(remote)}. Check the address. If the ` +
	`repository is private, its owner needs to make it public before you can review it.`;

const notPublicMessage = (remote: RemoteReference): string =>
	`${describeRemote(remote)} is private. Review copies open without signing in, so they only ` +
	`work with public repositories. Ask its owner to make it public, or to send you a Project ` +
	`Bundle instead.`;

function rateLimitedMessage(remote: RemoteReference, resetAt: Date | null): string {
	const at = describeReset(resetAt);
	return (
		`GitHub's hourly limit for reading without signing in is used up, so ` +
		`${describeRemote(remote)} couldn't be read. On a shared network, such as a university or a ` +
		`classroom, everyone's reads count towards the same limit. ` +
		`${at === '' ? 'Wait for the limit to reset and try again' : `Try again after ${at}`}.`
	);
}

const emptyMessage = (remote: RemoteReference): string =>
	`${describeRemote(remote)} is empty. If someone told you their work is there, ask them to ` +
	`sync first.`;

function noProjectMessage(
	remote: RemoteReference & { readonly project: string },
	projects: readonly string[]
): string {
	const holds =
		projects.length === 0
			? `It has no Projects yet.`
			: `It has ${projects.length === 1 ? 'one Project' : `${projects.length} Projects`}: ` +
				`${projects.join(', ')}.`;
	return (
		`${describeRemote(remote)} has no Project in a folder called “${remote.project}”. ${holds} ` +
		`The folder name is the part of the link after the site's address, and can differ from the ` +
		`Project's name.`
	);
}

const truncatedMessage = (listed: number, remote: RemoteReference): string =>
	`GitHub listed only the first ${listed} files in ${describeRemote(remote)}, so a review copy ` +
	`would be missing parts of its Map Images. The repository needs fewer files before a Project ` +
	`in it can be reviewed.`;

function refusedMessage(remote: RemoteReference, detail: string): string {
	return `GitHub refused to list ${describeRemote(remote)}: ${detail}.`;
}

const missingFileMessage = (remote: RemoteReference, path: string, cause: unknown): string =>
	`${path} is listed in ${describeRemote(remote)} but couldn't be downloaded: ${messageOf(cause)}. ` +
	`It may have changed while the review copy was being made. Try opening it again.`;

const declinedFileMessage = (path: string): string =>
	`${path} couldn't be written into the review copy because something was already there. ` +
	`This shouldn't happen. Try opening it again.`;

const corruptFileMessage = (remote: RemoteReference, path: string): string =>
	`${path} from ${describeRemote(remote)} didn't match its expected contents, so the review ` +
	`stopped. A proxy or cache between you and GitHub may have changed it. Try opening it again.`;

const unreachableMessage = (remote: RemoteReference, cause: unknown): string =>
	`Couldn't reach GitHub to read ${describeRemote(remote)}: ${messageOf(cause)}. Check your ` +
	`connection and try again.`;
