import { test as base } from '@playwright/test';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const reachesTheNetwork = (url: string) => {
	const { protocol, hostname } = new URL(url);
	return (protocol === 'http:' || protocol === 'https:') && !LOCAL_HOSTS.has(hostname);
};

export const test = base.extend({
	context: async ({ context }, use) => {
		const reached = new Set<string>();
		await context.route('**/*', async (route) => {
			const url = route.request().url();
			if (!reachesTheNetwork(url)) return route.fallback();
			reached.add(url);
			await route.abort('blockedbyclient');
		});

		await use(context);

		if (reached.size > 0) {
			throw new Error(
				'No test may depend on the network. Route these to a fixture under e2e/fixtures/ ' +
					`(routeBaseMapArchive for the Base Map):\n${[...reached].join('\n')}`
			);
		}
	}
});
