import { PathNotFoundError, type Bytes, type StorePath } from './project-store.js';
import { TempFileWriteStore } from './temp-file-write-store.js';

export class MemoryProjectStore extends TempFileWriteStore {
	readonly #files = new Map<StorePath, Bytes>();
	#unreachable: Error | undefined;
	#writes = 0;
	#failAt: { readonly at: number; readonly step: 'bytes' | 'rename' } | undefined;

	snapshot(): ReadonlyMap<StorePath, Bytes> {
		return new Map([...this.#files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
	}

	failNextWrite(step: 'bytes' | 'rename'): void {
		this.failWriteAt(1, step);
	}

	failWriteAt(nth: number, step: 'bytes' | 'rename'): void {
		this.#failAt = { at: this.#writes + nth, step };
	}

	becomeUnreachable(cause: Error = new Error('Workspace not reachable')): void {
		this.#unreachable = cause;
	}

	plant(path: StorePath, bytes: Bytes): void {
		this.#files.set(path, bytes.slice());
	}

	protected async readBytes(path: StorePath): Promise<Bytes> {
		return this.#held(path).slice();
	}

	protected async writeBytes(path: StorePath, bytes: Bytes): Promise<void> {
		this.#assertReachable();
		this.#writes += 1;
		this.#failIfArmed('bytes');
		this.#files.set(path, bytes.slice());
	}

	protected async renameTempFile(from: StorePath, to: StorePath): Promise<void> {
		this.#assertReachable();
		this.#failIfArmed('rename');
		this.#files.set(to, this.#held(from));
		this.#files.delete(from);
	}

	protected async listPaths(prefix: string): Promise<StorePath[]> {
		this.#assertReachable();
		return [...this.#files.keys()].filter((path) => path.startsWith(prefix));
	}

	protected async deletePath(path: StorePath): Promise<void> {
		this.#assertReachable();
		this.#files.delete(path);
	}

	protected async byteLength(path: StorePath): Promise<number> {
		return this.#held(path).byteLength;
	}

	#held(path: StorePath): Bytes {
		this.#assertReachable();
		const bytes = this.#files.get(path);
		if (!bytes) throw new PathNotFoundError(path);
		return bytes;
	}

	#assertReachable(): void {
		if (this.#unreachable) throw this.#unreachable;
	}

	#failIfArmed(step: 'bytes' | 'rename'): void {
		const armed = this.#failAt;
		if (armed === undefined || armed.step !== step || armed.at !== this.#writes) return;
		this.#failAt = undefined;
		throw new Error(`storage went away while write ${armed.at} was at the ${step} step`);
	}
}
