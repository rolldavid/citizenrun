import { searchLogRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loggedPowersOf, rulesOfficeOrder } from './rerank.ts';

const OFFICE_ID = '01960000-0000-7000-8000-000000000001';
const KEPT = [
  { powerId: 'utility-rates', score: 0.99995 },
  { powerId: 'zoning-land-use', score: 0.123456789 },
  { powerId: 'jail-and-patrol', score: 0.44445 },
  { powerId: 'housing-court', score: 0.4 },
  { powerId: 'tax-abatements', score: 0.33335 },
  { powerId: 'school-governance', score: 0.3 },
  { powerId: 'state-health-law', score: 0.25 },
];

describe('loggedPowersOf', () => {
  it.each([0, 3, 7])('logged powers are what the log keeps: %i kept', (count) => {
    const kept = KEPT.slice(0, count);
    const row = searchLogRow('q', 'q', kept, [OFFICE_ID]);
    expect(row).not.toBeNull();
    const logged = loggedPowersOf(kept);
    expect(logged).toEqual(
      row?.power_scores.map((power) => ({ powerId: power.power_id, score: power.score })),
    );
    expect(logged).toHaveLength(Math.min(count, 5));
  });
});

describe('rulesOfficeOrder', () => {
  it.each(['all', 'office'] as const)('the rules office order: %s', (type) => {
    // A question word puts the power branch first; o2 keeps its first place.
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'who sets my electric rates',
        bestPowerScore: null,
        lists: { powerOffices: ['o1', 'o2', 'o3'], nameOffices: ['o4', 'o2', 'o5'] },
      }),
    ).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
    // A low best score and no question word put the name branch first.
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'fixture county',
        bestPowerScore: 0.2,
        lists: { powerOffices: ['o1', 'o2'], nameOffices: ['o4', 'o5'] },
      }),
    ).toEqual(['o4', 'o5', 'o1', 'o2']);
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'fixture county',
        bestPowerScore: null,
        lists: { powerOffices: [], nameOffices: [] },
      }),
    ).toEqual([]);
    // An office named by the whole query leads the order the model is given.
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'fixture county board',
        bestPowerScore: 0.7,
        lists: { powerOffices: ['o1', 'o2'], nameOffices: ['o4', 'o5'] },
        exactOffices: new Set(['o5']),
      }),
    ).toEqual(['o5', 'o1', 'o2', 'o4']);
    // One found by a corrected word comes after the offices of the powers.
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'fixture laws',
        bestPowerScore: 0.2,
        lists: { powerOffices: ['o1', 'o2'], nameOffices: ['o4', 'o5'] },
        guessedOffices: new Set(['o4']),
      }),
    ).toEqual(['o5', 'o1', 'o2', 'o4']);
    // Whatever order the lists are in, the place named leads, then the title, then the state.
    expect(
      rulesOfficeOrder({
        type,
        normalized: 'fixture county board ohio',
        bestPowerScore: 0.7,
        lists: { powerOffices: ['o1', 'o2'], nameOffices: ['o3', 'o4', 'o5', 'o6'] },
        placedOffices: new Set(['o6']),
        titledOffices: new Set(['o2', 'o5']),
        stateOffices: new Set(['o4', 'o5']),
      }),
    ).toEqual(['o6', 'o2', 'o5', 'o1', 'o4', 'o3']);
  });
});
