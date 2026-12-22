import { describe, expect, it } from 'vitest';
import { resolveOffice } from '../../../filings/adapters/nc-sbe/contest-map.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { contestRow, resolveResultContest } from '../contest.ts';
import type { ContestTally } from '../types.ts';

const date = '2026-03-03';
const url = 'https://fixture.invalid/enrs.zip';
const county = { key: 'census:999999', kind: 'county', name: 'Fixture County', parentKey: null };
const school = {
  key: 'census:999998',
  kind: 'school_district',
  name: 'Fixture County Schools',
  parentKey: county.key,
};
const board = {
  slug: 'fixture-commission',
  title: 'Fixture County Board of Commissioners, 002',
  jurisdictionKey: county.key,
  districtKey: 'parent_fallback:census:999999:002',
  officeTypeId: 'county-commission',
  seats: 1,
  placeholder: false,
};
const education = {
  ...board,
  slug: 'fixture-education',
  title: 'Fixture County Schools Board of Education',
  jurisdictionKey: school.key,
  districtKey: 'tiger:unsd:3799999',
  officeTypeId: 'school-board',
};
const parse: ParseContext = {
  state: 'NC',
  today: '2026-12-18',
  checkedAt: '2026-12-18T00:00:00.000Z',
  jurisdictions: [county, school],
  districts: [
    { key: board.districtKey, jurisdictionKey: county.key, name: county.name + ' 002' },
    { key: education.districtKey, jurisdictionKey: school.key, name: school.name },
  ],
  offices: [board, education],
  elections: [],
  tracks: [],
  officeholders: [],
};
const title = 'FIXTURE COUNTY BOARD OF COMMISSIONERS DISTRICT 02';
const tally: ContestTally = {
  contestName: title + ' (DEM)',
  jurisdictionText: 'FIXTURE',
  districtText: 'DISTRICT 02',
  electionLabel: null,
  partyText: 'DEM',
  magnitude: 1,
  writeInTotal: 0,
  candidates: [{ name: 'Fixture Candidate', partyText: 'DEM', writeIn: false, votes: 10 }],
};
const primary = {
  date,
  officeSlug: board.slug,
  key: 'primary-fixture',
  kind: 'primary' as const,
  party: 'democratic',
};
function resolve(t: Partial<ContestTally> = {}, context: Partial<ParseContext> = {}, day = date) {
  return resolveResultContest(
    'NC',
    { ...tally, ...t },
    day,
    url,
    { ...parse, ...context },
    { id: 'nc-enrs' },
  );
}
describe('North Carolina ENRS board primary suffixes', () => {
  it('matches a numbered district or a whole board only through the result source', () => {
    expect(resolve()).toEqual({
      officeSlug: board.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolve({
        contestName: 'FIXTURE COUNTY BOARD OF EDUCATION (REP)',
        districtText: null,
        partyText: 'REP',
        candidates: [{ name: 'Fixture Candidate', partyText: 'REP', writeIn: false, votes: 10 }],
      }),
    ).toEqual({
      officeSlug: education.slug,
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
    expect(resolve({}, {}, '2014-05-06')).toEqual({
      officeSlug: board.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const city = { key: 'census:999997', kind: 'city', name: 'Fixtureville city', parentKey: null };
    const council = {
      slug: 'fixture-city-council-1',
      title: 'Fixtureville city Council, 001',
      jurisdictionKey: city.key,
      districtKey: 'parent_fallback:census:999997:001',
      officeTypeId: 'city-council',
      seats: 1,
      placeholder: false,
    };
    expect(
      resolve(
        {
          contestName: 'CITY OF FIXTUREVILLE CITY COUNCIL DISTRICT 01 (DEM)',
          districtText: 'DISTRICT 01',
          jurisdictionText: 'FIXTURE',
        },
        {
          jurisdictions: [...parse.jurisdictions, city],
          districts: [
            ...parse.districts,
            { key: council.districtKey, jurisdictionKey: city.key, name: 'Fixtureville city 001' },
          ],
          offices: [...parse.offices, council],
        },
      ),
    ).toEqual({
      officeSlug: council.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(resolveOffice(contestRow('NC', tally, date, url), parse)).toBeNull();
    for (const source of [
      undefined,
      { id: 'enhanced-voting' },
      { id: 'nc-enrs', severalPerDate: true },
    ] as const)
      expect(resolveResultContest('NC', tally, date, url, parse, source)).toBeNull();
  });
  it('requires the same party primary whenever the calendar has entries', () => {
    const other = { ...primary, key: 'other', party: 'republican' };
    expect(resolve({}, { elections: [other, primary] })?.electionKey).toBe(primary.key);
    for (const elections of [
      [other],
      [primary, primary],
      [{ ...primary, kind: 'general' as const }],
      [{ ...primary, party: null }],
      [primary, { ...other, kind: 'special' as const }],
    ])
      expect(resolve({}, { elections })).toBeNull();
  });
  it('rejects mixed party, extra notes, nonregular ballots, missing magnitude and conflicting seats', () => {
    for (const change of [
      { partyText: null },
      { partyText: 'REP' },
      { contestName: title + ' (DEM) (REP)' },
      { contestName: title + ' (UNEXPIRED) (DEM)' },
      { contestName: title + ' SPECIAL (DEM)' },
      { contestName: title + ' RUNOFF (DEM)' },
      { contestName: title + ' - DEM' },
      { districtText: 'DISTRICT 03' },
      { jurisdictionText: 'DIFFERENT' },
      { electionLabel: 'Special Primary' },
      { magnitude: null },
      { magnitude: 0 },
      { magnitude: 2 },
      { magnitude: 0.5 },
      { candidates: [] },
    ])
      expect(resolve(change)).toBeNull();
    for (const day of ['2020-06-23', '2024-05-14', '2026-11-03'])
      expect(resolve({}, {}, day)).toBeNull();
    for (const context of [
      { today: '2026-03-02' },
      { state: 'SC' },
      { offices: [board, board] },
      { districts: [] },
      { offices: [{ ...board, seats: null }] },
      { offices: [{ ...board, placeholder: true }] },
      { offices: [{ ...board, title: 'Fixture County Board of Commissioners, 003' }] },
    ])
      expect(resolve({}, context)).toBeNull();
  });
});
