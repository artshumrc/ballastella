import { assertNotReviewing, readReviewMark } from '../project/review-workspace.js';
import { toWorkspaceName } from '../store/opfs-workspaces.js';
import type { ProjectStore } from '../store/project-store.js';
import { BACKUP_DISPLAY_NAME_RECORD, packTar, type PackedArchive } from './archive.js';
import type { TransferProgressListener } from './transfer.js';
import { isViewerFile } from './viewer-files.js';

export interface WorkspaceBackup extends PackedArchive {
	readonly fileName: string;
	readonly workspaceName: string;
	readonly displayName: string;
}

export async function exportWorkspaceTar(
	store: ProjectStore,
	displayName: string,
	options: { readonly onProgress?: TransferProgressListener } = {}
): Promise<WorkspaceBackup> {
	assertNotReviewing(displayName, await readReviewMark(store), 'backed up');
	const directoryName = toWorkspaceName(displayName);
	const files = (await store.list(''))
		.filter((path) => !isViewerFile(path))
		.map((path) => ({ name: `${directoryName}/${path}`, path }));

	return {
		fileName: `${directoryName}.tar`,
		workspaceName: directoryName,
		displayName,
		...(await packTar(store, files, options.onProgress, {
			name: `${directoryName}/`,
			...(displayName === directoryName
				? {}
				: { pax: { [BACKUP_DISPLAY_NAME_RECORD]: displayName } })
		}))
	};
}
