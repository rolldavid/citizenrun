import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { foldUnitName } from '../../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../../stages/contests/resolve.ts';
import { SOURCE as nmSource } from '../nm.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { placeNmContestForInventory, resolveOffice, resolveOfficeWithSeat } from './nm.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-2/nm');
const URL_OF = 'https://nm.elstats.civera.com/api/download_search.csv';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nm-us-house-2',
    title: 'U.S. Representative, Congressional District 2',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:cd:3502',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:state:35',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-governor',
    title: 'Governor of New Mexico',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:state:35',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-bernalillo-commissioner-2',
    title: 'Bernalillo County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:170355',
    districtKey: 'parent_fallback:census:170355:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-chaves-commissioner-2',
    title: 'Chaves County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:170358',
    districtKey: 'parent_fallback:census:170358:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-bernalillo-clerk',
    title: 'Bernalillo County Clerk',
    jurisdictionKey: 'census:170355',
    districtKey: 'tiger:county:35001',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'NM',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [
    { key: 'census:170355', kind: 'county', name: 'Bernalillo County', parentKey: 'state:NM' },
    { key: 'census:170358', kind: 'county', name: 'Chaves County', parentKey: 'state:NM' },
  ],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('New Mexico results contest map', () => {
  it('places measured 2024 primary congressional and county commission contests', async () => {
    const primary = await nmSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'download_search-2024-06-04.csv'))),
      '2024-06-04',
    );
    const find = (name: string, district: string | null, party: string | null) => {
      const tally = primary.find(
        (t) => t.contestName === name && t.districtText === district && t.partyText === party,
      );
      if (tally === undefined) throw new Error(`missing tally ${name} ${district ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'NM',
        find('United States Representative', '2', 'Democratic'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-us-house-2',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('United States Representative', '2', 'Republican'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-us-house-2',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('County Commissioner', 'Bernalillo - 2', 'Democratic'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-bernalillo-commissioner-2',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('County Commissioner', 'Chaves - 2', 'Republican'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-chaves-commissioner-2',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
  });

  it('refuses pre-2022 districts, mismatched counties, and leaves legislative contests to southern-contest.ts', () => {
    const row = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'United States Representative',
      district_text: '2',
      jurisdiction_text: null,
      party: 'democratic',
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-06-04',
      source_url: URL_OF,
    };
    expect(resolveOffice({ ...row, election_date: '2020-06-02' }, PARSE)).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Commissioner',
          district_text: 'Bernalillo - 2',
          jurisdiction_text: 'Chaves',
        },
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Commissioner',
          district_text: 'Bernalillo - 2',
          jurisdiction_text: 'Bernalillo',
          election_date: '2020-06-02',
        },
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice({ ...row, office_text: 'State Representative', district_text: '8' }, PARSE),
    ).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Clerk',
          district_text: null,
          jurisdiction_text: 'Bernalillo',
        },
        PARSE,
      ),
    ).toBe('nm-bernalillo-clerk');
    expect(resolveOffice({ ...row, office_text: 'Governor', district_text: null }, PARSE)).toBe(
      'nm-governor',
    );
    expect(
      resolveOffice({ ...row, office_text: 'United States Senator', district_text: null }, PARSE),
    ).toBe('nm-us-senator-class-1');
  });

  it('places odd-year Local Election Act contests from the measured 2023 download and delegates past southern-contest.ts', async () => {
    const local2023 = await nmSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'download_search-2023-11-07.csv'))),
      '2023-11-07',
    );
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:350001', kind: 'city', name: 'Sunland Park city', parentKey: 'state:NM' },
        { key: 'census:350002', kind: 'city', name: 'Angel Fire village', parentKey: 'state:NM' },
        { key: 'census:350003', kind: 'city', name: 'Chama village', parentKey: 'state:NM' },
        {
          key: 'census:350004',
          kind: 'special_district',
          name: 'Carrizozo Soil and Water Conservation District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350005',
          kind: 'special_district',
          name: 'Ciudad Soil and Water Conservation District',
          parentKey: 'state:NM',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nm-sunland-park-council-5',
          title: 'Sunland Park city Council, District 5',
          jurisdictionKey: 'census:350001',
          districtKey: 'parent_fallback:census:350001:district-5',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-angel-fire-judge',
          title: 'Angel Fire village Municipal Judge',
          jurisdictionKey: 'census:350002',
          districtKey: 'tiger:place:3503470',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-chama-council',
          title: 'Chama village Governing Body',
          jurisdictionKey: 'census:350003',
          districtKey: 'tiger:place:3514110',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'nm-carrizozo-swcd',
          title: 'Carrizozo Soil and Water Conservation District Board of Supervisors',
          jurisdictionKey: 'census:350004',
          districtKey: 'census:350004',
          officeTypeId: 'soil-water-conservation-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-ciudad-swcd',
          title: 'Ciudad Soil and Water Conservation District Board of Supervisors',
          jurisdictionKey: 'census:350005',
          districtKey: 'census:350005',
          officeTypeId: 'soil-water-conservation-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    const resolve = (name: string) => {
      const tally = local2023.find((t) => t.contestName === name);
      if (tally === undefined) throw new Error(`missing tally ${name}`);
      return resolveResultContest(
        'NM',
        tally,
        '2023-11-07',
        URL_OF,
        localParse,
        nmSource,
        EMPTY_INVENTORY,
      );
    };
    expect(resolve('City Councilor')).toEqual({
      officeSlug: 'nm-sunland-park-council-5',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('Municipal Judge')).toEqual({
      officeSlug: 'nm-angel-fire-judge',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('Village Councilor At Large')).toEqual({
      officeSlug: 'nm-chama-council',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('Soil-Water Supervisor')).toEqual({
      officeSlug: 'nm-carrizozo-swcd',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // Landowner seats resolve onto the SWCD board of supervisors office.
    expect(resolve('Soil-Water Supervisor Landowner')).toEqual({
      officeSlug: 'nm-ciudad-swcd',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('places City/Town/Village mayors, compound school districts, community colleges, and special districts', () => {
    const richParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:350010', kind: 'city', name: 'Albuquerque city', parentKey: 'state:NM' },
        {
          key: 'census:350011',
          kind: 'school_district',
          name: 'Albuquerque Public Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350012',
          kind: 'school_district',
          name: 'Belen Consolidated Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350013',
          kind: 'school_district',
          name: 'Central New Mexico Community College',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350014',
          kind: 'special_district',
          name: 'Artesia Special Hospital District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350015',
          kind: 'special_district',
          name: 'Alto Lakes Water and Sanitation District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350016',
          kind: 'special_district',
          name: 'Albuquerque Metropolitan Arroyo Flood Control Authority',
          parentKey: 'state:NM',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nm-albuquerque-mayor',
          title: 'Albuquerque city Mayor',
          jurisdictionKey: 'census:350010',
          districtKey: 'tiger:place:3502000',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-abq-school-3',
          title: 'Albuquerque Public Schools Board of Education, District 3',
          jurisdictionKey: 'census:350011',
          districtKey: 'parent_fallback:census:350011:district-3',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-belen-school-4',
          title: 'Belen Consolidated Schools Board of Education, District 4',
          jurisdictionKey: 'census:350012',
          districtKey: 'parent_fallback:census:350012:district-4',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-cnm-board-1',
          title: 'Central New Mexico Community College Board, District 1',
          jurisdictionKey: 'census:350013',
          districtKey: 'parent_fallback:census:350013:district-1',
          officeTypeId: 'community-college-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-artesia-hospital',
          title: 'Artesia Special Hospital District Board of Trustees',
          jurisdictionKey: 'census:350014',
          districtKey: 'census:350014',
          officeTypeId: 'hospital-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-alto-lakes-water',
          title: 'Alto Lakes Water and Sanitation District Board of Directors',
          jurisdictionKey: 'census:350015',
          districtKey: 'census:350015',
          officeTypeId: 'water-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-amafca-3',
          title: 'Albuquerque Metropolitan Arroyo Flood Control Authority Director, District 3',
          jurisdictionKey: 'census:350016',
          districtKey: 'parent_fallback:census:350016:district-3',
          officeTypeId: 'special-district-other',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const mk = (office_text: string, district_text: string) =>
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text,
          jurisdiction_text: null,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2025-11-04',
          source_url: URL_OF,
        },
        richParse,
      );

    expect(mk('City Mayor', 'Albuquerque')).toBe('nm-albuquerque-mayor');
    expect(mk('School Board Member', 'Albuquerque Municipal - 3')).toBe('nm-abq-school-3');
    expect(mk('School Board Member', 'Belen Consolidated - 87-4')).toBe('nm-belen-school-4');
    expect(mk('College Board Member', 'Central New Mexico Community - 1')).toBe('nm-cnm-board-1');
    expect(mk('Hospital District Board of Directors', 'Artesia - 4')).toBe('nm-artesia-hospital');
    expect(mk('Water-Sanitation Director', 'Alto Lakes')).toBe('nm-alto-lakes-water');
    expect(
      mk('Flood Control Authority Board of Directors', 'Albuquerque Metropolitan Arroyo - 3'),
    ).toBe('nm-amafca-3');

    // County row offices where Civera repeats county name in district_text, plus NM courts & term modifiers.
    const courtParse: ParseContext = {
      ...richParse,
      offices: [
        ...richParse.offices,
        {
          slug: 'nm-bernalillo-sheriff',
          title: 'Bernalillo County Sheriff',
          jurisdictionKey: 'census:170355',
          districtKey: 'tiger:county:35001',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-bernalillo-probate',
          title: 'Bernalillo County Probate Judge',
          jurisdictionKey: 'census:170355',
          districtKey: 'tiger:county:35001',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-chaves-magistrate',
          title: 'Magistrate Judge, Chaves County',
          jurisdictionKey: 'census:170358',
          districtKey: 'tiger:county:35005',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'nm-bernalillo-metro',
          title: 'Metropolitan Court Judge, Bernalillo County',
          jurisdictionKey: 'census:170355',
          districtKey: 'tiger:county:35001',
          officeTypeId: 'trial-judge',
          seats: 19,
          placeholder: false,
        },
        {
          slug: 'nm-district-court-2',
          title: 'Judge of the Second Judicial District Court',
          jurisdictionKey: 'state:NM',
          districtKey: 'county_union:NM:judicial-district-2',
          officeTypeId: 'trial-judge',
          seats: 27,
          placeholder: false,
        },
        {
          slug: 'nm-supreme-court',
          title: 'Justice of the Supreme Court',
          jurisdictionKey: 'state:NM',
          districtKey: 'tiger:state:35',
          officeTypeId: 'state-appellate-judge',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    const mkCourt = (
      office_text: string,
      district_text: string | null,
      jurisdiction_text: string | null = null,
      election_date = '2024-11-05',
    ) =>
      resolveOffice(
        {
          name: 'Synthetic Candidate',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text,
          jurisdiction_text,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date,
          source_url: URL_OF,
        },
        courtParse,
      );
    // Civera populates district_text === county name on countywide offices.
    expect(mkCourt('County Clerk', 'Bernalillo', 'Bernalillo')).toBe('nm-bernalillo-clerk');
    expect(mkCourt('County Sheriff', 'Bernalillo', 'Bernalillo')).toBe('nm-bernalillo-sheriff');
    expect(mkCourt('County Probate Judge', 'Bernalillo', 'Bernalillo')).toBe(
      'nm-bernalillo-probate',
    );
    expect(mkCourt('County Commissioner', 'District 2', 'Bernalillo')).toBe(
      'nm-bernalillo-commissioner-2',
    );
    expect(mkCourt('Magistrate Judge', 'Chaves - Division 1', 'Chaves')).toBe(
      'nm-chaves-magistrate',
    );
    expect(mkCourt('Metropolitan Court Judge', 'Bernalillo - Division 4', 'Bernalillo')).toBe(
      'nm-bernalillo-metro',
    );
    expect(
      mkCourt('District Court Judge', '2nd Judicial District - Division 3', 'Bernalillo'),
    ).toBe('nm-district-court-2');
    expect(mkCourt('Justice of the Supreme Court', 'Position 1', null)).toBe('nm-supreme-court');
    expect(mkCourt('City Mayor 4 Year Term', 'Albuquerque', null, '2025-11-04')).toBe(
      'nm-albuquerque-mayor',
    );
  });

  it('places merged countywide magistrates, by-district Lea/San Juan divisions, and Public Education Commission variants', () => {
    const nmParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:170368', kind: 'county', name: 'Lea County', parentKey: 'state:NM' },
        { key: 'census:170371', kind: 'county', name: 'Quay County', parentKey: 'state:NM' },
        { key: 'census:213102', kind: 'county', name: 'San Juan County', parentKey: 'state:NM' },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nm-chaves-county-magistrate-judge',
          title: 'Chaves County Magistrate Judge',
          jurisdictionKey: 'census:170358',
          districtKey: 'tiger:county:35005',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'nm-quay-county-magistrate-judge',
          title: 'Quay County Magistrate Judge',
          jurisdictionKey: 'census:170371',
          districtKey: 'tiger:county:35037',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-lea-county-magistrate-judge-division-1',
          title: 'Lea County Magistrate Judge, Division 1',
          jurisdictionKey: 'census:170368',
          districtKey: 'parent_fallback:census:170368:division-1',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-lea-county-magistrate-judge-division-2',
          title: 'Lea County Magistrate Judge, Division 2',
          jurisdictionKey: 'census:170368',
          districtKey: 'parent_fallback:census:170368:division-2',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-san-juan-county-magistrate-judge-division-4',
          title: 'San Juan County Magistrate Judge, Division 4',
          jurisdictionKey: 'census:213102',
          districtKey: 'parent_fallback:census:213102:division-4',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-san-juan-county-magistrate-judge-division-5',
          title: 'San Juan County Magistrate Judge, Division 5',
          jurisdictionKey: 'census:213102',
          districtKey: 'parent_fallback:census:213102:division-5',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-new-mexico-public-education-commission-district-2',
          title: 'Public Education Commission, District 2',
          jurisdictionKey: 'state:NM',
          districtKey: 'parent_fallback:state:NM:district-2',
          officeTypeId: 'state-education-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-new-mexico-public-education-commission-district-7',
          title: 'Public Education Commission, District 7',
          jurisdictionKey: 'state:NM',
          districtKey: 'parent_fallback:state:NM:district-7',
          officeTypeId: 'state-education-board',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    const mk = (
      office_text: string,
      district_text: string | null,
      jurisdiction_text: string | null = null,
      election_date = '2026-11-03',
    ) =>
      resolveOffice(
        {
          name: 'Synthetic Candidate',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text,
          jurisdiction_text,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date,
          source_url: URL_OF,
        },
        nmParse,
      );

    // Merged at-large magistrate tally (district_text: null) and single-seat Quay magistrate.
    expect(mk('Magistrate Judge', null, 'Chaves')).toBe('nm-chaves-county-magistrate-judge');
    expect(mk('Magistrate Judge', 'MAGISTRATE', 'Quay')).toBe('nm-quay-county-magistrate-judge');
    // By-district Lea and San Juan divisions, including leading-zero division labels and county-in-district/title.
    expect(mk('Magistrate Judge', 'Division 04', 'San Juan')).toBe(
      'nm-san-juan-county-magistrate-judge-division-4',
    );
    expect(mk('San Juan County Magistrate Judge Division 04', null, null)).toBe(
      'nm-san-juan-county-magistrate-judge-division-4',
    );
    expect(mk('Magistrate Judge', 'Lea - Division 2', null)).toBe(
      'nm-lea-county-magistrate-judge-division-2',
    );
    // Mismatched county is rejected.
    expect(mk('Magistrate Judge', 'Chaves - Division 1', 'Bernalillo')).toBeNull();

    // Public Education Commission (official CSV & ElectionStats variants) and pre-2022 guard.
    expect(mk('Public Education Commissioner', 'DISTRICT 02')).toBe(
      'nm-new-mexico-public-education-commission-district-2',
    );
    expect(mk('PUBLIC EDUCATION COMMISSION', '02')).toBe(
      'nm-new-mexico-public-education-commission-district-2',
    );
    expect(mk('Public Education Commissioner - District 7', null)).toBe(
      'nm-new-mexico-public-education-commission-district-7',
    );
    expect(mk('Member of the Public Education Commission', 'PEC District 7')).toBe(
      'nm-new-mexico-public-education-commission-district-7',
    );
    expect(mk('Public Education Commissioner', 'DISTRICT 02', null, '2020-11-03')).toBeNull();

    // Official CSV U.S. Representative with DISTRICT 02 and county-prefixed row office.
    expect(mk('UNITED STATES REPRESENTATIVE', 'DISTRICT 02')).toBe('nm-us-house-2');
    expect(mk('Bernalillo County Clerk', null, 'Bernalillo')).toBe('nm-bernalillo-clerk');
  });

  it('places official NM local file labels for schools, colleges, cities, SWCDs, water, hospital, and flood control', () => {
    const officialParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        {
          key: 'census:350101',
          kind: 'school_district',
          name: 'Dora Consolidated Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350102',
          kind: 'school_district',
          name: 'Los Lunas Public Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350103',
          kind: 'school_district',
          name: 'Truth or Consequences Municipal Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350104',
          kind: 'school_district',
          name: 'Belen Consolidated Schools',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350105',
          kind: 'school_district',
          name: 'Luna Community College',
          parentKey: 'state:NM',
        },
        { key: 'census:350201', kind: 'city', name: 'Deming city', parentKey: 'state:NM' },
        { key: 'census:350202', kind: 'city', name: 'Mosquero village', parentKey: 'state:NM' },
        { key: 'census:350203', kind: 'city', name: 'Alamogordo city', parentKey: 'state:NM' },
        { key: 'census:350204', kind: 'city', name: 'Clovis city', parentKey: 'state:NM' },
        { key: 'census:350205', kind: 'city', name: 'Tucumcari city', parentKey: 'state:NM' },
        { key: 'census:350206', kind: 'city', name: 'Rio Rancho city', parentKey: 'state:NM' },
        {
          key: 'census:350301',
          kind: 'special_district',
          name: 'DeBaca County Soil and Water Conservation District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350302',
          kind: 'special_district',
          name: 'Ute Creek Soil and Water Conservation District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350303',
          kind: 'special_district',
          name: 'Southern Sandoval County Arroyo Flood Control Authority',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350304',
          kind: 'special_district',
          name: 'Roosevelt County Special Hospital District',
          parentKey: 'state:NM',
        },
        {
          key: 'census:350305',
          kind: 'special_district',
          name: 'Eldorado Area Water and Sanitation District',
          parentKey: 'state:NM',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nm-dora-school',
          title: 'Dora Consolidated Schools Board of Education',
          jurisdictionKey: 'census:350101',
          districtKey: 'tiger:unsd:3500780',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-los-lunas-school-3',
          title: 'Los Lunas Public Schools Board of Education, District 3',
          jurisdictionKey: 'census:350102',
          districtKey: 'parent_fallback:census:350102:district-3',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-torc-school',
          title: 'Truth or Consequences Municipal Schools Board of Education',
          jurisdictionKey: 'census:350103',
          districtKey: 'tiger:unsd:3502610',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-belen-school-2',
          title: 'Belen Consolidated Schools Board of Education, District 2',
          jurisdictionKey: 'census:350104',
          districtKey: 'parent_fallback:census:350104:district-2',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-luna-cc-4',
          title: 'Luna Community College Board, District 4',
          jurisdictionKey: 'census:350105',
          districtKey: 'parent_fallback:census:350105:district-4',
          officeTypeId: 'community-college-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-deming-council',
          title: 'Deming city Governing Body',
          jurisdictionKey: 'census:350201',
          districtKey: 'tiger:place:3520270',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'nm-mosquero-mayor',
          title: 'Mosquero village Mayor',
          jurisdictionKey: 'census:350202',
          districtKey: 'tiger:place:3550300',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-alamogordo-council',
          title: 'Alamogordo city Governing Body',
          jurisdictionKey: 'census:350203',
          districtKey: 'tiger:place:3501780',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'nm-clovis-council',
          title: 'Clovis city Governing Body',
          jurisdictionKey: 'census:350204',
          districtKey: 'tiger:place:3516420',
          officeTypeId: 'city-council',
          seats: 8,
          placeholder: false,
        },
        {
          slug: 'nm-tucumcari-council',
          title: 'Tucumcari city Governing Body',
          jurisdictionKey: 'census:350205',
          districtKey: 'tiger:place:3579840',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-rio-rancho-council-2',
          title: 'Rio Rancho city City Council, District 2',
          jurisdictionKey: 'census:350206',
          districtKey: 'parent_fallback:census:350206:district-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-debaca-swcd',
          title: 'DeBaca County Soil and Water Conservation District Board of Supervisors',
          jurisdictionKey: 'census:350301',
          districtKey: 'census:350301',
          officeTypeId: 'soil-water-conservation-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-ute-creek-swcd',
          title: 'Ute Creek Soil and Water Conservation District Board of Supervisors',
          jurisdictionKey: 'census:350302',
          districtKey: 'census:350302',
          officeTypeId: 'soil-water-conservation-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-sscafca',
          title: 'Southern Sandoval County Arroyo Flood Control Authority Board of Directors',
          jurisdictionKey: 'census:350303',
          districtKey: 'census:350303',
          officeTypeId: 'special-district-other',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-roosevelt-hospital',
          title: 'Roosevelt County Special Hospital District Board of Trustees',
          jurisdictionKey: 'census:350304',
          districtKey: 'census:350304',
          officeTypeId: 'hospital-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nm-eldorado-water',
          title: 'Eldorado Area Water and Sanitation District Board of Directors',
          jurisdictionKey: 'census:350305',
          districtKey: 'census:350305',
          officeTypeId: 'water-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    const mkOff = (
      office_text: string,
      district_text: string | null,
      jurisdiction_text: string | null = null,
    ) =>
      resolveOffice(
        {
          name: 'Fixture',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text,
          district_text,
          jurisdiction_text,
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2025-11-04',
          source_url: 'https://electionresults.sos.nm.gov/resultsCSV.aspx?eid=2897',
        },
        officialParse,
      );

    // Schools: non-division school numbers (Dora 60-1), ED DIST 6nn, aliases (T or C), LUNA vs LOS LUNAS.
    expect(mkOff('SCHOOL BOARD MEMBER', 'DORA 60-1')).toBe('nm-dora-school');
    expect(mkOff('SCHOOL BOARD MEMBER', 'T OR C SCHOOL DIST')).toBe('nm-torc-school');
    expect(mkOff('SCHOOL BOARD MEMBER', 'BELEN ED DIST 602')).toBe('nm-belen-school-2');
    expect(mkOff('SCHOOL BOARD MEMBER', 'LOS LUNAS 3')).toBe('nm-los-lunas-school-3');
    // LUNA (Community College) must never cross-match LOS LUNAS Schools.
    expect(mkOff('SCHOOL BOARD MEMBER', 'LUNA 3')).toBeNull();
    expect(mkOff('COLLEGE BOARD MEMBER', 'LUNA COMM COLL DIST 4')).toBe('nm-luna-cc-4');

    // Cities: 3-digit codes, ALAMO CITY, CITY COMM DIST (Curry/Quay), at-large fallback vs strict Rio Rancho.
    expect(mkOff('MAYOR', '031 MOSQUERO')).toBe('nm-mosquero-mayor');
    expect(mkOff('CITY COUNCILOR', '113 DEMING DISTRICT 2')).toBe('nm-deming-council');
    expect(mkOff('CITY COMMISSIONER', 'ALAMO CITY DIST 3')).toBe('nm-alamogordo-council');
    expect(mkOff('CITY COMMISSIONER', 'CITY COMM DIST 1', 'Curry')).toBe('nm-clovis-council');
    expect(mkOff('CITY COMMISSIONER', 'CITY COMM DIST 4', 'Quay')).toBe('nm-tucumcari-council');
    expect(mkOff('CITY COUNCILOR DISTRICT 2', 'CITY OF RIO RANCHO')).toBe(
      'nm-rio-rancho-council-2',
    );
    expect(mkOff('CITY COUNCILOR DISTRICT 9', 'CITY OF RIO RANCHO')).toBeNull();

    // SWCDs (including landowner + BOARD + Census aliases), flood control, hospital, water/sanitation.
    expect(mkOff('SOIL & WATER CONSERVATION BOARD', 'DE BACA')).toBe('nm-debaca-swcd');
    expect(mkOff('SOIL AND WATER SUPERVISOR LANDOWNER', 'UTE CREEK SWCD')).toBe(
      'nm-ute-creek-swcd',
    );
    expect(mkOff('FLOOD CONTROL AUTHORITY DIRECTOR', 'SSCAFCA')).toBe('nm-sscafca');
    expect(mkOff('SPECIAL HOSPITAL DISTRICT TRUSTEE', 'ROOSEVELT COUNTY HOSPITAL')).toBe(
      'nm-roosevelt-hospital',
    );
    expect(mkOff('WATER AND SANITATION DIRECTOR', 'ELDORADO AREA WSD')).toBe('nm-eldorado-water');
  });

  it('places districted county commissioners on single whole-board NM county offices with distinct district seatKeys', () => {
    const boardParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:350017', kind: 'county', name: 'Grant County', parentKey: 'state:NM' },
        { key: 'census:350029', kind: 'county', name: 'Luna County', parentKey: 'state:NM' },
        { key: 'census:350009', kind: 'county', name: 'Curry County', parentKey: 'state:NM' },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'nm-grant-county-board-of-county-commissioners',
          title: 'Grant County Board of County Commissioners',
          jurisdictionKey: 'census:350017',
          districtKey: 'tiger:county:35017',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-luna-county-board-of-county-commissioners',
          title: 'Luna County Board of County Commissioners',
          jurisdictionKey: 'census:350029',
          districtKey: 'tiger:county:35029',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nm-curry-county-board-of-county-commissioners',
          title: 'Curry County Board of County Commissioners',
          jurisdictionKey: 'census:350009',
          districtKey: 'tiger:county:35009',
          officeTypeId: 'county-commission',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    const mkBoardTally = (
      contestName: string,
      districtText: string | null,
      jurisdictionText: string,
    ) => ({
      contestName,
      districtText,
      jurisdictionText,
      partyText: null,
      electionLabel: 'General',
      magnitude: 1,
      candidates: [
        { name: 'Morgan Sample', partyText: 'DEM', votes: 2100, writeIn: false },
        { name: 'Casey Sample', partyText: 'REP', votes: 1850, writeIn: false },
      ],
      writeInTotal: 0,
    });

    expect(
      resolveResultContest(
        'NM',
        mkBoardTally('County Commissioner', 'District 1', 'Grant'),
        '2026-11-03',
        'https://electionresults.sos.nm.gov/resultsCSV.aspx?eid=2917',
        boardParse,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-grant-county-board-of-county-commissioners',
      kind: 'general',
      party: null,
      electionKey: null,
      seatKey: 'district-1',
    });

    expect(
      resolveResultContest(
        'NM',
        mkBoardTally('County Commissioner District 02', null, 'Grant'),
        '2026-11-03',
        'https://electionresults.sos.nm.gov/resultsCSV.aspx?eid=2917',
        boardParse,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-grant-county-board-of-county-commissioners',
      kind: 'general',
      party: null,
      electionKey: null,
      seatKey: 'district-2',
    });

    expect(
      resolveOfficeWithSeat(
        {
          name: 'Morgan Sample',
          first_name: null,
          middle_name: null,
          last_name: null,
          suffix: null,
          office_text: 'County Commissioner',
          district_text: 'Luna - 3',
          jurisdiction_text: 'Luna',
          party: null,
          filed_on: null,
          status: 'filed',
          election_date: '2026-11-03',
          source_url: URL_OF,
        },
        boardParse,
      ),
    ).toEqual({
      officeSlug: 'nm-luna-county-board-of-county-commissioners',
      seatLabel: 'district-3',
    });

    expect(
      resolveResultContest(
        'NM',
        mkBoardTally('County Commissioner - District 4', 'CURRY COUNTY COMMISSION DIST 4', 'Curry'),
        '2026-11-03',
        'https://electionresults.sos.nm.gov/resultsCSV.aspx?eid=2917',
        boardParse,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-curry-county-board-of-county-commissioners',
      kind: 'general',
      party: null,
      electionKey: null,
      seatKey: 'district-4',
    });
  });

  it('places official NM local and county canvass titles for Stage 3b inventory while excluding statewide/federal contests', () => {
    const mkUnit = (
      key: string,
      kind: UnitIndexEntry['kind'],
      name: string,
      countyGeoids: readonly string[] = [],
    ): UnitIndexEntry => ({
      key,
      kind,
      name,
      folded: foldUnitName(name, []),
      countyGeoids,
      active: true,
    });
    const units: readonly UnitIndexEntry[] = [
      mkUnit('census:350017', 'county', 'Grant County', ['35017']),
      mkUnit('census:350101', 'city', 'Wagon Mound village', ['35033']),
      mkUnit('census:350102', 'city', 'Mosquero village', ['35021']),
      mkUnit('census:350103', 'city', 'Angel Fire village', ['35007']),
      mkUnit('census:350201', 'school_district', 'Dora Consolidated Schools', ['35041']),
      mkUnit('census:350202', 'school_district', 'Belen Consolidated Schools', ['35061']),
      mkUnit(
        'census:350301',
        'special_district',
        'DeBaca County Soil and Water Conservation District',
        ['35011'],
      ),
      mkUnit('census:350302', 'special_district', 'Eldorado Area Water and Sanitation District', [
        '35049',
      ]),
      mkUnit('census:350303', 'special_district', 'Roosevelt County Special Hospital District', [
        '35041',
      ]),
      mkUnit(
        'census:350304',
        'special_district',
        'Southern Sandoval County Arroyo Flood Control Authority',
        ['35043'],
      ),
    ];

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'Councilor At Large',
          districtText: 'WAGON MOUND',
          jurisdictionText: 'Mora',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350101',
      officeTypeId: 'city-council',
      label: null,
      title: 'Council',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'MAYOR',
          districtText: '031 MOSQUERO',
          jurisdictionText: 'Harding',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350102',
      officeTypeId: 'mayor',
      label: null,
      title: 'Mayor',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'MEMBER OF THE BOARD OF EDUCATION',
          districtText: 'BELEN CONSOLIDATED SCHOOL DISTRICT 87-5',
          jurisdictionText: 'Valencia',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350202',
      officeTypeId: 'school-board',
      label: null,
      title: 'Board of Education',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'SCHOOL BOARD MEMBER',
          districtText: 'DORA 60-1',
          jurisdictionText: 'Roosevelt',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350201',
      officeTypeId: 'school-board',
      label: null,
      title: 'Board of Education',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'MUNICIPAL JUDGE',
          districtText: 'ANGEL FIRE - 600',
          jurisdictionText: 'Colfax',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350103',
      officeTypeId: 'trial-judge',
      label: null,
      title: 'Municipal Judge',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'SOIL & WATER CONSERVATION BOARD',
          districtText: 'DE BACA',
          jurisdictionText: null,
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350301',
      officeTypeId: 'soil-water-conservation-board',
      label: null,
      title: 'Board of Supervisors',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'WATER AND SANITATION DIRECTOR',
          districtText: 'ELDORADO AREA WSD',
          jurisdictionText: null,
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350302',
      officeTypeId: 'water-district-board',
      label: null,
      title: 'Board of Directors',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'SPECIAL HOSPITAL DISTRICT TRUSTEE',
          districtText: 'ROOSEVELT COUNTY HOSPITAL',
          jurisdictionText: null,
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350303',
      officeTypeId: 'hospital-district-board',
      label: null,
      title: 'Board of Trustees',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'FLOOD CONTROL AUTHORITY DIRECTOR',
          districtText: 'SSCAFCA',
          jurisdictionText: null,
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350304',
      officeTypeId: 'special-district-other',
      label: null,
      title: 'Board of Directors',
    });

    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'COUNTY COMMISSIONER DISTRICT 1',
          districtText: 'DISTRICT 1',
          jurisdictionText: 'Grant',
        },
        units,
      ),
    ).toEqual({
      unitKey: 'census:350017',
      officeTypeId: 'county-commission',
      label: 'DISTRICT 1',
      title: 'Board of County Commissioners',
    });

    // Statewide, federal, legislative, and non-NM-SOS sources stay excluded.
    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'Governor',
          districtText: null,
          jurisdictionText: null,
        },
        units,
      ),
    ).toBeNull();
    expect(
      placeNmContestForInventory(
        {
          source: 'nm-sos-results',
          officeText: 'United States Representative',
          districtText: 'District 2',
          jurisdictionText: null,
        },
        units,
      ),
    ).toBeNull();
    expect(
      placeNmContestForInventory(
        {
          source: 'medsl',
          officeText: 'Councilor At Large',
          districtText: 'WAGON MOUND',
          jurisdictionText: 'Mora',
        },
        units,
      ),
    ).toBeNull();
  });
});
