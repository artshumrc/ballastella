import { MemoryProjectStore } from './store/memory-project-store.js';
import type { Bytes, ProjectStore } from './store/project-store.js';

export const encode = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;
export const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export async function seeded(files: Record<string, string | Bytes>): Promise<MemoryProjectStore> {
	const store = new MemoryProjectStore();
	for (const [path, content] of Object.entries(files)) {
		await store.write(path, typeof content === 'string' ? encode(content) : content);
	}
	return store;
}

export async function snapshot(
	store: Pick<ProjectStore, 'list' | 'read'>,
	prefix = ''
): Promise<Record<string, string>> {
	const held: Record<string, string> = {};
	for (const path of await store.list(prefix)) held[path] = decode(await store.read(path));
	return held;
}

export async function collect(stream: ReadableStream<Uint8Array>): Promise<Bytes> {
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
	new Blob([bytes as BlobPart]).stream();

export async function rejection<E extends Error>(
	ErrorClass: abstract new (...args: never[]) => E,
	run: Promise<unknown>
): Promise<E> {
	try {
		await run;
	} catch (cause) {
		if (cause instanceof ErrorClass) return cause;
		throw cause;
	}
	throw new Error(`expected a ${ErrorClass.name}, and nothing was thrown`);
}
