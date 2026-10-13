#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

import { repoRoot } from './fence.mjs';

const checks = [
	{ what: 'Base Map archive', script: 'check-base-map-catalog.mjs' },
	{ what: 'place lookup service', script: 'check-place-service.mjs' }
];

const failures = checks
	.filter(
		({ script }) =>
			spawnSync(process.execPath, [path.join(repoRoot, 'scripts', script), '--deployment'], {
				stdio: 'inherit'
			}).status !== 0
	)
	.map(({ what }) => what);

if (failures.length > 0) {
	console.error(`\ncheck:deployment — blocked by: ${failures.join(', ')}.\n`);
	process.exit(1);
}

console.log(`\ncheck:deployment — ${checks.length} checks ran, none blocking.\n`);
