import type { Page } from './test.js';

const readStoredFile = (page: Page, path: string): Promise<string | null> =>
	page.evaluate(async (path) => {
		const segments = path.split('/');
		for (let attempt = 0; attempt < 20; attempt += 1) {
			try {
				let directory = await workspaceRoot();
				for (const segment of segments.slice(0, -1)) {
					directory = await directory.getDirectoryHandle(segment);
				}
				const file = await directory.getFileHandle(segments.at(-1)!);
				return await (await file.getFile()).text();
			} catch {
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
		}
		return null;
	}, path);

export const readStoredJson = async <T>(page: Page, path: string): Promise<T | null> =>
	JSON.parse((await readStoredFile(page, path)) ?? 'null');

export const writeStoredFiles = (
	page: Page,
	files: Record<string, string | Uint8Array>
): Promise<void> =>
	page.evaluate(
		async (files) => {
			for (const [path, contents] of Object.entries(files)) {
				const segments = path.split('/');
				let directory = await workspaceRoot();
				for (const segment of segments.slice(0, -1)) {
					directory = await directory.getDirectoryHandle(segment, { create: true });
				}
				const file = await directory.getFileHandle(segments.at(-1)!, { create: true });
				const writable = await file.createWritable();
				await writable.write(typeof contents === 'string' ? contents : new Uint8Array(contents));
				await writable.close();
			}
		},
		Object.fromEntries(
			Object.entries(files).map(([path, contents]) => [
				path,
				typeof contents === 'string' ? contents : [...contents]
			])
		)
	);

export const storedPaths = (page: Page): Promise<string[]> =>
	page.evaluate(async () => {
		const paths: string[] = [];
		const walk = async (directory: FileSystemDirectoryHandle, prefix: string) => {
			for await (const [name, entry] of directory.entries()) {
				if (entry.kind === 'file') paths.push(`${prefix}${name}`);
				else await walk(entry as FileSystemDirectoryHandle, `${prefix}${name}/`);
			}
		};
		await walk(await navigator.storage.getDirectory(), '');
		return paths.sort();
	});
