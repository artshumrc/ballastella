#!/usr/bin/env node

import process from 'node:process';

import { GITHUB_APP, isGitHubAppConfigured } from '../packages/core/src/remote/github-app.ts';
import { failWith, hostOf, scanLines } from './fence.mjs';

const appModule = 'packages/core/src/remote/github-app.ts';
const isExempt = (file) => file === appModule || /\.(?:test|spec)\.ts$/.test(file);

const { brokerOrigin, clientId, appSlug } = GITHUB_APP;
const brokerHost = hostOf(brokerOrigin);
const appAddress = `github.com/apps/${appSlug}`;

if (!isGitHubAppConfigured(GITHUB_APP)) {
	if ([brokerOrigin, clientId, appSlug].some((value) => value.trim() !== '')) {
		console.error(
			`\n${appModule}: only part of the App is configured.\n\n` +
				`  brokerOrigin: ${brokerOrigin || '(empty)'}\n` +
				`  clientId:     ${clientId || '(empty)'}\n` +
				`  appSlug:      ${appSlug || '(empty)'}\n\n` +
				'Set all three, or none. All empty turns the GitHub sign-in off and leaves the pasted token\n' +
				"as this deployment's whole auth, which is a supported state (ADR-0031, docs/hosting.md).\n"
		);
		process.exit(1);
	}
	console.log(`${appModule}: NO GITHUB APP CONFIGURED — nothing scanned for (ADR-0031).`);
	process.exit(0);
}

if (brokerHost === '') {
	console.error(
		`\n${appModule}: \`brokerOrigin\` is set to “${brokerOrigin}”, which is not a URL this check\n` +
			'can read a host out of — so it would scan for the empty string and report every file as\n' +
			'clean. Spell it as an origin, like `https://broker.example.org`.\n'
	);
	process.exit(1);
}

const needles = [brokerHost, clientId, appAddress].map((value) => value.toLowerCase());

failWith(
	`The broker, the client ID or the App's own address is named outside ${appModule}\n(ADR-0031).`,
	scanLines(
		(line) => {
			const lowered = line.toLowerCase();
			return needles.some((needle) => lowered.includes(needle));
		},
		{ skip: isExempt }
	),
	'All three are deployment configuration: a fork must be able to repoint them and change\n' +
		'nothing else, because a GitHub App’s callback URL is registered per app. Take them from\n' +
		'`GITHUB_APP` rather than naming them — including in a comment, which a repoint leaves\n' +
		'saying something untrue.'
);

console.log(
	`${appModule}: ${brokerHost}, the client ID and ${appAddress} named nowhere else (ADR-0031).`
);
