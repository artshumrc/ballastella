#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { repoRoot } from './fence.mjs';

const INPUT_ROOTS = ['apps', 'packages', 'patches'];

const INPUT_FILES = [
	'package.json',
	'pnpm-lock.yaml',
	'pnpm-workspace.yaml',
	'tsconfig.json',
	'scripts/stage-viewer-bundle.mjs'
];

const SKIP_DIRECTORIES = new Set([
	'node_modules',
	'.svelte-kit',
	'build',
	'dist',
	'.vite',
	'test-results',
	'__screenshots__',
	'.vitest-attachments',
	'viewer-bundle',
	'.deploy'
]);

const OUTPUTS = ['apps/editor/build/index.html', 'apps/viewer/build/index.html'];

const cacheDirectory = path.join(repoRoot, 'node_modules/.cache/ballastella-e2e');
const stampFile = path.join(cacheDirectory, 'build-stamp.json');

const inputFiles = () => {
	const found = INPUT_FILES.filter((file) => existsSync(path.join(repoRoot, file)));
	const walk = (relative) => {
		for (const entry of readdirSync(path.join(repoRoot, relative), { withFileTypes: true })) {
			if (entry.isDirectory()) {
				if (!SKIP_DIRECTORIES.has(entry.name)) walk(path.join(relative, entry.name));
			} else if (entry.isFile()) {
				found.push(path.join(relative, entry.name));
			}
		}
	};
	for (const root of INPUT_ROOTS) if (existsSync(path.join(repoRoot, root))) walk(root);
	return found.sort();
};

const fingerprint = () => {
	const digest = createHash('sha256');
	for (const file of inputFiles()) {
		digest.update(`${file}\0`);
		digest.update(readFileSync(path.join(repoRoot, file)));
		digest.update('\0');
	}
	return digest.digest('hex');
};

const stampedFingerprint = () => {
	try {
		return JSON.parse(readFileSync(stampFile, 'utf8')).fingerprint;
	} catch {
		return null;
	}
};

const wanted = fingerprint();
if (
	stampedFingerprint() === wanted &&
	OUTPUTS.every((file) => existsSync(path.join(repoRoot, file)))
) {
	console.log(`e2e-build: apps/*/build are current (${wanted.slice(0, 12)}), not rebuilding`);
} else {
	console.log('e2e-build: building both apps');
	const { status } = spawnSync('pnpm', ['--filter', '@ballastella/editor', 'run', 'build'], {
		cwd: repoRoot,
		stdio: 'inherit'
	});
	if (status !== 0) process.exit(status ?? 1);
	mkdirSync(cacheDirectory, { recursive: true });
	writeFileSync(stampFile, JSON.stringify({ fingerprint: fingerprint() }));
}
