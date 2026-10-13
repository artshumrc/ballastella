#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { repoRoot } from './fence.mjs';

const read = (file) => readFileSync(path.join(repoRoot, file), 'utf8');

const MARKER = /export const JEKYLL_OFF_MARKER = '([^']+)';/.exec(
	read('packages/core/src/transfer/viewer-files.ts')
)?.[1];
if (!MARKER) {
	console.error(
		'\npackages/core/src/transfer/viewer-files.ts no longer exports JEKYLL_OFF_MARKER as a ' +
			'string literal, so this check cannot know what file to look for.\n'
	);
	process.exit(1);
}

const problems = [];

if (!existsSync(path.join(repoRoot, 'apps/editor/build', MARKER))) {
	problems.push(
		`apps/editor/build/${MARKER} is missing, or the editor has not been built.\n` +
			`  A fork deployed to GitHub Pages from a branch would 404 everything under _app/.\n` +
			`  Restore apps/editor/static/${MARKER} (an empty file).`
	);
}

const bundle = JSON.parse(read('apps/editor/static/viewer-bundle/bundle.json'));
const carried = bundle.files?.find((file) => file?.path?.endsWith(MARKER));
if (carried) {
	problems.push(
		`The staged viewer bundle carries ${MARKER} as "${carried.path}", so the site write would fetch it.\n` +
			`  An empty file is not worth a round trip, and it makes Share Links depend on the authoring\n` +
			`  host serving dotfiles, which vite preview does not. writePublishedSite authors this file.\n` +
			`  Remove apps/viewer/static/${MARKER}.`
	);
}

if (!read('packages/core/src/remote/send-to-remote.ts').includes('JEKYLL_OFF_MARKER')) {
	problems.push(
		`packages/core/src/remote/send-to-remote.ts no longer names JEKYLL_OFF_MARKER, so a Sync may be\n` +
			`  sending commits with no ${MARKER} in them. Every commit that carries a site must hold it at\n` +
			`  the tree root: the Remote is served by a branch deploy, which runs Jekyll, and a Reader\n` +
			`  would meet a blank page.`
	);
}

if (problems.length > 0) {
	console.error(
		`\n${MARKER} is not arranged as it has to be:\n\n` +
			problems.map((problem) => `- ${problem}`).join('\n\n') +
			'\n\nSee docs/hosting.md and ADR-0045.\n'
	);
	process.exit(1);
}

console.log(
	`OK: ${MARKER} ships in the editor's build, the site write authors it rather than fetching it, ` +
		'and the sync engine still writes it into every commit that carries a site.'
);
