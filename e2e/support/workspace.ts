import { DEFAULT_WORKSPACE, expect, type Page } from './test.js';

export const doorButton = (page: Page) => page.getByTestId('connect-to-github');

export const expectWorkspaceNamed = (page: Page, name: string) =>
	expect(page.getByTestId('workspace-switcher')).toHaveText(name);

async function openWorkspaceMenu(page: Page) {
	await page.getByTestId('workspace-switcher').click();
	await expect(page.getByTestId('workspace-switcher-menu')).toBeVisible();
}

export async function editOpenWorkspace(page: Page) {
	await openWorkspaceMenu(page);
	await page
		.locator('li')
		.filter({ has: page.locator('[data-testid="switch-workspace"][aria-current="true"]') })
		.getByTestId('rename-workspace')
		.click();
	await expect(page.getByRole('dialog', { name: 'Rename this Workspace' })).toBeVisible();
}

export async function createWorkspace(page: Page, name: string) {
	await openWorkspaceMenu(page);
	await page.getByTestId('new-workspace').click();
	await page.getByTestId('new-workspace-name').fill(name);
	await page.getByTestId('create-workspace').click();
	await expectWorkspaceNamed(page, name);
}

export const seedGitHubCredential = (page: Page, token: string) =>
	page.evaluate((token) => sessionStorage.setItem('ballastella.github-credential', token), token);

export const seedRemoteRelationship = (page: Page, owner: string, repository: string) =>
	page.evaluate(
		async ([key, record]) => {
			const request = indexedDB.open('ballastella', 3);
			request.onupgradeneeded = () => {
				for (const name of ['workspace', 'synchronization', 'credential']) {
					request.result.createObjectStore(name);
				}
			};
			const database = await new Promise<IDBDatabase>((resolve, reject) => {
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
			await new Promise<void>((resolve, reject) => {
				const transaction = database.transaction('synchronization', 'readwrite');
				transaction.objectStore('synchronization').put(record, key);
				transaction.oncomplete = () => resolve();
				transaction.onerror = () => reject(transaction.error);
			});
			database.close();
		},
		[
			`synchronization/${encodeURIComponent(`opfs:${DEFAULT_WORKSPACE}`)}/remote`,
			{
				formatVersion: 2,
				at: new Date().toISOString(),
				owner,
				repository,
				branch: 'main'
			}
		] as const
	);
