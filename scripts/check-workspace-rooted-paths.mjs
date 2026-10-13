#!/usr/bin/env node

import { failWith, matchingLine, sourceFiles } from './fence.mjs';

const exemptFiles = new Set([
	'packages/core/src/store/project-store.ts',
	'packages/core/src/injection/store-image-fetch.ts',
	'packages/core/src/project/image-files.ts',
	'packages/core/src/alignment/alignment.ts'
]);

const PATH_HELPERS = [
	'imageDirectory',
	'imageInfoPath',
	'imageManifestPath',
	'referencedImagePath',
	'alignmentPath'
];

const PATH_CONSTANTS = ['IMAGE_DIRECTORY', 'ALIGNMENT_DIRECTORY'];
const IDENTIFIER = '[A-Za-z_$][\\w$]*';
const SEGMENT = '[A-Za-z0-9_-]+';

const patterns = [
	{
		pattern: new RegExp(`\\$\\{[^}]*\\}/(?:images|alignments)/`, 'g'),
		why: 'prefixes something onto a literal images/ or alignments/ path'
	},
	{
		pattern: new RegExp(`\\$\\{[^}]*\\}/\\$\\{\\s*(?:${PATH_HELPERS.join('|')})\\s*\\(`, 'g'),
		why: 'prefixes something onto a helper that already returns a Workspace path'
	},
	{
		pattern: new RegExp(`\\$\\{[^}]*\\}/\\$\\{\\s*(?:${PATH_CONSTANTS.join('|')})\\s*\\}`, 'g'),
		why: 'prefixes something onto the shared directory constant'
	},
	{
		pattern: new RegExp(`${IDENTIFIER}\\s*\\+\\s*['"\`]/(?:images|alignments)/`, 'g'),
		why: 'concatenates a literal /images/ or /alignments/ path onto something'
	},
	{
		pattern: new RegExp(`['"\`](?:${SEGMENT}/)+(?:images|alignments)/`, 'g'),
		why: 'names a Project directory in front of a literal images/ or alignments/ path'
	}
];

const files = sourceFiles().filter(({ file }) => !exemptFiles.has(file));
const violations = files.flatMap(({ file, text }) =>
	text.split('\n').flatMap((line, index) => {
		const why = matchingLine(patterns, line);
		return why === null ? [] : [{ file, line: index + 1, why, text: line.trim() }];
	})
);

failWith(
	'A Map Image or Alignment path is built from a Project directory (ADR-0023).',
	violations,
	'Map Images and Alignments live at the Workspace root and are shared by every Project.\n' +
		'`imageDirectory`, `imageInfoPath`, `imageManifestPath`, `referencedImagePath`, and\n' +
		'`alignmentPath` each already return the complete store path — use one on its own.\n\n' +
		'Getting it wrong raises no error: the injection shim answers a Project-rooted request with a\n' +
		'*different map*, at a plausible size, with nothing logged.'
);

console.log(
	`No image or Alignment path is built from a Project directory in ${files.length} files.`
);
