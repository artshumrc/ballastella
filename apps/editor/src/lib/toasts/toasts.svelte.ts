import { untrack } from 'svelte';

export type ToastTone = 'info' | 'warning' | 'error';

interface Toast {
	id: number;
	key: string;
	text: string;
	tone: ToastTone;
	refusal: boolean;
}

class ToastStore {
	#items = $state<Toast[]>([]);
	#nextId = 1;

	get items(): readonly Toast[] {
		return this.#items;
	}

	post(message: Omit<Toast, 'id'>): void {
		untrack(() => {
			if (message.text === '') {
				this.#withdraw(message.key);
				return;
			}
			const standing = this.#items.find((item) => item.key === message.key);
			if (standing?.text === message.text) return;
			const posted = { ...message, id: this.#nextId++ };
			this.#items = [...this.#items.filter((item) => item.key !== message.key), posted];
		});
	}

	withdraw(key: string): void {
		untrack(() => this.#withdraw(key));
	}

	dismiss(id: number): void {
		untrack(() => {
			this.#items = this.#items.filter((item) => item.id !== id);
		});
	}

	#withdraw(key: string): void {
		if (!this.#items.some((item) => item.key === key)) return;
		this.#items = this.#items.filter((item) => item.key !== key);
	}
}

export const toasts = new ToastStore();
