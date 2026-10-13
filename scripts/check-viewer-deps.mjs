#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { repoRoot } from './fence.mjs';

const reachedByViewer = ['apps/viewer', 'packages/core', 'packages/ui'];
const forbidden = /^(?:terra-draw|@terra-draw\/|terra-draw-)/;
const fields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

const violations = reachedByViewer.flatMap((directory) => {
	const manifest = JSON.parse(readFileSync(path.join(repoRoot, directory, 'package.json'), 'utf8'));
	return fields.flatMap((field) =>
		Object.keys(manifest[field] ?? {})
			.filter((name) => forbidden.test(name))
			.map((name) => `  ${manifest.name} → ${field}.${name}`)
	);
});

if (violations.length > 0) {
	console.error(
		'\napps/viewer must never depend on terra-draw, in its own manifest or in a workspace package ' +
			'it imports (ADR-0019).\n\n' +
			`${violations.join('\n')}\n\n` +
			'Every published site ships the viewer bundle and a reader never draws anything. Move the ' +
			'work into the editor, or into a module the viewer does not import.\n'
	);
	process.exit(1);
}

console.log(`${reachedByViewer.join(', ')}: no terra-draw dependency (ADR-0019).`);
