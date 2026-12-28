import type { PersonSummary, SearchResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { mergeTagResults, tagPickerStatus } from './create.build';
import type { TagResult } from './create.types';

const OFFICE = fixtureOfficeSummary();
const OTHER_OFFICE = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000941',
  slug: 'zz-fixture-city-city-council-ward-3',
  title: 'City Council, Ward 3',
});
const USER = fixtureUser({ id: '01890000-0000-7000-8000-000000000702', handle: 'test_bell' });

function person(n: number, changes: Partial<PersonSummary> = {}): PersonSummary {
  return {
    id: `01890000-0000-7000-8000-${String(930 + n).padStart(12, '0')}`,
    slug: `fixture-candidate-${String(n)}`,
    name: `Fixture Candidate ${String(n)}`,
    party: null,
    partyLabel: {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    },
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
    ...changes,
  };
}

type Item = SearchResult['items'][number];

function found(n: number, changes: Partial<PersonSummary> = {}): Item {
  return { kind: 'person', person: person(n, changes), office: null, officeStatus: null };
}

const seat = (office: typeof OFFICE): Item => ({
  kind: 'office',
  office,
  via: 'name',
  powerId: null,
});
const account: Item = { kind: 'user', user: USER };

function idOf(result: TagResult): string {
  switch (result.kind) {
    case 'office':
      return result.office.id;
    case 'person':
      return result.person.id;
    case 'user':
      return result.user.id;
  }
}

describe('mergeTagResults', () => {
  it("keeps the API's order: a person may come before the offices", () => {
    const results = mergeTagResults([
      found(2),
      seat(OFFICE),
      found(1),
      seat(OTHER_OFFICE),
      account,
    ]);
    expect(results.map((result) => [result.kind, idOf(result)])).toEqual([
      ['person', person(2).id],
      ['office', OFFICE.id],
      ['person', person(1).id],
      ['office', OTHER_OFFICE.id],
      ['user', USER.id],
    ]);
  });

  it('drops a repeated id within a kind', () => {
    const results = mergeTagResults([
      seat(OFFICE),
      seat(OFFICE),
      found(1),
      found(1),
      account,
      account,
    ]);
    expect(results.map((result) => result.kind)).toEqual(['office', 'person', 'user']);
  });

  it('drops a retired person', () => {
    const results = mergeTagResults([
      found(1, { retiredAt: '2026-10-01T00:00:00.000Z' }),
      found(2),
    ]);
    expect(results.map(idOf)).toEqual([person(2).id]);
  });

  it('drops a roster-only person', () => {
    const results = mergeTagResults([found(1, { rosterOnly: true }), found(2)]);
    expect(results.map(idOf)).toEqual([person(2).id]);
  });

  it('drops an item of a kind it does not know', () => {
    const later = { kind: 'measure', measure: {} } as unknown as Item;
    expect(mergeTagResults([later, found(1)]).map(idOf)).toEqual([person(1).id]);
  });
});

describe('tagPickerStatus', () => {
  const answered = (count: number) => ({ isPending: false, count });
  const pending = { isPending: true, count: null };

  it('is loading while one is pending', () => {
    expect(tagPickerStatus([answered(2), pending, answered(0)], 'fix')).toBe('loading');
  });

  it('is empty when all counts are 0', () => {
    expect(tagPickerStatus([answered(0), answered(0), answered(0)], 'fix')).toBe('empty');
  });

  it('is ready otherwise', () => {
    expect(tagPickerStatus([answered(0), answered(1), answered(0)], 'fix')).toBe('ready');
  });

  it('is idle for a one-character query', () => {
    expect(tagPickerStatus([pending, pending, pending], 'f')).toBe('idle');
    expect(tagPickerStatus([pending, pending, pending], '@f')).toBe('idle');
  });
});
