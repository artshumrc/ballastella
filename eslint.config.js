import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import path from 'node:path';
import ts from 'typescript-eslint';

import uiSvelteConfig from './packages/ui/svelte.config.js';

import editorSvelteConfig from './apps/editor/svelte.config.js';
import viewerSvelteConfig from './apps/viewer/svelte.config.js';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

// Each app and package has its own svelte.config.js, so the parser needs the right one.
const svelteFiles = (directory, svelteConfig) => ({
	files: [`${directory}/**/*.svelte`, `${directory}/**/*.svelte.ts`, `${directory}/**/*.svelte.js`],
	languageOptions: {
		parserOptions: {
			projectService: true,
			extraFileExtensions: ['.svelte'],
			parser: ts.parser,
			svelteConfig
		}
	}
});

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	js.configs.recommended,
	ts.configs.recommended,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: { globals: { ...globals.browser, ...globals.node } },
		rules: {
			'no-undef': 'off',
			'no-empty': ['error', { allowEmptyCatch: true }]
		}
	},
	svelteFiles('apps/editor', editorSvelteConfig),
	svelteFiles('apps/viewer', viewerSvelteConfig),
	svelteFiles('packages/ui', uiSvelteConfig),
	{
		files: ['packages/ui/**/*.{ts,js,svelte}'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							group: [
								'$lib',
								'$lib/**',
								'$app',
								'$app/**',
								'$env',
								'$env/**',
								'$service-worker',
								'@ballastella/editor',
								'@ballastella/editor/**',
								'@ballastella/viewer',
								'@ballastella/viewer/**',
								'**/apps/**'
							],
							message:
								'@ballastella/ui is compiled by both apps and may not reach into either one (ADR-0034). Pass what it needs as a prop.'
						}
					]
				}
			]
		}
	},
	{
		files: ['e2e/**/*.e2e.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						{
							name: '@playwright/test',
							importNames: ['test'],
							message:
								"Import `test` from './support/test.js': Playwright's own is not behind the network fence."
						}
					],
					patterns: [
						{
							group: ['**/network-fence*'],
							importNames: ['test'],
							message:
								"Import `test` from './support/test.js': the fence layer alone carries no `workspaceRoot()`."
						}
					]
				}
			]
		}
	}
);
