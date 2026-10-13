import type { MetadataStorage } from './synchronization-metadata.js';

export class FakeMetadataStorage implements MetadataStorage {
	readonly #records = new Map<string, unknown>();

	async get(key: string): Promise<unknown> {
		return this.#records.get(key) ?? null;
	}

	async put(key: string, value: unknown): Promise<void> {
		this.#records.set(key, structuredClone(value));
	}

	async delete(key: string): Promise<void> {
		this.#records.delete(key);
	}
}
