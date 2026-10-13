import { spawn } from 'node:child_process';
import process from 'node:process';

import { cleanPorts } from './dev-clean.mjs';
import { editorPort } from './e2e-port.mjs';

const run = (command, args) =>
	new Promise((resolve) => {
		const child = spawn(command, args, { stdio: 'inherit', env: process.env });
		child.on('close', (code) => resolve(code ?? 1));
	});

console.log(`e2e: editor ${editorPort}`);
if (process.env.BALLASTELLA_E2E_PORT) console.log('e2e: port overridden by BALLASTELLA_E2E_PORT');
const held = await cleanPorts([editorPort]);
if (held.length > 0) {
	console.error(
		`e2e: ${held.join(' and ')} still held, so the suite would test whatever is serving there.\n` +
			`Find it with: lsof -i:${held[0]} -sTCP:LISTEN`
	);
	process.exit(1);
}

const install = await run('pnpm', ['exec', 'playwright', 'install', 'chromium']);
if (install !== 0) process.exit(install);

process.exit(await run('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)]));
