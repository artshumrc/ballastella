import { expect, test } from './support/test.js';

test('blocks a request the page makes to an external origin', async ({ page }) => {
	test.fail();
	await page.goto('./');

	const outcome = await page.evaluate(() =>
		fetch('https://ballastella-network-fence-control.invalid/probe').then(
			() => 'the request was answered',
			(error: Error) => String(error)
		)
	);

	expect(outcome).toContain('Failed to fetch');
});
