import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const reachesTheNetwork = (url: string): boolean => {
	try {
		const { protocol, hostname } = new URL(url.replace(/^ws/, 'http'));
		return (protocol === 'http:' || protocol === 'https:') && !LOCAL_HOSTS.has(hostname);
	} catch {
		return false;
	}
};

const urlOf = (input: unknown): string => {
	if (typeof input === 'string') return input;
	if (input instanceof URL) return input.href;
	if (typeof input === 'object' && input !== null && 'url' in input) return String(input.url);
	if (typeof input === 'object' && input !== null) {
		const { protocol = 'http:', host, hostname } = input as Record<string, string | undefined>;
		return `${protocol}//${host ?? hostname ?? 'localhost'}`;
	}
	return String(input);
};

const guard = (api: string, input: unknown): void => {
	const url = urlOf(input);
	if (!reachesTheNetwork(url)) return;
	throw new Error(
		`This test reached the network: ${api} → ${url}\n\n` +
			'No test in this repository may depend on the network. Everything that fetches takes a\n' +
			'`FetchFn`; hand it a fake instead of stubbing a global.'
	);
};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
	guard('fetch', input);
	return realFetch(input, init);
};

const RealWebSocket = globalThis.WebSocket;
if (RealWebSocket) {
	globalThis.WebSocket = class extends RealWebSocket {
		constructor(url: string | URL, protocols?: string | string[]) {
			guard('WebSocket', url);
			super(url, protocols);
		}
	};
}

for (const [name, module] of [
	['node:http', http],
	['node:https', https]
] as const) {
	for (const method of ['request', 'get'] as const) {
		const real = module[method] as (...args: unknown[]) => http.ClientRequest;
		(module as Record<string, unknown>)[method] = (...args: unknown[]) => {
			guard(`${name}.${method}`, args[0]);
			return real(...args);
		};
	}
}
syncBuiltinESMExports();
