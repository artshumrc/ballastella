import { test as fenced } from './network-fence.js';
import { expect } from '@playwright/test';

export const DEFAULT_WORKSPACE = 'My Workspace';

const defineWorkspaceRoot = ({ fallback, key }: { fallback: string; key: string }) => {
	const current = () => {
		try {
			return localStorage.getItem(key) || fallback;
		} catch {
			return fallback;
		}
	};
	Object.defineProperty(globalThis, 'workspaceRoot', {
		configurable: true,
		value: async () =>
			(await navigator.storage.getDirectory()).getDirectoryHandle(current(), { create: true })
	});
};

export const test = fenced.extend({
	page: async ({ page }, use) => {
		await page.addInitScript(defineWorkspaceRoot, {
			fallback: DEFAULT_WORKSPACE,
			key: 'ballastella.workspace'
		});
		await page.addInitScript(() => {
			try {
				localStorage.setItem('ballastella.visited', 'yes');
			} catch {}
		});
		await use(page);
	}
});

export { expect };
export type { Locator, Page, Route } from '@playwright/test';
