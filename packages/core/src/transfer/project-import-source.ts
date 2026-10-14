import { alignmentPath } from '../alignment/alignment.js';
import { imageDirectory, imageInfoPath } from '../project/image-files.js';
import { layerReferences, type Layer } from '../project/layer.js';
import {
	PROJECT_FILE_NAME,
	ProjectFormatTooNewError,
	parseProjectFile,
	projectFilePath,
	type ProjectFile
} from '../project/project-file.js';
import {
	describeReviewSubject,
	type ReviewMark,
	type ReviewOrigin
} from '../project/review-workspace.js';
import { hoistedImageId } from '../project/workspace.js';
import { imageDescriptionPaths } from '../remote-iiif/referenced-image.js';
import {
	PathNotFoundError,
	messageOf,
	readIfPresent,
	type Bytes,
	type EnumerableReadOnlyProjectStore,
	type ProjectStore
} from '../store/project-store.js';
import { unsafeArchivePathReason } from './archive.js';
import { isViewerFile } from './viewer-files.js';

export type ClosurePath = string;

export type ProjectImportOrigin =
	| {
			readonly kind: 'github';
			readonly owner: string;
			readonly repository: string;
			readonly branch: string;
			readonly directory: string;
			readonly commit: string;
			readonly projectName: string;
	  }
	| {
			readonly kind: 'review';
			readonly projectName: string;
			readonly directory: string;
	  };

export const isSharedClosurePath = (path: ClosurePath): boolean => hoistedImageId(path) !== null;

export interface ClosureFile {
	readonly path: ClosurePath;
	readonly bytes: Bytes;
}

export interface ProjectImportSource {
	readonly origin: ProjectImportOrigin;
	readonly project: ProjectFile;
	readonly projectFileBytes: Bytes;
	readonly paths: readonly ClosurePath[];
	readonly totalBytes: number;
	files(): AsyncIterable<ClosureFile>;
}

export class ImportSourceRefusedError extends Error {
	override readonly name = 'ImportSourceRefusedError';
	constructor(message: string) {
		super(message);
	}
}

export interface OfferedFile {
	readonly path: string;
	readonly bytes: number;
}

interface UnmetClosureReference {
	readonly reference: ClosurePath;
	readonly layer: string;
}

export function parseImportedProjectFile(bytes: Bytes): ProjectFile {
	try {
		return parseProjectFile(bytes, 'Nothing was added to your Workspace.');
	} catch (cause) {
		if (cause instanceof ProjectFormatTooNewError) throw cause;
		throw new ImportSourceRefusedError(
			`This Project's ${PROJECT_FILE_NAME} couldn't be read: ` +
				`${messageOf(cause).replace(/\.$/, '')}.`
		);
	}
}

export async function projectClosureFiles(
	store: EnumerableReadOnlyProjectStore,
	directory: string,
	layers: readonly Layer[]
): Promise<string[]> {
	const files = [...(await store.list(`${directory}/`))];
	const imageIds = new Set(
		layers.flatMap((layer) => (layer.kind === 'map' && layer.imageId !== '' ? [layer.imageId] : []))
	);
	for (const imageId of imageIds) {
		files.push(...(await store.list(`${imageDirectory(imageId)}/`)));
		if ((await sizeIfPresent(store, alignmentPath(imageId))) !== null) {
			files.push(alignmentPath(imageId));
		}
	}
	return files;
}

async function sizeIfPresent(
	store: EnumerableReadOnlyProjectStore,
	path: string
): Promise<number | null> {
	try {
		return await store.size(path);
	} catch (cause) {
		if (cause instanceof PathNotFoundError) return null;
		throw cause;
	}
}

export function gatherProjectClosure(
	project: ProjectFile,
	offered: Iterable<OfferedFile>
): { readonly paths: readonly ClosurePath[]; readonly unmet: readonly UnmetClosureReference[] } {
	const own = new Set<string>();
	const byImage = new Map<string, string[]>();
	const alignments = new Map<string, string>();

	for (const { path } of offered) {
		const shared = hoistedImageId(path);
		if (shared === null) {
			if (!isViewerFile(path)) own.add(path);
		} else if (path === alignmentPath(shared)) {
			alignments.set(shared, path);
		} else {
			const held = byImage.get(shared);
			if (held === undefined) byImage.set(shared, [path]);
			else held.push(path);
		}
	}

	const paths = new Set<ClosurePath>();
	if (own.has(PROJECT_FILE_NAME)) paths.add(PROJECT_FILE_NAME);
	const unmet: UnmetClosureReference[] = [];
	const taken = new Set<string>();

	for (const layer of project.layers) {
		const named = layer.name || layer.id;
		for (const reference of layerReferences(layer)) {
			if (reference === '') continue;
			if (own.has(reference)) paths.add(reference);
			else unmet.push({ reference, layer: named });
		}

		if (layer.kind !== 'map' || layer.imageId === '' || taken.has(layer.imageId)) continue;
		const directory = imageDirectory(layer.imageId);
		const files = byImage.get(layer.imageId) ?? [];
		if (files.length === 0) {
			unmet.push({ reference: `${directory}/`, layer: named });
			continue;
		}
		if (!imageDescriptionPaths(layer.imageId).some((path) => files.includes(path))) {
			unmet.push({ reference: imageInfoPath(layer.imageId), layer: named });
			continue;
		}
		taken.add(layer.imageId);
		for (const path of files) paths.add(path);
		const alignment = alignments.get(layer.imageId);
		if (alignment !== undefined) paths.add(alignment);
	}

	return { paths: [...paths].sort(), unmet };
}

export function createProjectImportSource(input: {
	readonly origin: ProjectImportOrigin;
	readonly project: ProjectFile;
	readonly projectFileBytes: Bytes;
	readonly offered: readonly OfferedFile[];
	readonly files: (paths: readonly ClosurePath[]) => AsyncIterable<ClosureFile>;
}): ProjectImportSource {
	const declared = new Map<string, number>();
	for (const offer of input.offered) {
		if (unsafeArchivePathReason(offer.path, 'Project') !== null) {
			throw new ImportSourceRefusedError(
				`This source has an entry that would leave the Project's folder: “${offer.path}”.`
			);
		}
		if (declared.has(offer.path)) {
			throw new ImportSourceRefusedError(
				`This source has “${offer.path}” more than once, so Ballastella can't tell which copy ` +
					`belongs to the Project.`
			);
		}
		declared.set(offer.path, offer.bytes);
	}

	const { paths, unmet } = gatherProjectClosure(input.project, input.offered);
	const [first] = unmet;
	if (first !== undefined) {
		const rest =
			unmet.length === 1
				? ''
				: ` ${unmet.length - 1} other ${unmet.length === 2 ? 'file is' : 'files are'} ` +
					`missing too: ${unmet
						.slice(1)
						.map((one) => `“${one.reference}”`)
						.join(', ')}.`;
		throw new ImportSourceRefusedError(
			`This Project needs “${first.reference}” for the Layer “${first.layer}”, but the source ` +
				`doesn't have it.${rest}`
		);
	}
	if (!paths.includes(PROJECT_FILE_NAME)) {
		throw new ImportSourceRefusedError(
			`This source has no ${PROJECT_FILE_NAME} for the Project it names.`
		);
	}

	return {
		origin: input.origin,
		project: input.project,
		projectFileBytes: input.projectFileBytes,
		paths,
		totalBytes: paths.reduce((sum, path) => sum + (declared.get(path) ?? 0), 0),
		files: () => deliver(input.files(paths), paths)
	};
}

async function* deliver(
	source: AsyncIterable<ClosureFile>,
	paths: readonly ClosurePath[]
): AsyncIterable<ClosureFile> {
	const outstanding = new Set(paths);
	for await (const file of source) {
		if (outstanding.delete(file.path)) yield file;
	}
	const first = [...outstanding].sort()[0];
	if (first === undefined) return;
	throw new ImportSourceRefusedError(
		`This source listed “${first}” but didn't provide it, so the Project would be incomplete. ${
			outstanding.size === 1 ? 'That file' : `${outstanding.size} of its files`
		} couldn't be read.`
	);
}

export async function readReviewWorkspaceSource(options: {
	readonly store: EnumerableReadOnlyProjectStore;
	readonly mark: ReviewMark;
}): Promise<ProjectImportSource> {
	const { store, mark } = options;
	const directory = mark.directory;
	if (directory === '') {
		throw new ImportSourceRefusedError(
			`This review copy doesn't record which Project it holds. It was interrupted before it was ` +
				`complete.`
		);
	}

	const projectFileBytes = await readIfPresent(store, projectFilePath(directory));
	if (projectFileBytes === null) {
		throw new ImportSourceRefusedError(
			`This review copy has no ${PROJECT_FILE_NAME} for “${directory}”.`
		);
	}
	const project = parseImportedProjectFile(projectFileBytes);
	const prefix = `${directory}/`;
	const offered: OfferedFile[] = [];
	for (const path of await projectClosureFiles(store, directory, project.layers)) {
		const bytes = await sizeIfPresent(store, path);
		if (bytes === null) continue;
		offered.push({ path: path.startsWith(prefix) ? path.slice(prefix.length) : path, bytes });
	}

	return createProjectImportSource({
		origin: { kind: 'review', projectName: mark.project || project.name, directory },
		project,
		projectFileBytes,
		offered,
		files: async function* (paths) {
			for (const path of paths) {
				const bytes = await readIfPresent(store, isSharedClosurePath(path) ? path : prefix + path);
				if (bytes !== null) yield { path, bytes };
			}
		}
	});
}

export interface ReviewDestination {
	readonly name: string;
	readonly store: ProjectStore;
	readonly origin: ReviewOrigin | null;
	discard(): Promise<void>;
}

export type OpenReviewDestination = (preferredName: string) => Promise<ReviewDestination>;

export class ReviewDestinationUnavailableError extends Error {
	override readonly name = 'ReviewDestinationUnavailableError';
	constructor(message: string) {
		super(`${message} Nothing was imported, and the review copy is still here.`);
	}
}

export function reviewImportOrigin(mark: ReviewMark): ReviewOrigin {
	if (mark.origin !== null) return mark.origin;
	throw new ReviewDestinationUnavailableError(
		`This review copy doesn't record which of your Workspaces it was opened from, so Ballastella ` +
			`can't tell where to import ${describeReviewSubject(mark)}. Go back to your own Workspace ` +
			`and import the file or link from there.`
	);
}

export function refuseReviewDestination(
	origin: ReviewOrigin,
	refusal: 'gone' | 'unreachable' | 'permission-denied'
): never {
	const named = origin.backing === 'folder' ? `the folder “${origin.name}”` : `“${origin.name}”`;
	const because = {
		gone: `but ${named} no longer exists. It may have been deleted or replaced.`,
		unreachable: `but ${named} can't be reached from this browser right now.`,
		'permission-denied': `but Ballastella doesn't have permission to write there.`
	};
	throw new ReviewDestinationUnavailableError(
		`This review copy was opened from ${named}, ${because[refusal]}`
	);
}

export const reviewCopyStillHere = (reviewWorkspaceName: string, projectName: string): string =>
	`“${projectName}” was imported into your Workspace, but the review copy ` +
	`“${reviewWorkspaceName}” couldn't be discarded. Open it from your list of Workspaces and ` +
	`discard it from the banner.`;
