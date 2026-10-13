#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { failWith, hostOf, repoRoot, sourceFiles } from './fence.mjs';

const catalogModule = 'packages/core/src/base-map/catalog.ts';
const isExempt = (file) => file === catalogModule || /\.(?:test|spec|e2e)\.ts$/.test(file);

const catalogSource = readFileSync(path.join(repoRoot, catalogModule), 'utf8');
const entryIds = [...catalogSource.matchAll(/^\s*id: '([^']+)'/gm)].map((match) => match[1]);
const urls = [...catalogSource.matchAll(/'(https?:\/\/[^']+)'/g)].map((match) => match[1]);

if (entryIds.length === 0) {
	console.error(`\nNo entry ids found in ${catalogModule}. This check cannot do its job.\n`);
	process.exit(1);
}

const UNCONTROLLED_HOSTS = new Set([
	'demo-bucket.protomaps.com',
	'data.source.coop',
	's3.amazonaws.com',
	'tiles.maps.eox.at',
	'imagery.nationalmap.gov'
]);

const uncontrolled = urls.filter((url) => UNCONTROLLED_HOSTS.has(hostOf(url)));
if (process.argv.includes('--deployment') && uncontrolled.length > 0) {
	console.error(
		`\n${catalogModule}: ${entryIds.join(', ')} still read ${[...new Set(uncontrolled.map(hostOf))].join(', ')}.\n\n` +
			'These URLs are accepted only for educational development and evaluation. Before a\n' +
			'production deployment, point REMOTE_ARCHIVE at a PMTiles archive that deployment controls,\n' +
			"the catalog's `terrain` at an elevation dataset it controls, and its `imagery` at tiles it\n" +
			'controls or serves under its own agreement (ADR-0025).\n'
	);
	process.exit(1);
}

const needles = [...entryIds, ...urls];
failWith(
	`A Base Map entry is named outside ${catalogModule} (ADR-0020).`,
	sourceFiles()
		.filter(({ file }) => !isExempt(file))
		.flatMap(({ file, text }) =>
			text
				.split('\n')
				.flatMap((line, index) =>
					needles
						.filter((needle) => line.includes(`'${needle}'`) || line.includes(`"${needle}"`))
						.map((needle) => ({ file, line: index + 1, why: `“${needle}”`, text: line.trim() }))
				)
		),
	'The catalog is deployment configuration: a fork must be able to replace it and change\n' +
		'nothing else. Derive the behaviour from the catalog — `resolveBaseMap` and\n' +
		'`baseMapStyle` both take one — rather than keying on an id.'
);

console.log(`${catalogModule}: ${entryIds.length} entries named nowhere else (ADR-0020).`);
