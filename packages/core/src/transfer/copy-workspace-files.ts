import { writeArrivedFile } from '../alignment/alignment-file.js';
import { assertNotReviewing, readReviewMark } from '../project/review-workspace.js';
import type { EnumerableReadOnlyProjectStore, ProjectStore } from '../store/project-store.js';
import type { TransferProgressListener } from './transfer.js';

export async function copyWorkspaceFiles(options: {
	readonly from: EnumerableReadOnlyProjectStore;
	readonly to: ProjectStore;
	readonly workspaceName: string;
	readonly onProgress?: TransferProgressListener;
}): Promise<{ readonly files: number }> {
	const { from, to, workspaceName, onProgress } = options;
	assertNotReviewing(workspaceName, await readReviewMark(from), 'moved into a folder');

	if ((await to.list('')).length > 0) {
		throw new Error(
			`That folder already has files in it, so “${workspaceName}” wasn't moved there. Choose an ` +
				`empty folder; a new one is fine.`
		);
	}

	const paths = await from.list('');
	const sizes = await Promise.all(paths.map((path) => from.size(path)));
	const totalBytes = sizes.reduce((sum, size) => sum + size, 0);
	let files = 0;
	let bytes = 0;
	const report = (path: string | null): void =>
		onProgress?.({ files, totalFiles: paths.length, bytes, totalBytes, path });

	report(null);
	for (const path of paths) {
		const content = await from.read(path);
		await writeArrivedFile(to, path, content);
		files += 1;
		bytes += content.length;
		report(path);
	}
	report(null);

	return { files };
}
