import { expect, it } from 'vitest';

import { STATE_TIME_ZONES } from './state-zone.ts';
import { isValidTimeZone } from './zone.ts';

// scripts/state-zones.test.ts holds the zones against the register they come from.
it('names only zones a device knows', () => {
  expect(Object.values(STATE_TIME_ZONES).filter((zone) => !isValidTimeZone(zone))).toEqual([]);
});
