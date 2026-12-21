import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { ContestTally } from '../types.ts';
import { resolveOffice, resolveRiGeneral } from './ri.ts';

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

  it('places federal and statewide executive contests through the RI results contest map', () => {
    const swParse: ParseContext = {
      ...parse,
      offices: [
        ...parse.offices,
        {
          slug: 'ri-cd-1',
          title: 'U.S. Representative, Congressional District 1',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:cd:4401',
          officeTypeId: 'us-house',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-us-senate-1',
          title: 'U.S. Senator, Class 1',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:state:44',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-governor',
          title: 'Governor of Rhode Island',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:state:44',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const row = (office: string, election_date = '2024-11-05') => ({
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: office,
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date,
      source_url: 'https://example.test/ri',
    });
    expect(resolveOffice(row('Representative in Congress District 1'), swParse)).toBe('ri-cd-1');
    expect(
      resolveOffice(row('Representative in Congress District 1', '2020-11-03'), swParse),
    ).toBeNull();
    expect(resolveOffice(row('Senator in Congress'), swParse)).toBe('ri-us-senate-1');
    expect(resolveOffice(row('Governor', '2022-11-08'), swParse)).toBe('ri-governor');
  });
});
