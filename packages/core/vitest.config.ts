import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts', 'vitest-setup/**/*.test.ts'],
		expect: { requireAssertions: true },
		setupFiles: ['./vitest-setup/refuse-network.ts']
	}
});
