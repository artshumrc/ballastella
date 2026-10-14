export type TileSourceFailure =
	| { readonly kind: 'no-answer'; readonly host: string | null }
	| { readonly kind: 'file-missing'; readonly host: string | null }
	| { readonly kind: 'server-error'; readonly host: string | null; readonly status: number }
	| { readonly kind: 'unreadable'; readonly host: string | null; readonly detail: string };

const where = (host: string | null): string => (host === null ? 'this site' : host);

export function mapImageTilesUnavailableNotice(
	failure: TileSourceFailure,
	mapName: string | null = null
): string {
	const subject = mapName === null ? 'A Map Image on this page' : `The Map Image “${mapName}”`;
	return `${subject} ${cause(failure)} ${SAFE} ${remedy(failure)}`;
}

function cause(failure: TileSourceFailure): string {
	switch (failure.kind) {
		case 'no-answer':
			return `stopped drawing because ${where(failure.host)} couldn’t be reached.`;
		case 'file-missing':
			return `stopped drawing because the file it’s drawn from is missing from ${where(failure.host)}.`;
		case 'server-error':
			return `stopped drawing because ${where(failure.host)} returned an error (${failure.status}).`;
		case 'unreadable':
			return `stopped drawing because its tiles couldn’t be read from ${where(failure.host)}: ${failure.detail}`;
	}
}

const SAFE =
	'You didn’t cause this, and nothing is lost: the Annotations and the rest of the author’s work ' +
	'are safe, and what was already drawn stays on screen.';

function remedy(failure: TileSourceFailure): string {
	switch (failure.kind) {
		case 'no-answer':
			return `It may be your connection or that server. ${WHEN_IT_ANSWERS_AGAIN}`;
		case 'file-missing':
			return 'Reconnecting won’t help: the site’s author needs to restore the file.';
		case 'server-error':
			return `Your connection is working; that server is failing. ${WHEN_IT_ANSWERS_AGAIN}`;
		case 'unreadable':
			return 'Try reloading the page.';
	}
}

const WHEN_IT_ANSWERS_AGAIN =
	'Once it’s back, the map fills in what it can by itself. For anything still missing, hide ' +
	'this Layer and show it again, or reload the page.';

const TILE_RECOVERY_DELAYS: readonly number[] = [
	250, 500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000
];

export function keepAskingForMissingTiles(askAgain: (delivered: () => void) => void): () => void {
	let next = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;

	const schedule = (): void => {
		const delay = TILE_RECOVERY_DELAYS[next];
		if (stopped || delay === undefined) return;
		next += 1;
		timer = setTimeout(() => {
			timer = undefined;
			let spent = false;
			askAgain(() => {
				if (spent) return;
				spent = true;
				schedule();
			});
		}, delay);
	};

	schedule();

	return () => {
		stopped = true;
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
	};
}
