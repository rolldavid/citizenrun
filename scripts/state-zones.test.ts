import { readFileSync } from 'node:fs';

import { STATE_CODES, STATE_TIME_ZONES } from '@citizenrun/shared';
import { expect, it } from 'vitest';

const REGISTER = readFileSync(new URL('../data/timezones.yaml', import.meta.url), 'utf8');

it('the zone of a state is the default of the register for every state it holds, and no other', () => {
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
