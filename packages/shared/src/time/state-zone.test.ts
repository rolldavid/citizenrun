import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { STATE_CODES } from '../constants/geo.ts';
import { STATE_TIME_ZONES } from './state-zone.ts';
import { isValidTimeZone } from './zone.ts';

const REGISTER = readFileSync(new URL('../../../../data/timezones.yaml', import.meta.url), 'utf8');

describe('STATE_TIME_ZONES', () => {
  it('says the default zone of the register for every state it holds, and no other', () => {
    const register = [...REGISTER.matchAll(/^- state: ([A-Z]{2})\n {2}default: (\S+)$/gm)].map(
      ([, state, zone]) => [state, zone],
    );
    expect(Object.fromEntries(register)).toEqual(STATE_TIME_ZONES);
    // The territories, which the register does not hold.
    expect(STATE_CODES.filter((state) => STATE_TIME_ZONES[state] === undefined).sort()).toEqual([
      'AS',
      'GU',
      'MP',
      'PR',
      'VI',
    ]);
  });

  it('names only zones a device knows', () => {
    expect(Object.values(STATE_TIME_ZONES).filter((zone) => !isValidTimeZone(zone))).toEqual([]);
  });
});
