import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SOURCE_ROOTS = [
	'packages/core/src',
	'packages/ui/src',
	'apps/editor/src',
	'apps/viewer/src',
	'scripts',
	'e2e'
];

export const messageOf = (cause) => (cause instanceof Error ? cause.message : String(cause));

export const hostOf = (url) => {
	try {
		return new URL(url).host;
	} catch {
		return '';
	}
};

export const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line ?? '');

export function sourceFiles(roots = SOURCE_ROOTS, extensions = /\.(ts|js|mjs|svelte)$/) {
	return roots.flatMap((root) =>
		readdirSync(path.join(repoRoot, root), { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile() && extensions.test(entry.name))
			.map((entry) => path.join(entry.parentPath, entry.name))
			.filter((absolute) => !absolute.includes(`${path.sep}node_modules${path.sep}`))
			.map((absolute) => ({
				file: path.relative(repoRoot, absolute).split(path.sep).join('/'),
				text: readFileSync(absolute, 'utf8')
			}))
	);
}

export function failWith(heading, violations, remedy) {
	if (violations.length === 0) return;
	console.error(`\n${heading}\n`);
	for (const { file, line, why, text } of violations) {
		console.error(`  ${file}:${line}${why ? `  ${why}` : ''}`);
		if (text) console.error(`    ${text}`);
	}
	console.error(`\n${remedy}\n`);
	process.exit(1);
}

export function matchingLine(patterns, line) {
	if (isComment(line)) return null;
	for (const { pattern, why } of patterns) {
		pattern.lastIndex = 0;
		if (pattern.test(line)) return why;
	}
	return null;
}

export const scanLines = (matches, { skip = () => false, roots, extensions } = {}) =>
	sourceFiles(roots, extensions)
		.filter(({ file }) => !skip(file))
		.flatMap(({ file, text }) =>
			text
				.split('\n')
				.flatMap((line, index) =>
					matches(line) ? [{ file, line: index + 1, text: line.trim() }] : []
				)
		);
