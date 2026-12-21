import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { ContestTally } from '../types.ts';
import { resolveRiGeneral } from './ri.ts';

const house: ContestOffice = {
  slug: 'fixture-house',
  title: 'State Representative, District 1',
  jurisdictionKey: 'state:RI',
  districtKey: 'tiger:sldl:44001',
  officeTypeId: 'state-house',
  seats: 1,
  placeholder: false,
};
const senate: ContestOffice = {
  ...house,
  slug: 'fixture-senate',
  title: 'State Senator, District 1',
  districtKey: 'tiger:sldu:44001',
  officeTypeId: 'state-senate',
};
const parse: ParseContext = {
  state: 'RI',
  today: '2026-12-18',
  checkedAt: '2026-12-18T00:00:00.000Z',
  districts: [],
  jurisdictions: [],
  tracks: [],
  officeholders: [],
  elections: [],
  offices: [house, senate],
};
const tally: ContestTally = {
  contestName: 'Representative in General Assembly District 1',
  districtText: 'District 1',
  jurisdictionText: 'Providence',
  partyText: null,
  electionLabel: 'General Election',
  magnitude: 1,
  writeInTotal: 0,
  candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 5, writeIn: false }],
};
const day = '2024-11-05';

describe('Rhode Island General Assembly placement', () => {
  it('keeps identically numbered chambers separate even when precincts identify one city', () => {
    expect(resolveRiGeneral(tally, day, parse)).toEqual({
      officeSlug: house.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveRiGeneral(
        { ...tally, contestName: 'Senator in General Assembly District 1', jurisdictionText: null },
        '2022-11-08',
        parse,
      )?.officeSlug,
    ).toBe(senate.slug);
  });
  it('requires a matching BOE district, regular general election and one seat', () => {
    for (const change of [
      { contestName: 'Representative in Congress District 1' },
      { contestName: 'Representative District Committee District 1' },
      { contestName: 'Representative in General Assembly District 01' },
      { contestName: tally.contestName + ' unexpired term' },
      { districtText: null },
      { districtText: 'District 2' },
      { partyText: 'DEM' },
      { electionLabel: 'Statewide Primary' },
      { magnitude: null },
      { magnitude: 2 },
    ])
      expect(resolveRiGeneral({ ...tally, ...change }, day, parse)).toBeNull();
    for (const date of ['2023-11-07', '2024-11-06', '2024-09-10', '2020-11-03'])
      expect(resolveRiGeneral(tally, date, parse)).toBeNull();
  });
  it('requires one matching state office, verified by the RI TIGER layer and title', () => {
    for (const change of [
      { officeTypeId: 'state-senate' },
      { districtKey: 'tiger:sldu:44001' },
      { districtKey: 'tiger:sldl:09001' },
      { jurisdictionKey: 'state:CT' },
      { title: 'State Representative, District 2' },
      { placeholder: true },
      { seats: 2 },
    ])
      expect(
        resolveRiGeneral(tally, day, { ...parse, offices: [{ ...house, ...change }] }),
      ).toBeNull();
    expect(
      resolveRiGeneral(tally, day, { ...parse, offices: [house, { ...house, slug: 'other' }] }),
    ).toBeNull();
    expect(resolveRiGeneral(tally, day, { ...parse, state: 'CT' })).toBeNull();
  });
});
