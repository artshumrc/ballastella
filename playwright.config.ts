import { defineConfig, devices } from '@playwright/test';
import { availableParallelism } from 'node:os';
import process from 'node:process';

import { editorPort } from './scripts/e2e-port.mjs';
import { chromiumLaunchArgs } from './scripts/gpu-launch-args.mjs';

const gpuArgs = chromiumLaunchArgs();
const gpuLaunchOptions = gpuArgs === null ? {} : { launchOptions: { args: [...gpuArgs] } };
const defaultWorkers = gpuArgs === null ? Math.max(1, Math.min(4, availableParallelism())) : 8;

export default defineConfig({
	testDir: './e2e',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	fullyParallel: true,
	workers: Number(process.env.BALLASTELLA_E2E_WORKERS) || defaultWorkers,
	expect: { timeout: 10_000 },
	timeout: 60_000,
	retries: 1,
	reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
	globalSetup: './scripts/assert-gpu.mjs',
	use: {
		...devices['Desktop Chrome'],
		...gpuLaunchOptions,
		baseURL: `http://localhost:${editorPort}`,
		trace: 'on-first-retry',
		screenshot: 'only-on-failure'
	},
	webServer: {
		command:
			`node scripts/free-e2e-port.mjs ${editorPort} && ` +
			`node scripts/e2e-build.mjs && ` +
			`pnpm --filter @ballastella/editor exec vite preview --port ${editorPort} --strictPort`,
		port: editorPort,
		reuseExistingServer: false,
		timeout: 120_000
	}
});
