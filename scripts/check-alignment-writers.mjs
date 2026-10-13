#!/usr/bin/env node

import { failWith, isComment, sourceFiles } from './fence.mjs';

const OWNER = 'packages/core/src/alignment/alignment-file.ts';

function isTestFile(relative) {
	const base = relative.split('/').pop() ?? '';
	return (
		relative.startsWith('e2e/') ||
		relative.includes('/test-support/') ||
		/\.test\.[cm]?[jt]s$/.test(base) ||
		/(?:^|-)(?:fake|fixtures?|suite|test-support)[-.]/.test(base)
	);
}

const ALIGNMENT_PATH = `(?:alignmentPath\\s*\\(|ALIGNMENT_DIRECTORY|['"\`]alignments/)`;
const WRITE_VERBS = 'write|commit|queue';
const NAME = '[A-Za-z_$][\\w$]*';
const escapeName = (name) => name.replace(/[$]/g, '\\$');

const patterns = [
	{
		pattern: new RegExp(`\\.(?:${WRITE_VERBS})\\s*\\(\\s*${ALIGNMENT_PATH}`, 'g'),
		why: 'writes an Alignment path straight to the store or to Autosave'
	},
	{
		pattern: new RegExp(`\\[?['"\`]alignments/[^'"\`]*['"\`]\\s*\\]?\\s*[:=](?!=)`, 'g'),
		why: 'puts an Alignment into a map of files to be written'
	},
	{
		pattern: /as\s+(?:unknown\s+as\s+)?WritablePath/g,
		why: 'casts something to WritablePath, which is the one crossing the owning module makes'
	}
];

const bracketDepth = (line) => {
	let depth = 0;
	for (const character of line) {
		if ('([{'.includes(character)) depth += 1;
		if (')]}'.includes(character)) depth -= 1;
	}
	return depth;
};

// Prettier wraps a write's arguments onto following lines, so a statement is read joined.
function joinedFrom(lines, index) {
	let text = lines[index];
	let depth = bracketDepth(text);
	let last = index;
	while (depth > 0 && last + 1 < lines.length && last - index < 12) {
		last += 1;
		text += ` ${lines[last].trim()}`;
		depth += bracketDepth(lines[last]);
	}
	return text;
}

function taintedNames(lines) {
	const taints = new RegExp(
		`(?:(?:const|let|var)\\s+(${NAME})\\s*(?::\\s*[^=;(){}]+)?|(${NAME})\\s*)=\\s*[^=][^;]*?${ALIGNMENT_PATH}`,
		'g'
	);
	const rebinds = new RegExp(`\\b(?:const|let|var)\\s+(${NAME})\\s*[=:]|\\b(${NAME})\\s*=[^=]`);
	const parameters = new RegExp(`[(,]\\s*(${NAME})\\s*[,:)]`, 'g');
	const live = new Set();
	return lines.map((line) => {
		if (!isComment(line)) {
			if (/=>|\bfunction\b/.test(line)) {
				let parameter;
				parameters.lastIndex = 0;
				while ((parameter = parameters.exec(line)) !== null) live.delete(parameter[1]);
			}
			const rebound = rebinds.exec(line);
			if (rebound) live.delete(rebound[1] ?? rebound[2]);
			taints.lastIndex = 0;
			let tainted;
			while ((tainted = taints.exec(line)) !== null) live.add(tainted[1] ?? tainted[2]);
		}
		return new Set(live);
	});
}

function writerAliases(lines) {
	const bound = new RegExp(`\\b(${NAME})\\s*=\\s*[^=;]*\\.(?:${WRITE_VERBS})\\s*\\.\\s*bind\\b`);
	return new Set(
		lines.flatMap((line) => (isComment(line) ? [] : [bound.exec(line)?.[1]].filter(Boolean)))
	);
}

const viaLocal = (tainted) => ({
	pattern: new RegExp(
		`\\.(?:${WRITE_VERBS})\\s*\\(\\s*(?:${[...tainted].map(escapeName).join('|')})\\s*[,)]`,
		'g'
	),
	why: 'writes a local that holds an Alignment path, which the type cannot see'
});

const viaAlias = (aliases) => ({
	pattern: new RegExp(
		`\\b(?:${[...aliases].map(escapeName).join('|')})\\s*\\(\\s*${ALIGNMENT_PATH}`,
		'g'
	),
	why: 'calls a detached store write method with an Alignment path'
});

function violationStartingOn(lines, index, tainted, aliases) {
	if (isComment(lines[index])) return null;
	const text = joinedFrom(lines, index);
	const all = [
		...patterns,
		...(tainted.size === 0 ? [] : [viaLocal(tainted)]),
		...(aliases.size === 0 ? [] : [viaAlias(aliases)])
	];
	for (const { pattern, why } of all) {
		pattern.lastIndex = 0;
		let match;
		while ((match = pattern.exec(text)) !== null) {
			if (match.index < lines[index].length) return why;
		}
	}
	return null;
}

const files = sourceFiles().filter(({ file }) => file !== OWNER && !isTestFile(file));
const violations = files.flatMap(({ file, text }) => {
	const lines = text.split('\n');
	const tainted = taintedNames(lines);
	const aliases = writerAliases(lines);
	return lines.flatMap((line, at) => {
		const why = violationStartingOn(lines, at, tainted[at], aliases);
		return why === null ? [] : [{ file, line: at + 1, why, text: line.trim() }];
	});
});

failWith(
	`Something other than ${OWNER} writes an Alignment (ADR-0023).`,
	violations,
	'An Alignment belongs to the Workspace and is shared by every Project that draws the map, so\n' +
		'an overwrite can destroy Control Points somebody placed in a Project you have never opened.\n\n' +
		'Every write goes through `writeAlignmentFileReporting`, which asks which of three things you mean:\n\n' +
		"  { intent: 'create' }   write only if there is nothing there worth keeping\n" +
		"  { intent: 'update' }   the user is editing the Alignment in front of them\n" +
		"  { intent: 'replace', discarding: '…' }   the user said to discard what is there, in words"
);

console.log(`One module writes an Alignment — ${OWNER} — across ${files.length} files scanned.`);
