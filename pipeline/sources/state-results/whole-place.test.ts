import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { resolveResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

const key = 'census:990001';
const unit = { key, name: 'Fixture city', kind: 'city', parentKey: null };
const area = { key: 'tiger:place:3800001', name: unit.name, jurisdictionKey: key };
const mayor = {
  slug: 'nd-fixture-mayor',
  title: 'Fixture city Mayor',
  officeTypeId: 'mayor',
  seats: 1,
  placeholder: false,
  districtKey: area.key,
  jurisdictionKey: key,
};
const parse: ParseContext = {
  state: 'ND',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00.000Z',
  jurisdictions: [unit],
  districts: [area],
  offices: [mayor],
  elections: [],
  officeholders: [],
  tracks: [],
};
const ballot: ContestTally = {
  contestName: 'Mayor',
  jurisdictionText: 'Fixture',
  districtText: null,
  partyText: null,
  electionLabel: 'Primary',
  magnitude: 1,
  candidates: [
    { name: 'Fixture A', votes: 7, partyText: 'NON', writeIn: false },
    { name: 'Fixture B', votes: 5, partyText: 'NON', writeIn: false },
  ],
  writeInTotal: 1,
};
const url = 'https://example.test/results';
const source = { id: 'nd-results' } as const;
const day = '2024-06-11';
function resolve(tally: ContestTally, ctx = parse, date = day) {
  return resolveResultContest('ND', tally, date, url, ctx, source);
}
describe('North Dakota nonpartisan mayoral elections', () => {
  it.each(['2018-06-12', '2020-06-09', '2022-06-14', day])(
    'keeps the city general on the statewide primary day %s',
    (date) => {
      expect(resolve(ballot, parse, date)).toEqual({
        officeSlug: mayor.slug,
        party: null,
        electionKey: null,
        kind: 'general',
      });
    },
  );
  it('does not consume the newer export, a county source, or an off-calendar ballot', () => {
    expect(
      resolveResultContest('ND', ballot, day, url, parse, { id: 'nd-enr-results' }),
    ).toBeNull();
    expect(
      resolveResultContest('ND', ballot, day, url, parse, { ...source, severalPerDate: true }),
    ).toBeNull();
    for (const date of ['2024-11-05', '2024-06-10', '2026-06-09'])
      expect(resolve(ballot, parse, date)).toBeNull();
    expect(
      resolve(ballot, {
        ...parse,
        elections: [
          { key: 'primary', officeSlug: mayor.slug, date: day, kind: 'primary', party: null },
        ],
      }),
    ).toBeNull();
  });
  it('requires a whole-city mayor and an unambiguous count on a nonpartisan ballot', () => {
    for (const patch of [
      { districtText: 'District 1' },
      { jurisdictionText: 'Other' },
      { electionLabel: 'Special' },
      { magnitude: null },
      { magnitude: 2 },
      { partyText: 'REP' },
      { candidates: ballot.candidates.map((c) => ({ ...c, partyText: 'REP' })) },
      { writeInTotal: 5 },
      { writeInTotal: -1 },
      { candidates: ballot.candidates.slice(0, 1), writeInTotal: 7 },
    ])
      expect(resolve({ ...ballot, ...patch })).toBeNull();
    // June municipal Mayor contests labeled General (from the updated ND readers) also resolve cleanly,
    // and Mayor Unexpired terms resolve as special elections rather than colliding with regular generals.
    expect(resolve({ ...ballot, electionLabel: 'General' })).toEqual({
      officeSlug: mayor.slug,
      party: null,
      electionKey: null,
      kind: 'general',
    });
    expect(
      resolve({ ...ballot, contestName: 'Mayor Unexpired 2-year Term', electionLabel: 'General' }),
    ).toEqual({
      officeSlug: mayor.slug,
      party: null,
      electionKey: null,
      kind: 'special',
      seatKey: 'short-term',
    });
    expect(
      resolve(ballot, {
        ...parse,
        offices: [mayor, { ...mayor, slug: 'other', title: 'Other mayor' }],
      }),
    ).toBeNull();
    expect(
      resolve(ballot, { ...parse, districts: [{ ...area, key: 'tiger:place:3900001' }] }),
    ).toBeNull();
    expect(
      resolve(ballot, { ...parse, jurisdictions: [{ ...unit, kind: 'township' }] }),
    ).toBeNull();
  });

  it('places 2026 nd-enr-results nonpartisan city mayoral elections while keeping earlier dates rejected', () => {
    const enrBallot: ContestTally = {
      ...ballot,
      magnitude: null,
      candidates: ballot.candidates.map((c) => ({ ...c, partyText: null })),
    };
    expect(
      resolveResultContest('ND', enrBallot, '2026-06-09', url, parse, { id: 'nd-enr-results' }),
    ).toEqual({
      officeSlug: mayor.slug,
      party: null,
      electionKey: null,
      kind: 'general',
    });
  });
});
