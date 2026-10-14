import { writeArrivedFile } from '../alignment/alignment-file.js';
import { PROJECT_FILE_NAME } from '../project/project-file.js';
import { foldName } from '../project/workspace.js';
import type { EstimateStorage } from '../store/persistent-storage.js';
import {
	InvalidPathError,
	PathNotFoundError,
	assertStorePath,
	serialiseJson,
	type ProjectStore,
	type ReadOnlyProjectStore,
	type StorePath
} from '../store/project-store.js';
import {
	isStorePath,
	readTransactionMark,
	type TransactionHeader
} from '../store/transaction-mark.js';
import type { ClosurePath, ProjectImportSource } from './project-import-source.js';
import { storageShortfall } from './transfer.js';

export const IMPORT_TRANSACTION_PATH: StorePath = 'import.json';
export const IMPORT_TRANSACTION_FORMAT_VERSION = 1;

export interface ImportTransaction extends TransactionHeader {
	/** Written last and deleted first. */
	readonly project: StorePath;
	readonly paths: readonly StorePath[];
}

export class ImportRefusedError extends Error {
	override readonly name = 'ImportRefusedError';
}

function parseImportTransaction(
	{ paths, project }: Record<string, unknown>,
	header: TransactionHeader
): ImportTransaction | null {
	if (!isStorePath(project) || !Array.isArray(paths) || !paths.every(isStorePath)) return null;
	return { ...header, project, paths };
}

export const readImportTransaction = (store: ReadOnlyProjectStore) =>
	readTransactionMark(store, IMPORT_TRANSACTION_PATH, parseImportTransaction);

export async function commitProjectImport(
	store: ProjectStore,
	source: ProjectImportSource,
	destinations: ReadonlyMap<ClosurePath, StorePath>,
	options: {
		readonly estimateStorage?: EstimateStorage;
		readonly now?: () => Date;
		readonly transaction?: () => string;
	} = {}
): Promise<void> {
	if ((await readImportTransaction(store)) !== null) {
		throw new ImportRefusedError(
			"An earlier import into this Workspace hasn't finished, so another can't start yet. " +
				'Reopen the Workspace and try again.'
		);
	}

	const plan = validatePlan(source, destinations);
	await assertDestinationsFree(store, plan.paths);

	const now = options.now ?? (() => new Date());
	const marker: ImportTransaction = {
		formatVersion: IMPORT_TRANSACTION_FORMAT_VERSION,
		transaction: options.transaction?.() ?? crypto.randomUUID(),
		state: 'writing',
		project: plan.project,
		paths: plan.paths,
		startedAt: now().toISOString()
	};

	const committed = serialiseJson({ ...marker, state: 'committed' });
	const required = source.totalBytes + 2 * committed.byteLength;
	const short = await storageShortfall(required, options.estimateStorage);
	if (short !== null) {
		throw new ImportRefusedError(
			`This Project ${short} Delete a Project or Workspace you no longer need, or free up ` +
				`space on this device, and try again.`
		);
	}

	await store.write(IMPORT_TRANSACTION_PATH, serialiseJson(marker));
	try {
		for await (const file of source.files()) {
			if (file.path === PROJECT_FILE_NAME) continue;
			const destination = destinations.get(file.path) as StorePath;
			if ((await writeArrivedFile(store, destination, file.bytes)) === 'declined') {
				throw new Error(`${destination} already held an Alignment, which preflight ruled out`);
			}
		}
		await store.write(plan.project, source.projectFileBytes);
		await store.write(IMPORT_TRANSACTION_PATH, committed);
	} catch (cause) {
		try {
			await discardImportTransaction(store, marker);
		} catch (residue) {
			throw new ImportRefusedError(
				"The import failed and its partial files couldn't be removed, so this Workspace won't " +
					'open until they are. Reopen it to finish clearing them up.',
				{ cause: residue }
			);
		}
		throw cause;
	}

	try {
		await clearImportTransaction(store);
	} catch (cause) {
		throw new ImportRefusedError(
			"The Project was imported, but the import's record couldn't be cleared. Nothing has been " +
				'lost: reopen the Workspace and the Project will be there.',
			{ cause }
		);
	}
}

export async function discardImportTransaction(
	store: ProjectStore,
	transaction: ImportTransaction
): Promise<void> {
	await store.delete(transaction.project);
	for (const path of transaction.paths) {
		if (path !== transaction.project) await store.delete(path);
	}
	await clearImportTransaction(store);
}

export async function clearImportTransaction(store: ProjectStore): Promise<void> {
	await store.delete(IMPORT_TRANSACTION_PATH);
}

function validatePlan(
	source: ProjectImportSource,
	destinations: ReadonlyMap<ClosurePath, StorePath>
): { readonly project: StorePath; readonly paths: readonly StorePath[] } {
	const refuse = (message: string): never => {
		throw new ImportRefusedError(`${message} Nothing was added to your Workspace.`);
	};
	const paths: StorePath[] = [];
	const folded = new Map<string, StorePath>();

	for (const closure of source.paths) {
		const destination = destinations.get(closure);
		if (destination === undefined) {
			return refuse(
				`The import has no destination for “${closure}”, so the Project would be incomplete.`
			);
		}
		try {
			assertStorePath(destination);
		} catch (cause) {
			if (!(cause instanceof InvalidPathError)) throw cause;
			refuse(
				`The import would put “${closure}” at “${destination}”, which isn't a valid path in ` +
					`this Workspace: ${cause.message}.`
			);
		}
		if (destination === IMPORT_TRANSACTION_PATH) {
			refuse(
				`The import would put “${closure}” at “${destination}”, a name this Workspace ` +
					'reserves for tracking imports.'
			);
		}
		const key = foldName(destination);
		const taken = folded.get(key);
		if (taken !== undefined) {
			refuse(
				`The import would put two files at “${destination}”${
					taken === destination ? '' : ` and “${taken}”, which are the same file on this computer`
				}, so one would overwrite the other.`
			);
		}
		folded.set(key, destination);
		paths.push(destination);
	}

	if (destinations.size !== paths.length) {
		refuse("The import would write files the Project doesn't have.");
	}
	const project = destinations.get(PROJECT_FILE_NAME);
	if (project === undefined) {
		return refuse(`The import has no destination for ${PROJECT_FILE_NAME}.`);
	}
	return { project, paths: [...paths].sort() };
}

async function assertDestinationsFree(
	store: ProjectStore,
	destinations: readonly StorePath[]
): Promise<void> {
	const existing = new Map<string, StorePath>();
	for (const path of await store.list('')) existing.set(foldName(path), path);

	for (const destination of destinations) {
		const held = existing.get(foldName(destination));
		if (held === undefined) continue;
		throw new ImportRefusedError(
			`This Workspace already holds “${held}”, and the import would write “${destination}” ` +
				`there. Nothing was added to your Workspace.`
		);
	}
}

export class ImportRecoveryFailedError extends Error {
	override readonly name = 'ImportRecoveryFailedError';
}

export async function recoverProjectImport(store: ProjectStore): Promise<void> {
	const mark = await readImportTransaction(store);
	if (mark === null) return;
	if (mark.state === 'unreadable') {
		throw new ImportRecoveryFailedError(
			"This Workspace has an unreadable record of an import, so Ballastella can't tell whether " +
				"the Project arrived and won't open the Workspace yet. Reload the page to try again. " +
				'Nothing has been lost.'
		);
	}
	if (mark.state === 'writing') {
		try {
			await store.reclaimAbandonedWrites('');
			await discardImportTransaction(store, mark);
		} catch (cause) {
			throw new ImportRecoveryFailedError(
				"An import didn't finish, and its partial files couldn't be removed, so this Workspace " +
					"won't open yet. Reload the page to try again. Your own work hasn't been touched.",
				{ cause }
			);
		}
		return;
	}

	let missing = 0;
	for (const path of mark.paths) {
		try {
			await store.size(path);
		} catch (cause) {
			if (!(cause instanceof PathNotFoundError)) {
				throw new ImportRecoveryFailedError(
					"An import finished, but Ballastella can't reach this Workspace to check the Project " +
						"is complete, so it won't open yet. Reload the page to try again.",
					{ cause }
				);
			}
			missing += 1;
		}
	}
	if (missing > 0) {
		throw new ImportRecoveryFailedError(
			`An import was recorded as finished, but ${
				missing === 1 ? 'one of the Project’s files is' : `${missing} of the Project’s files are`
			} missing, so this Workspace won't open. Nothing has been removed. Reload the page to try ` +
				'again. If this keeps happening, restore a Backup of this Workspace.'
		);
	}

	try {
		await clearImportTransaction(store);
	} catch (cause) {
		throw new ImportRecoveryFailedError(
			"An import finished, but its record couldn't be cleared, so this Workspace won't open " +
				'yet. Nothing has been lost; the Project is there. Reload the page to try again.',
			{ cause }
		);
	}
}
