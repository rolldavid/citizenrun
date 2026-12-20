import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../../filings/types.ts';
import { resolveResultContest } from '../contest.ts';
import type { ContestTally } from '../types.ts';

const day = '2025-11-04';
const city = { key: 'census:990001', name: 'Fixture city', kind: 'city', parentKey: null };
const place = { key: 'tiger:place:5100001', jurisdictionKey: city.key, name: city.name };
const area = {
  key: 'tiger:sldl:51007',
  jurisdictionKey: 'state:VA',
  name: 'State House District 7',
};
const house = {
  slug: 'va-fixture-delegate',
  title: 'Delegate, District 7',
  officeTypeId: 'state-house',
  seats: 1,
  placeholder: false,
  districtKey: area.key,
  jurisdictionKey: area.jurisdictionKey,
};
const sheriff = {
  ...house,
  slug: 'va-fixture-sheriff',
  title: 'Fixture city Sheriff',
  officeTypeId: 'sheriff',
  districtKey: place.key,
  jurisdictionKey: city.key,
};
const parse: ParseContext = {
  state: 'VA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00.000Z',
  jurisdictions: [city],
  districts: [place, area],
  offices: [sheriff, house],
  elections: [],
  officeholders: [],
  tracks: [],
};
const district: ContestTally = {
  contestName: 'State Representative',
  jurisdictionText: null,
  districtText: '7',
  partyText: null,
  electionLabel: 'General',
  magnitude: 1,
  candidates: [
    { name: 'Choice A', votes: 9, partyText: 'DEM', writeIn: false },
    { name: 'Choice B', votes: 6, partyText: 'REP', writeIn: false },
  ],
  writeInTotal: 1,
};
const local = { ...district, contestName: 'Sheriff', districtText: 'Fixture City' };
function resolve(t: ContestTally, p = parse, date = day, county = false) {
  return resolveResultContest('VA', t, date, 'https://example.test/results', p, {
    id: 'va-results',
    severalPerDate: county,
  });
}
describe('Virginia November 2025 general archive', () => {
  it('uses the statewide district ID, including districts reporting a single locality', () => {
    for (const jurisdictionText of [null, 'Fixture City'])
      expect(resolve({ ...district, jurisdictionText })).toEqual({
        officeSlug: house.slug,
        kind: 'general',
        party: null,
        electionKey: null,
      });
  });
  it('requires one exact district and one Delegate record', () => {
    for (const patch of [
      { districtText: null },
      { districtText: '07' },
      { districtText: '7A' },
      { districtText: '101' },
      { jurisdictionText: 'Unknown County' },
    ])
      expect(resolve({ ...district, ...patch })).toBeNull();
    for (const patch of [
      { districts: [area, area] },
      { districts: [{ ...area, name: 'State House District 8' }] },
      { offices: [house, { ...house, slug: 'other' }] },
      { offices: [{ ...house, jurisdictionKey: city.key }] },
      { offices: [{ ...house, title: 'Delegate, District 8' }] },
      { offices: [{ ...house, placeholder: true }] },
      { offices: [{ ...house, seats: 2 }] },
    ])
      expect(resolve(district, { ...parse, ...patch })).toBeNull();
  });
  it.each([
    ['Sheriff', 'sheriff'],
    ['Treasurer', 'county-treasurer'],
    ["Commonwealth's Attorney", 'district-attorney'],
    ['Commissioner of the Revenue', 'county-assessor'],
  ] as const)(
    'identifies the independent city %s by full caption and office type',
    (contestName, officeTypeId) => {
      const office = { ...sheriff, officeTypeId, title: 'Fixture city ' + contestName };
      const election = {
        officeSlug: office.slug,
        key: 'fixture-election',
        date: day,
        kind: 'general' as const,
        party: null,
      };
      expect(
        resolve({ ...local, contestName }, { ...parse, offices: [office], elections: [election] }),
      ).toEqual({
        officeSlug: office.slug,
        electionKey: election.key,
        party: null,
        kind: 'general',
      });
    },
  );
  it('withholds county, shared, ambiguous, partial and conflicting city evidence', () => {
    for (const patch of [
      { districtText: 'Fixture County' },
      { districtText: 'Other/Fixture City' },
      { districtText: 'Fixture' },
      { jurisdictionText: 'Other County' },
      { contestName: 'Sheriff Unexpired Term' },
    ])
      expect(resolve({ ...local, ...patch })).toBeNull();
    for (const patch of [
      { jurisdictions: [city, city] },
      { districts: [{ ...place, key: 'tiger:place:3800001' }] },
      { offices: [sheriff, { ...sheriff, slug: 'other' }] },
      { offices: [{ ...sheriff, officeTypeId: 'other' }] },
    ])
      expect(resolve(local, { ...parse, ...patch })).toBeNull();
  });
  it('rejects unsupported ballots, calendar conflicts and aggregate write-ins affecting the top two', () => {
    for (const t of [local, district]) {
      for (const patch of [
        { magnitude: null },
        { magnitude: 2 },
        { electionLabel: 'Special' },
        { partyText: 'DEM' },
        { writeInTotal: 6 },
        { writeInTotal: -1 },
        { candidates: t.candidates.map((c) => ({ ...c, votes: 0 })) },
      ])
        expect(resolve({ ...t, ...patch })).toBeNull();
      expect(resolve(t, { ...parse, today: '2025-11-03' })).toBeNull();
      expect(resolve(t, parse, '2023-11-07')).toBeNull();
      expect(resolve(t, parse, day, true)).toBeNull();
      expect(
        resolve(t, {
          ...parse,
          elections: parse.offices.map((o) => ({
            officeSlug: o.slug,
            key: 'fixture',
            kind: 'primary',
            party: 'democratic',
            date: day,
          })),
        }),
      ).toBeNull();
    }
  });
});
