import { PLACE_LOOKUP_MIN_INTERVAL_MS } from './lookup';
import type { LookupOutcome } from './place';

const ONE_SEARCH =
	PLACE_LOOKUP_MIN_INTERVAL_MS === 1_000
		? 'one search every second'
		: `one search every ${PLACE_LOOKUP_MIN_INTERVAL_MS / 1_000} seconds`;

export function placeLookupNotice(outcome: LookupOutcome, query: string, connected = true): string {
	switch (outcome.kind) {
		case 'places':
			return (
				`${outcome.places.length} ${outcome.places.length === 1 ? 'place matches' : 'places match'} ` +
				`“${query}”. Choose one to move the map there.`
			);
		case 'none':
			return (
				`No place matches “${query}”. Check the spelling. A town, a city, or a street followed by ` +
				'its town works best.'
			);
		case 'unanswered':
			return (
				`“${query}” couldn’t be looked up.` +
				(connected
					? ' The lookup service is probably having trouble. Try again in a moment.'
					: ' Try again in a moment.')
			);
		case 'too-fast':
			return (
				`“${query}” wasn’t looked up: the lookup service allows ${ONE_SEARCH}. Wait a moment ` +
				'and search again.'
			);
	}
}
