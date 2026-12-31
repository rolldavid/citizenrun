import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as wySource } from '../wy.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './wy.ts';
import { parseWyLocalContestTitle } from './wy.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-3/wy');
const URL_OF = 'https://sos.wyo.gov/Elections/Docs/2024/2024_Wyoming_General_Results.zip';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'wy-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-us-senator-class-2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-us-house',
    title: 'U.S. Representative, Congressional District At-Large',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:cd:5600',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-governor',
    title: 'Governor of Wyoming',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-sos',
    title: 'Wyoming Secretary of State',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-auditor',
    title: 'Wyoming State Auditor',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-treasurer',
    title: 'Wyoming State Treasurer',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wy-spi',
    title: 'Wyoming Superintendent of Public Instruction',
    jurisdictionKey: 'state:WY',
    districtKey: 'tiger:state:56',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'WY',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('Wyoming results contest map', () => {
  it('places measured general and primary federal and statewide contests', async () => {
    const general2024 = await wySource.parse(
      new Uint8Array(readFileSync(join(DIR, '2024_Wyoming_General_Results.zip'))),
      '2024-11-05',
    );
    const find = (list: typeof general2024, name: string, party: string | null = null) => {
      const tally = list.find((t) => t.contestName === name && t.partyText === party);
      if (tally === undefined) throw new Error(`missing tally ${name} ${party ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'WY',
        find(general2024, 'United States Representative'),
        '2024-11-05',
        URL_OF,
        PARSE,
        wySource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'wy-us-house', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'WY',
        find(general2024, 'United States Senator'),
        '2024-11-05',
        URL_OF,
        PARSE,
        wySource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'wy-us-senator-class-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'WY',
        find(general2024, 'United States President'),
        '2024-11-05',
        URL_OF,
        PARSE,
        wySource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();

    const general2020 = await wySource.parse(
      new Uint8Array(readFileSync(join(DIR, '2020_Wyoming_General_Results.zip'))),
      '2020-11-03',
    );
    expect(
      resolveResultContest(
        'WY',
        find(general2020, 'United States Senator'),
        '2020-11-03',
        URL_OF,
        PARSE,
        wySource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'wy-us-senator-class-2',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    const primary2018 = await wySource.parse(
      new Uint8Array(readFileSync(join(DIR, '2018_Wyoming_Primary_Results.zip'))),
      '2018-08-21',
    );
    for (const [name, slug] of [
      ['Governor', 'wy-governor'],
      ['Secretary of State', 'wy-sos'],
      ['State Auditor', 'wy-auditor'],
      ['State Treasurer', 'wy-treasurer'],
      ['Superintendent of Public Instruction', 'wy-spi'],
      ['United States Representative', 'wy-us-house'],
      ['United States Senator', 'wy-us-senator-class-1'],
    ] as const) {
      expect(
        resolveResultContest(
          'WY',
          find(primary2018, name, 'Republican'),
          '2018-08-21',
          URL_OF,
          PARSE,
          wySource,
          EMPTY_INVENTORY,
        ),
        name,
      ).toEqual({
        officeSlug: slug,
        kind: 'primary',
        party: 'republican',
        electionKey: null,
      });
    }
  });

  it('leaves legislative districts to legislative-contest.ts and accepts federal/statewide aliases', () => {
    const baseRow = {
      name: 'Alex Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'House District 1',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-11-05',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(resolveOffice({ ...baseRow, office_text: 'U.S. Senator' }, PARSE)).toBe(
      'wy-us-senator-class-1',
    );
    expect(
      resolveOffice({ ...baseRow, office_text: 'U.S. Representative in Congress' }, PARSE),
    ).toBe('wy-us-house');
    expect(resolveOffice({ ...baseRow, office_text: 'Wyoming Secretary of State' }, PARSE)).toBe(
      'wy-sos',
    );
  });

  it('parses verified Wyoming county, municipal, school, college, special-district, and 2YR unexpired local titles', () => {
    expect(parseWyLocalContestTitle('COUNTY COMMISSIONER', 'Big Horn County')).toMatchObject({
      officeTypeId: 'county-commission',
      unitName: 'Big Horn County',
      shortTerm: false,
    });
    expect(parseWyLocalContestTitle('CNTY CLERK', 'Crook County')).toMatchObject({
      officeTypeId: 'county-clerk',
      unitName: 'Crook County',
    });
    expect(parseWyLocalContestTitle('DIST COURT CLERK', 'Crook County')).toMatchObject({
      officeTypeId: 'county-row-other',
      disambiguator: 'Clerk of District Court',
      unitName: 'Crook County',
    });
    expect(parseWyLocalContestTitle('CO. ATTORNEY', 'Niobrara County')).toMatchObject({
      officeTypeId: 'district-attorney',
      unitName: 'Niobrara County',
    });
    expect(parseWyLocalContestTitle('CLERK OF THE DISTRICT COURT', 'Park County')).toMatchObject({
      officeTypeId: 'county-row-other',
      disambiguator: 'Clerk of District Court',
      unitName: 'Park County',
    });
    expect(parseWyLocalContestTitle('TOWN OF BASIN MAYOR', 'Big Horn County')).toMatchObject({
      officeTypeId: 'mayor',
      unitName: 'BASIN',
    });
    expect(parseWyLocalContestTitle('MAYOR TOWN OF MEETEETSE', 'Park County')).toMatchObject({
      officeTypeId: 'mayor',
      unitName: 'MEETEETSE',
    });
    expect(
      parseWyLocalContestTitle('COUNCIL MEMBER CITY OF CODY WARD 2', 'Park County'),
    ).toMatchObject({
      officeTypeId: 'city-council',
      unitName: 'CODY',
      districtLabel: 'Ward 2',
      shortTerm: false,
    });
    expect(
      parseWyLocalContestTitle('CITY COUNCIL GREEN RIVER WARD III', 'Sweetwater County'),
    ).toMatchObject({
      officeTypeId: 'city-council',
      unitName: 'GREEN RIVER',
      districtLabel: 'Ward 3',
    });
    // 2YR unexpired term stays distinct from the regular 4-year seat.
    expect(
      parseWyLocalContestTitle('TOWN OF BURLINGTON COUNCIL 2YR', 'Big Horn County'),
    ).toMatchObject({
      officeTypeId: 'city-council',
      unitName: 'BURLINGTON',
      shortTerm: true,
      termYears: 2,
    });
    expect(parseWyLocalContestTitle('MOORCROFT COUNCIL MEMBER-2YR', 'Crook County')).toMatchObject({
      officeTypeId: 'city-council',
      unitName: 'MOORCROFT',
      shortTerm: true,
      termYears: 2,
    });
    // Short names and special districts.
    expect(parseWyLocalContestTitle('CCSD - HULETT TRUSTEE', 'Crook County')).toMatchObject({
      officeTypeId: 'school-board',
      unitName: 'Crook County School District 1',
      districtLabel: 'HULETT',
    });
    expect(parseWyLocalContestTitle('CCMSD - AT LARGE TRUSTEE', 'Crook County')).toMatchObject({
      officeTypeId: 'hospital-district-board',
      unitName: 'Crook County Medical Services District',
    });
    expect(parseWyLocalContestTitle('CCNRD - RURAL', 'Crook County')).toMatchObject({
      officeTypeId: 'soil-water-conservation-board',
      unitName: 'Crook County Natural Resource District',
      districtLabel: 'RURAL',
    });
    expect(parseWyLocalContestTitle('CCSCSD TRUSTEE', 'Crook County')).toMatchObject({
      officeTypeId: 'special-district-other',
      unitName: 'Crook County Senior Citizens Service District',
    });
    expect(parseWyLocalContestTitle('NCSD 1 TTEE AT-LARGE', 'Niobrara County')).toMatchObject({
      officeTypeId: 'school-board',
      unitName: 'Niobrara County School District 1',
    });
    expect(
      parseWyLocalContestTitle('NWC TRUSTEE SUBDISTRICT A - POWELL', 'Park County'),
    ).toMatchObject({
      officeTypeId: 'community-college-board',
      unitName: 'Northwest College',
      districtLabel: 'SUBDISTRICT A - POWELL',
    });
    expect(
      parseWyLocalContestTitle('SW SCHOOL DIST #1 2YR RS AREA', 'Sweetwater County'),
    ).toMatchObject({
      officeTypeId: 'school-board',
      unitName: 'Sweetwater County School District 1',
      shortTerm: true,
      termYears: 2,
    });
    expect(
      parseWyLocalContestTitle('DISTRICT DIRECTOR MEETEETSE MUSUEM', 'Park County'),
    ).toMatchObject({
      officeTypeId: 'special-district-other',
      unitName: 'MEETEETSE Museum District',
    });
  });

  it('resolves county-scoped Wyoming local titles against ParseContext offices and disambiguates County Clerk vs Clerk of District Court', () => {
    const localParse: ParseContext = {
      ...PARSE,
      offices: [
        ...OFFICES,
        {
          slug: 'wy-big-horn-county-clerk',
          title: 'Big Horn County Clerk',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:county:56003',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wy-big-horn-county-clerk-of-district-court',
          title: 'Big Horn County Clerk of District Court',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:county:56003',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wy-big-horn-county-coroner',
          title: 'Big Horn County Coroner',
          jurisdictionKey: 'census:100001',
          districtKey: 'tiger:county:56003',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wy-basin-town-mayor',
          title: 'Basin town Mayor',
          jurisdictionKey: 'census:100002',
          districtKey: 'tiger:place:5605320',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const row = (office_text: string, jurisdiction_text = 'Big Horn County') => ({
      name: 'Jordan Ellis',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text,
      district_text: null,
      jurisdiction_text,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2026-11-03',
      source_url:
        'https://www.bighorncountywy.gov/images/Official_General_Election_Summary_Report_2026.pdf',
    });

    expect(resolveOffice(row('COUNTY CLERK'), localParse)).toBe('wy-big-horn-county-clerk');
    expect(resolveOffice(row('CLERK OF DISTRICT COURT'), localParse)).toBe(
      'wy-big-horn-county-clerk-of-district-court',
    );
    expect(resolveOffice(row('COUNTY CORONER'), localParse)).toBe('wy-big-horn-county-coroner');
    expect(resolveOffice(row('TOWN OF BASIN MAYOR'), localParse)).toBe('wy-basin-town-mayor');
  });
});
