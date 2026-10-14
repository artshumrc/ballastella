export const CREDENTIAL_KEY = 'ballastella.github-credential';

export interface CredentialStore {
	read(): string | null;
	write(token: string): void;
	clear(): void;
}

export interface CredentialStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

function quietly<T>(act: () => T, fallback: T): T {
	try {
		return act();
	} catch {
		return fallback;
	}
}

export function webCredentialStore(
	storage: CredentialStorage,
	key = CREDENTIAL_KEY
): CredentialStore {
	return {
		read: () => quietly(() => storage.getItem(key) || null, null),
		write: (token) => quietly(() => storage.setItem(key, token), undefined),
		clear: () => quietly(() => storage.removeItem(key), undefined)
	};
}

export function memoryCredentialStore(): CredentialStore {
	let held: string | null = null;
	return {
		read: () => held,
		write: (token) => {
			held = token;
		},
		clear: () => {
			held = null;
		}
	};
}

// Probe with a read: opening a Project must not write to web storage.
export function browserCredentialStore(): CredentialStore {
	try {
		if (typeof sessionStorage === 'undefined') return memoryCredentialStore();
		void sessionStorage.length;
		return webCredentialStore(sessionStorage);
	} catch {
		return memoryCredentialStore();
	}
}

export function closedWhileReviewing(
	reviewing: () => boolean,
	inner: CredentialStore
): CredentialStore {
	return {
		read: () => (reviewing() ? null : inner.read()),
		write: (token) => {
			if (!reviewing()) inner.write(token);
		},
		clear: () => {
			if (!reviewing()) inner.clear();
		}
	};
}

const MIN_CREDENTIAL_LENGTH = 20;

// GitHub refuses a second token with the same name, and a token is pasted again in every new tab.
export function personalAccessTokenUrl(options: {
	readonly owner: string;
	readonly workspace: string;
}): string {
	const parameters = new URLSearchParams({
		name: `Ballastella ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
		description: `Lets Ballastella sync the Workspace “${options.workspace}”.`,
		contents: 'write',
		pages: 'write'
	});
	if (options.owner !== '') parameters.set('target_name', options.owner);
	return `https://github.com/settings/personal-access-tokens/new?${parameters}`;
}

export function describeTokenProblem(pasted: string): string {
	const token = pasted.trim();
	if (token === '') {
		return `Paste your token. If you have lost it, create a new one: GitHub shows a token only once.`;
	}
	if (/\s/.test(token)) {
		return `That token has a space or line break in it. Copy just the token and paste it again.`;
	}
	if (!/^[A-Za-z0-9_]+$/.test(token)) {
		return `That doesn't look like a token. A token contains only letters, numbers and underscores.`;
	}
	if (token.length < MIN_CREDENTIAL_LENGTH) {
		return `That token is too short. Copy all of it and paste it again.`;
	}
	return '';
}
