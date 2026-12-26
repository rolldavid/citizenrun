import { portabilityProblems } from '@citizenrun/shared';
import type { TileFilterKeys } from '@citizenrun/shared';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';

import { describe, expect, it } from 'vitest';

import type { StyleExpression } from '@/platform/map';

import { DEFAULT_EXPLORE_FILTERS } from '../view-models/explore.types';
import type { ExploreFilters } from '../view-models/explore.types';

import {
  buildMatchCount,
  fadeUnmatched,
  mapFilterOf,
  mapKnowsNextVotes,
  mapKnowsOpenSeats,
  matchCountOf,
  matchKeysOf,
  matchLevelsOf,
  unmappedFilters,
} from './match-count';

const TODAY = 20_800;
// Bits: rent-housing 1, climate 2.
const KEYS: TileFilterKeys = {
  issues: ['rent-housing', 'climate'],
  profiles: ['c1000.1', 'l2132.3', 'l0000.0', 'x0011.2'],
  days: ['20799.l2132.3', '20800.l2132.3', '20830.c1000.1', '20831.x0011.2'],
  // Day 0: no deadline is known.
  open: ['0.c1000.1', '20800.l2132.3', '20831.x0011.2'],
  // Yesterday, today, the thirtieth day and the one after it.
  votes: [
    '20799.1.0.c1000.1',
    '20800.0.0.c1000.1',
    '20830.1.20800.l2132.3',
    '20831.0.20831.x0011.2',
  ],
};
// Ten offices: four, three, two and one of the profiles above.
const DISTRICT = {
  n: 10,
  'n:rent-housing': 7,
  'n:climate': 4,
  'l:c': 4,
  'l:l': 5,
  'l:x': 1,
  'c:c1000.1': 4,
  'c:l2132.3': 3,
  'c:l0000.0': 2,
  'c:x0011.2': 1,
  't:20800.l2132.3': 2,
  't:20799.l2132.3': 1,
  't:20830.c1000.1': 1,
  't:20831.x0011.2': 1,
  'u:0.c1000.1': 2,
  'u:20800.l2132.3': 1,
  'u:20831.x0011.2': 1,
  'v:20799.1.0.c1000.1': 1,
  'v:20800.0.0.c1000.1': 2,
  'v:20830.1.20800.l2132.3': 1,
  'v:20831.0.20831.x0011.2': 1,
};

function filterOf(change: Partial<ExploreFilters>, issueId: string | null = null) {
  return mapFilterOf({ ...DEFAULT_EXPLORE_FILTERS, ...change }, issueId);
}

/** The value MapLibre gives the expression for the feature. */
function evaluated(expression: StyleExpression, properties: Record<string, unknown>): unknown {
  const made = createExpression(expression, 'layers[0].paint.fill-opacity');
  if (made.result === 'error') throw new Error(made.value.map((each) => each.message).join('; '));
  return made.value.evaluate({ zoom: 9 }, { type: 'Polygon', properties });
}

describe('the matching count', () => {
  it.each([
    ['one issue', filterOf({}, 'climate'), 4],
    ['pay', filterOf({ minPayCents: 1_000_000 }), 7],
    ['more pay', filterOf({ minPayCents: 4_000_000 }), 3],
    ['a day job', filterOf({ fitsDayJob: true }), 3],
    ['few hours', filterOf({ maxHours: 10 }), 3],
    ['any hours up to forty', filterOf({ maxHours: 40 }), 4],
    ['ease', filterOf({ minEase: 34 }), 4],
    ['high ease', filterOf({ minEase: 67 }), 3],
    ['an issue and ease', filterOf({ minEase: 34 }, 'rent-housing'), 3],
    ['a deadline, today and the last day in, yesterday out', filterOf({ deadlineWithin: 30 }), 3],
    ['a deadline and an issue', filterOf({ deadlineWithin: 30 }, 'climate'), 2],
    ['an open seat, with a known deadline or none', filterOf({ openSeat: true }), 4],
    ['an open seat and a deadline', filterOf({ openSeat: true, deadlineWithin: 30 }), 1],
    ['an open seat and pay', filterOf({ openSeat: true, minPayCents: 1_000_000 }), 3],
    ['an open seat, an issue and ease', filterOf({ openSeat: true, minEase: 34 }, 'climate'), 2],
    ['a next vote, today and the last day in, yesterday out', filterOf({ voteWithin: 30 }), 3],
    ['a next vote further off', filterOf({ voteWithin: 90 }), 4],
    ['a next vote and an open seat', filterOf({ voteWithin: 90, openSeat: true }), 1],
    ['a next vote and a deadline', filterOf({ voteWithin: 90, deadlineWithin: 30 }), 1],
    [
      'a next vote, a level and pay',
      filterOf({ voteWithin: 30, level: 'county', minPayCents: 1_000_000 }),
      2,
    ],
    ['a next vote and an issue', filterOf({ voteWithin: 90 }, 'climate'), 2],
    ['every filter with no office left', filterOf({ minPayCents: 8_000_000 }), 0],
  ])('counts %s', (_name, filter, expected) => {
    const match = buildMatchCount(filter, KEYS, TODAY);
    expect(match.active).toBe(true);
    expect(evaluated(match.district, DISTRICT)).toBe(expected);
    expect(matchCountOf(DISTRICT, filter, KEYS, TODAY)).toBe(expected);
    expect(portabilityProblems(match.district)).toEqual([]);
  });

  it('counts one level, alone and with another filter', () => {
    const level = { ...filterOf({}), level: 'local' as const };
    expect(evaluated(buildMatchCount(level, KEYS, TODAY).office, DISTRICT)).toBe(5);
    const both = { ...filterOf({ fitsDayJob: true }), level: 'county' as const };
    expect(evaluated(buildMatchCount(both, KEYS, TODAY).office, DISTRICT)).toBe(0);
  });

  it('counts the open seats of one level, and never the level as if all of it were open', () => {
    const local = filterOf({ openSeat: true, level: 'local' });
    expect(evaluated(buildMatchCount(local, KEYS, TODAY).office, DISTRICT)).toBe(1);
    const state = filterOf({ openSeat: true, level: 'state' });
    expect(evaluated(buildMatchCount(state, KEYS, TODAY).office, DISTRICT)).toBe(0);
    expect(matchLevelsOf(DISTRICT, filterOf({ openSeat: true }), KEYS, TODAY)).toEqual(
      expect.arrayContaining(['county', 'local', 'special']),
    );
  });

  it('draws by the other filters where the tiles do not tell the open seats, and knows that', () => {
    const { open, ...older } = KEYS;
    expect(open).toHaveLength(3);
    expect(mapKnowsOpenSeats(KEYS)).toBe(true);
    expect(mapKnowsOpenSeats(older)).toBe(false);
    expect(mapKnowsOpenSeats(undefined)).toBe(false);
    // Alone it fades nothing: every office counts.
    const alone = buildMatchCount(filterOf({ openSeat: true }), older, TODAY);
    expect(alone.active).toBe(false);
    expect(matchCountOf(DISTRICT, filterOf({ openSeat: true }), older, TODAY)).toBe(10);
    const both = filterOf({ openSeat: true, minPayCents: 1_000_000 });
    expect(evaluated(buildMatchCount(both, older, TODAY).office, DISTRICT)).toBe(7);
    // A version with no open seat at all does tell: none.
    const none = { ...KEYS, open: [] };
    expect(matchCountOf(DISTRICT, filterOf({ openSeat: true }), none, TODAY)).toBe(0);
  });

  it('draws by the other filters where the tiles do not tell the next votes, and knows that', () => {
    const { votes, ...older } = KEYS;
    expect(votes).toHaveLength(4);
    expect(mapKnowsNextVotes(KEYS)).toBe(true);
    expect(mapKnowsNextVotes(older)).toBe(false);
    expect(mapKnowsNextVotes(undefined)).toBe(false);
    expect(buildMatchCount(filterOf({ voteWithin: 90 }), older, TODAY).active).toBe(false);
    // The open seats are still answered by the tiles that tell them.
    const both = filterOf({ voteWithin: 90, openSeat: true });
    expect(evaluated(buildMatchCount(both, older, TODAY).office, DISTRICT)).toBe(4);
    // A version with no vote in sight does tell: none.
    const none = { ...KEYS, votes: [] };
    expect(matchCountOf(DISTRICT, filterOf({ voteWithin: 90 }), none, TODAY)).toBe(0);
  });

  it('counts the level alone where a value of another filter has no key', () => {
    const filter = filterOf({ level: 'county' }, 'an-issue-of-a-later-build');
    const match = buildMatchCount(filter, KEYS, TODAY);
    expect(match.active).toBe(true);
    expect(evaluated(match.office, DISTRICT)).toBe(4);
    // Which of them pass is not known, so no deadline of theirs is claimed.
    expect(match.soon).toBeNull();
  });

  it('counts the matching offices that file within the ring days', () => {
    const local = buildMatchCount(filterOf({ level: 'local' }), KEYS, TODAY).soon;
    const county = buildMatchCount(filterOf({ level: 'county' }), KEYS, TODAY).soon;
    if (local === null || county === null) throw new Error('Expected a count.');
    // Today is in, yesterday is out; the county's day is thirty days away.
    expect(evaluated(local, DISTRICT)).toBe(2);
    expect(evaluated(county, DISTRICT)).toBe(0);
    expect(buildMatchCount(filterOf({}), KEYS, TODAY).soon).toBeNull();
  });

  it('takes the level from the filters', () => {
    expect(filterOf({ level: 'special' }).level).toBe('special');
    expect(filterOf({}).level).toBeNull();
  });

  it('reads one property for an issue alone', () => {
    expect(matchKeysOf(filterOf({}, 'climate'), KEYS, TODAY)).toEqual(['n:climate']);
  });

  it('counts every office with no filter, and with tiles that carry no keys', () => {
    for (const match of [
      buildMatchCount(filterOf({}), KEYS, TODAY),
      buildMatchCount(filterOf({ fitsDayJob: true }), undefined, TODAY),
      buildMatchCount(filterOf({}, 'an-issue-of-a-later-build'), KEYS, TODAY),
    ]) {
      expect(match.active).toBe(false);
      expect(evaluated(match.district, DISTRICT)).toBe(10);
      expect(evaluated(match.office, { count: 6 })).toBe(6);
      expect(fadeUnmatched(match, 'district', 1, 0.2)).toBe(1);
    }
  });

  it('fades a feature with no matching office only', () => {
    const match = buildMatchCount(filterOf({ fitsDayJob: true }), KEYS, TODAY);
    const fade = fadeUnmatched(match, 'district', 1, 0.2) as StyleExpression;
    expect(evaluated(fade, DISTRICT)).toBe(1);
    expect(evaluated(fade, { n: 4, 'c:c1000.1': 4 })).toBe(0.2);
    expect(evaluated(fade, {})).toBe(0.2);
  });

  it('names the filters the map leaves out', () => {
    expect(unmappedFilters(DEFAULT_EXPLORE_FILTERS)).toEqual([]);
    expect(unmappedFilters({ ...DEFAULT_EXPLORE_FILTERS, minImpact: 25, scope: 'mine' })).toEqual([
      'minImpact',
      'scope',
    ]);
  });
});
