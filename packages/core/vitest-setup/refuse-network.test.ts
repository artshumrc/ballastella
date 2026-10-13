import { expect, it } from 'vitest';

const EXTERNAL = 'https://demo-bucket.protomaps.com/v4.pmtiles';

it('refuses a global fetch to an external origin, naming the URL', () => {
	expect(() => fetch(EXTERNAL)).toThrow(EXTERNAL);
});
