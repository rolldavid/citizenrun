import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ne.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture One',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://electionresults.nebraska.gov/ResultsMedia.aspx',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NE', kind: 'state', name: 'Nebraska', parentKey: null },
  { key: 'census:310001', kind: 'county', name: 'Douglas County', parentKey: null },
  { key: 'census:169502', kind: 'county', name: 'Hall County', parentKey: null },
  { key: 'census:130171', kind: 'county', name: 'Boyd County', parentKey: null },
  { key: 'census:139090', kind: 'county', name: 'Antelope County', parentKey: null },
  { key: 'census:310100', kind: 'city', name: 'Omaha city', parentKey: null },
  { key: 'census:169646', kind: 'city', name: 'Lincoln city', parentKey: null },
  { key: 'census:169606', kind: 'city', name: 'Beatrice city', parentKey: null },
  { key: 'census:169607', kind: 'city', name: 'Cortland village', parentKey: null },
  { key: 'census:169608', kind: 'city', name: 'Doniphan village', parentKey: null },
  { key: 'census:130339', kind: 'township', name: 'Adams township', parentKey: null },
  { key: 'census:310200', kind: 'school_district', name: 'Omaha Public Schools', parentKey: null },
  {
    key: 'census:310201',
    kind: 'school_district',
    name: 'Metropolitan Community College Area',
    parentKey: null,
  },
  {
    key: 'census:180965',
    kind: 'school_district',
    name: 'Mid-Plains Community College Area',
    parentKey: null,
  },
  {
    key: 'census:181063',
    kind: 'school_district',
    name: 'Western Nebraska Community College Area',
    parentKey: null,
  },
  {
    key: 'census:117456',
    kind: 'school_district',
    name: 'Educational Serv Unit 3',
    parentKey: null,
  },
  {
    key: 'census:151735',
    kind: 'special_district',
    name: 'Central Platte Natural Resources District',
    parentKey: null,
  },
  {
    key: 'census:151677',
    kind: 'special_district',
    name: 'Papio-Missouri River Natural Resources District',
    parentKey: null,
  },
  {
    key: 'census:130443',
    kind: 'special_district',
    name: 'Omaha Public Power District',
    parentKey: null,
  },
  {
    key: 'census:206813',
    kind: 'special_district',
    name: 'Dawson County Public Power District',
    parentKey: null,
  },
  {
    key: 'census:151478',
    kind: 'special_district',
    name: 'Cedar-Knox Public Power District',
    parentKey: null,
  },
  {
    key: 'census:206815',
    kind: 'special_district',
    name: 'Omaha Metropolitan Utilities District',
    parentKey: null,
  },
  {
    key: 'census:151676',
    kind: 'special_district',
    name: 'Omaha Metropolitan Transit Authority',
    parentKey: null,
  },
  {
    key: 'census:190842',
    kind: 'special_district',
    name: 'Hall County Airport Authority',
    parentKey: null,
  },
  {
    key: 'census:190845',
    kind: 'special_district',
    name: 'Lincoln Airport Authority',
    parentKey: null,
  },
  {
    key: 'census:108598',
    kind: 'special_district',
    name: 'Northeast Nebraska Public Power District',
    parentKey: null,
  },
  {
    key: 'census:152054',
    kind: 'special_district',
    name: 'North Loup River Public Power & Irrigation District',
    parentKey: null,
  },
  {
    key: 'census:139160',
    kind: 'special_district',
    name: 'Loup Basin Reclamation District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ne-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-cd-2',
    title: 'U.S. Representative, Nebraska District 2',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:cd:3102',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-gov',
    title: 'Governor of Nebraska',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-sos',
    title: 'Nebraska Secretary of State',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-ag',
    title: 'Nebraska Attorney General',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-treas',
    title: 'Nebraska State Treasurer',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-aud',
    title: 'Nebraska Auditor of Public Accounts',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:state:31',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-leg-13',
    title: 'Member of the Legislature, District 13',
    jurisdictionKey: 'state:NE',
    districtKey: 'tiger:sldu:31013',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-psc-2',
    title: 'Public Service Commissioner, District 2',
    jurisdictionKey: 'state:NE',
    districtKey: 'parent_fallback:state:NE:psc-2',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-regent-8',
    title: 'Regent of the University of Nebraska, District 8',
    jurisdictionKey: 'state:NE',
    districtKey: 'parent_fallback:state:NE:regent-8',
    officeTypeId: 'university-regent',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-sboe-4',
    title: 'Member of the State Board of Education, District 4',
    jurisdictionKey: 'state:NE',
    districtKey: 'parent_fallback:state:NE:sboe-4',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-lc-sub-3',
    title: 'Learning Community of Douglas and Sarpy Counties Coordinating Council, Subcouncil 3',
    jurisdictionKey: 'state:NE',
    districtKey: 'parent_fallback:state:NE:subcouncil-3',
    officeTypeId: 'school-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-douglas-comm-5',
    title: 'Douglas County Board of Commissioners, District 5',
    jurisdictionKey: 'census:310001',
    districtKey: 'parent_fallback:census:310001:district-5',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-douglas-pd',
    title: 'Douglas County Public Defender',
    jurisdictionKey: 'census:310001',
    districtKey: 'census:310001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-hall-weed-board',
    title: 'Hall County Weed Control Authority Board',
    jurisdictionKey: 'census:169502',
    districtKey: 'tiger:county:31079',
    officeTypeId: 'county-row-other',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ne-boyd-county-assessor',
    title: 'Boyd County Assessor',
    jurisdictionKey: 'census:130171',
    districtKey: 'tiger:county:31015',
    officeTypeId: 'county-assessor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-antelope-county-clerk-of-the-district-court',
    title: 'Antelope County Clerk of the District Court',
    jurisdictionKey: 'census:139090',
    districtKey: 'tiger:county:31003',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-omaha-mayor',
    title: 'Omaha city Mayor',
    jurisdictionKey: 'census:310100',
    districtKey: 'census:310100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-omaha-d3',
    title: 'Omaha city City Council, District 3',
    jurisdictionKey: 'census:310100',
    districtKey: 'parent_fallback:census:310100:district-3',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-lincoln-al',
    title: 'Lincoln city City Council, At Large',
    jurisdictionKey: 'census:169646',
    districtKey: 'tiger:place:3128000',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ne-lincoln-d2',
    title: 'Lincoln city City Council, District 2',
    jurisdictionKey: 'census:169646',
    districtKey: 'parent_fallback:census:169646:district-2',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-beatrice-council',
    title: 'Beatrice city City Council',
    jurisdictionKey: 'census:169606',
    districtKey: 'tiger:place:3103390',
    officeTypeId: 'city-council',
    seats: 8,
    placeholder: false,
  },
  {
    slug: 'ne-cortland-village-board',
    title: 'Cortland village Board of Trustees',
    jurisdictionKey: 'census:169607',
    districtKey: 'tiger:place:3110740',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ne-doniphan-village-board',
    title: 'Doniphan village Board of Trustees',
    jurisdictionKey: 'census:169608',
    districtKey: 'tiger:place:3113400',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ne-adams-township-board',
    title: 'Adams township Township Board',
    jurisdictionKey: 'census:130339',
    districtKey: 'tiger:cousub:3106700275',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ne-ops-d6',
    title: 'Omaha Public Schools Board of Education, District 6',
    jurisdictionKey: 'census:310200',
    districtKey: 'parent_fallback:census:310200:district-6',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-mcc-d2',
    title: 'Metropolitan Community College Area Board of Governors, District 2',
    jurisdictionKey: 'census:310201',
    districtKey: 'parent_fallback:census:310201:district-2',
    officeTypeId: 'community-college-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-mcc-al',
    title: 'Metropolitan Community College Area Board of Governors, At Large',
    jurisdictionKey: 'census:310201',
    districtKey: 'census:310201',
    officeTypeId: 'community-college-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-mpcc-d4',
    title: 'Mid-Plains Community College Area Board of Governors, District 4',
    jurisdictionKey: 'census:180965',
    districtKey: 'parent_fallback:census:180965:district-4',
    officeTypeId: 'community-college-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-wncc-d1',
    title: 'Western Nebraska Community College Area Board of Governors, District 1',
    jurisdictionKey: 'census:181063',
    districtKey: 'parent_fallback:census:181063:district-1',
    officeTypeId: 'community-college-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-esu-3-board',
    title: 'Educational Serv Unit 3 Board',
    jurisdictionKey: 'census:117456',
    districtKey: 'county_approx:census:117456',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-mpcc-d3',
    title: 'Mid-Plains Community College Area Board of Governors, District 3',
    jurisdictionKey: 'census:180965',
    districtKey: 'parent_fallback:census:180965:district-3',
    officeTypeId: 'community-college-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-esu3-d2',
    title: 'Educational Serv Unit 3 Board, District 2',
    jurisdictionKey: 'census:117456',
    districtKey: 'parent_fallback:census:117456:district-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-cpnrd-s8',
    title: 'Central Platte Natural Resources District Board of Directors, Subdistrict 8',
    jurisdictionKey: 'census:151735',
    districtKey: 'parent_fallback:census:151735:subdistrict-8',
    officeTypeId: 'soil-water-conservation-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ne-cpnrd-al',
    title: 'Central Platte Natural Resources District Board of Directors, At Large',
    jurisdictionKey: 'census:151735',
    districtKey: 'parent_fallback:census:151735:at-large',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-central-platte-nrd',
    title: 'Central Platte Natural Resources District Board',
    jurisdictionKey: 'census:151735',
    districtKey: 'county_approx:census:151735',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-papio-s4',
    title: 'Papio-missouri River Natural Resources District Board of Directors, Subdistrict 4',
    jurisdictionKey: 'census:151677',
    districtKey: 'parent_fallback:census:151677:subdistrict-4',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-papio-nrd',
    title: 'Papio-Missouri River Natural Resources District Board',
    jurisdictionKey: 'census:151677',
    districtKey: 'county_approx:census:151677',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-dawson-ppd-buffalo',
    title: 'Dawson County Public Power District Board of Directors, Buffalo Subdivision',
    jurisdictionKey: 'census:206813',
    districtKey: 'parent_fallback:census:206813:buffalo-subdivision',
    officeTypeId: 'public-power-board',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ne-neppd-sub4',
    title: 'Northeast Nebraska Public Power District Board of Directors, Subdivision 4',
    jurisdictionKey: 'census:108598',
    districtKey: 'parent_fallback:census:108598:subdivision-4',
    officeTypeId: 'public-power-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-oppd-board',
    title: 'Omaha Public Power District Board',
    jurisdictionKey: 'census:130443',
    districtKey: 'county_approx:census:130443',
    officeTypeId: 'public-power-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-dawson-ppd-board',
    title: 'Dawson County Public Power District Board',
    jurisdictionKey: 'census:206813',
    districtKey: 'county_approx:census:206813',
    officeTypeId: 'public-power-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-nlrppid-s3',
    title: 'North Loup River Public Power & Irrigation District Board of Directors, Subdistrict 3',
    jurisdictionKey: 'census:152054',
    districtKey: 'parent_fallback:census:152054:subdistrict-3',
    officeTypeId: 'public-power-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-cedar-knox-ppd-board',
    title: 'Cedar-Knox Public Power District Board',
    jurisdictionKey: 'census:151478',
    districtKey: 'county_approx:census:151478',
    officeTypeId: 'public-power-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-mud-d5',
    title: 'Omaha Metropolitan Utilities District Board of Directors, District 5',
    jurisdictionKey: 'census:206815',
    districtKey: 'parent_fallback:census:206815:district-5',
    officeTypeId: 'water-district-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-omaha-mud-d3',
    title: 'Omaha Metropolitan Utilities District Board of Directors, District 3',
    jurisdictionKey: 'census:206815',
    districtKey: 'parent_fallback:census:206815:district-3',
    officeTypeId: 'water-district-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-loup-basin-sub2',
    title: 'Loup Basin Reclamation District Board of Directors, Subdivision 2',
    jurisdictionKey: 'census:139160',
    districtKey: 'parent_fallback:census:139160:subdivision-2',
    officeTypeId: 'water-district-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ne-omaha-transit-d5',
    title: 'Omaha Metropolitan Transit Authority Board of Directors, District 5',
    jurisdictionKey: 'census:151676',
    districtKey: 'parent_fallback:census:151676:district-5',
    officeTypeId: 'transit-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-hall-airport-board',
    title: 'Hall County Airport Authority Board',
    jurisdictionKey: 'census:190842',
    districtKey: 'county_approx:census:190842',
    officeTypeId: 'special-district-other',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ne-lincoln-airport-board',
    title: 'Lincoln Airport Authority Board',
    jurisdictionKey: 'census:190845',
    districtKey: 'county_approx:census:190845',
    officeTypeId: 'special-district-other',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'NE',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NE results contest map', () => {
  it('resolves federal, statewide, unicameral Legislature, PSC, Regents, State Board of Education, and Learning Community', () => {
    expect(resolveOffice(row('U.S. Senator', { election_date: '2024-11-05' }), PARSE)).toBe(
      'ne-us-sen-c1',
    );
    expect(
      resolveOffice(
        row('For United States Senator - 2-Year Term', { election_date: '2026-11-03' }),
        PARSE,
      ),
    ).toBe('ne-us-sen-c2');
    expect(resolveOffice(row('For Representative in Congress District 2 (REP)'), PARSE)).toBe(
      'ne-cd-2',
    );
    expect(resolveOffice(row('For Governor and Lt. Governor'), PARSE)).toBe('ne-gov');
    expect(resolveOffice(row('For Secretary of State'), PARSE)).toBe('ne-sos');
    expect(resolveOffice(row('For Attorney General'), PARSE)).toBe('ne-ag');
    expect(resolveOffice(row('For State Treasurer'), PARSE)).toBe('ne-treas');
    expect(resolveOffice(row('For Auditor of Public Accounts'), PARSE)).toBe('ne-aud');
    expect(resolveOffice(row('For Member of the Legislature - District 13'), PARSE)).toBe(
      'ne-leg-13',
    );
    expect(resolveOffice(row('For Public Service Commissioner District 02'), PARSE)).toBe(
      'ne-psc-2',
    );
    expect(
      resolveOffice(
        row('For University of Nebraska Board of Regents - 6 Year Term', {
          district_text: 'District 08',
        }),
        PARSE,
      ),
    ).toBe('ne-regent-8');
    expect(
      resolveOffice(
        row('For Member of the State Board of Education', { district_text: 'District 04' }),
        PARSE,
      ),
    ).toBe('ne-sboe-4');
    expect(
      resolveOffice(
        row('Learning Community of Douglas & Sarpy Counties', { district_text: 'Subcouncil 03' }),
        PARSE,
      ),
    ).toBe('ne-lc-sub-3');
  });

  it('resolves county boards, row officers, assessors, district court clerks, and weed boards', () => {
    expect(resolveOffice(row('Douglas County Commissioner District 5'), PARSE)).toBe(
      'ne-douglas-comm-5',
    );
    expect(
      resolveOffice(row('Public Defender', { jurisdiction_text: 'Douglas County' }), PARSE),
    ).toBe('ne-douglas-pd');
    expect(resolveOffice(row('County Assessor', { jurisdiction_text: 'Boyd County' }), PARSE)).toBe(
      'ne-boyd-county-assessor',
    );
    expect(
      resolveOffice(
        row('Clerk of the District Court', { jurisdiction_text: 'Antelope County' }),
        PARSE,
      ),
    ).toBe('ne-antelope-county-clerk-of-the-district-court');
    expect(
      resolveOffice(row('District Court Clerk', { jurisdiction_text: 'Antelope County' }), PARSE),
    ).toBe('ne-antelope-county-clerk-of-the-district-court');
    expect(resolveOffice(row('Hall County Weed Control Board'), PARSE)).toBe('ne-hall-weed-board');
    expect(
      resolveOffice(
        row('County Weed Control Authority Board - Rural', { jurisdiction_text: 'Hall County' }),
        PARSE,
      ),
    ).toBe('ne-hall-weed-board');
  });

  it('resolves mayors, ward and at-large city councils, village boards (including two short terms), and townships', () => {
    expect(resolveOffice(row('Mayor, City of Omaha'), PARSE)).toBe('ne-omaha-mayor');
    expect(resolveOffice(row('Omaha City Council District 3'), PARSE)).toBe('ne-omaha-d3');
    expect(resolveOffice(row('Lincoln City Council District 2'), PARSE)).toBe('ne-lincoln-d2');
    expect(resolveOffice(row('Lincoln City Council At-Large'), PARSE)).toBe('ne-lincoln-al');
    expect(resolveOffice(row('Beatrice City Council Ward 2'), PARSE)).toBe('ne-beatrice-council');
    expect(resolveOffice(row('Beatrice City Council'), PARSE)).toBe('ne-beatrice-council');
    expect(resolveOffice(row('Cortland Village Board of Trustees'), PARSE)).toBe(
      'ne-cortland-village-board',
    );
    expect(
      resolveOffice(row('Village of Doniphan Board of Trustees (Vote for Three)'), PARSE),
    ).toBe('ne-doniphan-village-board');
    // Two short terms can stand on one village ballot when a board changes size.
    expect(resolveOffice(row('Village of Doniphan Board of Trustees - 2 Year Term'), PARSE)).toBe(
      'ne-doniphan-village-board',
    );
    expect(resolveOffice(row('Village of Doniphan Board of Trustees - 4 Year Term'), PARSE)).toBe(
      'ne-doniphan-village-board',
    );
    expect(resolveOffice(row('Adams Township Board'), PARSE)).toBe('ne-adams-township-board');
    expect(
      resolveOffice(row('Township Officers', { jurisdiction_text: 'Adams Township' }), PARSE),
    ).toBe('ne-adams-township-board');
  });

  it('resolves school boards, ESUs, community colleges, NRDs, public power, MUD, transit, and airport authorities', () => {
    expect(resolveOffice(row('Omaha Public Schools Board of Education District 6'), PARSE)).toBe(
      'ne-ops-d6',
    );
    expect(
      resolveOffice(
        row('Metropolitan Community College For Board of Governors', {
          district_text: 'District 02',
        }),
        PARSE,
      ),
    ).toBe('ne-mcc-d2');
    expect(
      resolveOffice(
        row('Metropolitan Community College For Board of Governors', {
          district_text: 'At Large',
        }),
        PARSE,
      ),
    ).toBe('ne-mcc-al');
    expect(resolveOffice(row('Mid-Plains Community College - District 3'), PARSE)).toBe(
      'ne-mpcc-d3',
    );
    expect(
      resolveOffice(row('For Western Community College For Board of Governors District 1'), PARSE),
    ).toBe('ne-wncc-d1');
    expect(resolveOffice(row('Educational Service Unit No. 3 - District 2'), PARSE)).toBe(
      'ne-esu3-d2',
    );
  });

  it('resolves NRD, public power, utilities, and reclamation boards and refuses special-district 2-year terms', () => {
    expect(
      resolveOffice(row('Central Platte Natural Resources District - Subdistrict 8'), PARSE),
    ).toBe('ne-cpnrd-s8');
    expect(resolveOffice(row('Central Platte Natural Resources District - At Large'), PARSE)).toBe(
      'ne-cpnrd-al',
    );
    expect(
      resolveOffice(row('Papio-Missouri River Natural Resources District - Subdistrict 4'), PARSE),
    ).toBe('ne-papio-s4');
    expect(resolveOffice(row('Dawson Public Power District - Buffalo Subdivision'), PARSE)).toBe(
      'ne-dawson-ppd-buffalo',
    );
    expect(resolveOffice(row('Northeast Nebraska Public Power District - District 4'), PARSE)).toBe(
      'ne-neppd-sub4',
    );
    expect(
      resolveOffice(
        row('North Loup River Public Power and Irrigation District - Subdistrict 3'),
        PARSE,
      ),
    ).toBe('ne-nlrppid-s3');
    expect(
      resolveOffice(row('Metropolitan Utilities District of Omaha - Subdivision 5'), PARSE),
    ).toBe('ne-mud-d5');
    expect(resolveOffice(row('Loup Basin Reclamation District - Subdivision 2'), PARSE)).toBe(
      'ne-loup-basin-sub2',
    );
    // Unexpired 2-year special district seats are not stripped into full-term seats.
    expect(
      resolveOffice(
        row('Central Platte Natural Resources District - Subdistrict 8 - 2 Year Term'),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('Dawson Public Power District - Buffalo Subdivision - 2 Year Term'), PARSE),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Mid-Plains Community College For Board of Governors', {
          district_text: 'District 04',
        }),
        PARSE,
      ),
    ).toBe('ne-mpcc-d4');
    expect(
      resolveOffice(
        row('Western Community College For Board of Governors', {
          district_text: 'District 01',
        }),
        PARSE,
      ),
    ).toBe('ne-wncc-d1');
    expect(
      resolveOffice(row('Educational Service Unit No. 3', { district_text: 'District 05' }), PARSE),
    ).toBe('ne-esu-3-board');
    expect(resolveOffice(row('ESU 3 District 1'), PARSE)).toBe('ne-esu-3-board');
    expect(
      resolveOffice(
        row('Central Platte Natural Resources District For Board of Directors', {
          district_text: 'Subdistrict 04',
        }),
        PARSE,
      ),
    ).toBe('ne-central-platte-nrd');
    expect(
      resolveOffice(
        row('Papio-Missouri River Natural Resources District For Board of Directors', {
          district_text: 'Subdistrict 07',
        }),
        PARSE,
      ),
    ).toBe('ne-papio-nrd');
    expect(
      resolveOffice(row('Omaha Public Power District', { district_text: 'Subdivision 01' }), PARSE),
    ).toBe('ne-oppd-board');
    expect(
      resolveOffice(
        row('Dawson Public Power District', { district_text: 'Buffalo Subdivision' }),
        PARSE,
      ),
    ).toBe('ne-dawson-ppd-buffalo');
    expect(
      resolveOffice(
        row('Cedar-Knox Public Power District', { district_text: 'Subdivision 02' }),
        PARSE,
      ),
    ).toBe('ne-cedar-knox-ppd-board');
    expect(
      resolveOffice(
        row('Metropolitan Utilities District of Omaha', { district_text: 'Subdivision 03' }),
        PARSE,
      ),
    ).toBe('ne-omaha-mud-d3');
    expect(resolveOffice(row('Regional Metropolitan Transit Authority District 5'), PARSE)).toBe(
      'ne-omaha-transit-d5',
    );
    expect(resolveOffice(row('Hall County Airport Authority Board'), PARSE)).toBe(
      'ne-hall-airport-board',
    );
    expect(resolveOffice(row('Lincoln Airport Authority'), PARSE)).toBe('ne-lincoln-airport-board');
  });

  it('resolves abbreviated Nebraska county ballot headings (dist., subdist., subdiv., cc, boe, sd, vlg, twp, Roman/word wards, NRD codes, combined row offices)', () => {
    expect(resolveOffice(row('US Senator 6 YR'), PARSE)).toBe('ne-us-sen-c2');
    expect(resolveOffice(row('Congress Dist. 2'), PARSE)).toBe('ne-cd-2');
    expect(resolveOffice(row('Governor/Lt. Governor'), PARSE)).toBe('ne-gov');
    expect(resolveOffice(row('Sec. of State'), PARSE)).toBe('ne-sos');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('ne-aud');
    expect(resolveOffice(row('State BOE Dist 4'), PARSE)).toBe('ne-sboe-4');
    expect(
      resolveOffice(
        row('Boyd Co Assessor/Reg of Deeds', { jurisdiction_text: 'Boyd County' }),
        PARSE,
      ),
    ).toBe('ne-boyd-county-assessor');
    expect(resolveOffice(row('CDC', { jurisdiction_text: 'Antelope County' }), PARSE)).toBe(
      'ne-antelope-county-clerk-of-the-district-court',
    );
    expect(
      resolveOffice(row('Douglas Co Comm-Dist 5', { jurisdiction_text: 'Douglas County' }), PARSE),
    ).toBe('ne-douglas-comm-5');
    expect(resolveOffice(row('Cortland Vlg Bd'), PARSE)).toBe('ne-cortland-village-board');
    expect(resolveOffice(row('Village of Doniphan'), PARSE)).toBe('ne-doniphan-village-board');
    expect(resolveOffice(row('Member of Doniphan Village'), PARSE)).toBe(
      'ne-doniphan-village-board',
    );
    expect(resolveOffice(row('Adams Twp Bd'), PARSE)).toBe('ne-adams-township-board');
    expect(resolveOffice(row('Adams Township'), PARSE)).toBe('ne-adams-township-board');
    expect(resolveOffice(row('Beatrice Wd 2 CC'), PARSE)).toBe('ne-beatrice-council');
    expect(resolveOffice(row('Beatrice City Council Ward II'), PARSE)).toBe('ne-beatrice-council');
    expect(resolveOffice(row('Beatrice City Council Member Ward Two'), PARSE)).toBe(
      'ne-beatrice-council',
    );
    expect(resolveOffice(row('ESU No. 3 Dist. 5'), PARSE)).toBe('ne-esu-3-board');
    expect(resolveOffice(row('No 343 Mid-Plains CC Dist 4'), PARSE)).toBe('ne-mpcc-d4');
    expect(resolveOffice(row('Western CC Dist 1'), PARSE)).toBe('ne-wncc-d1');
    expect(resolveOffice(row('CP NRD SubDist 4'), PARSE)).toBe('ne-central-platte-nrd');
    expect(resolveOffice(row('PMR NRD SubDist 7 2 YR'), PARSE)).toBe('ne-papio-nrd');
    expect(resolveOffice(row('Cedar-Knox PPD SubDiv 2 6 YR'), PARSE)).toBe(
      'ne-cedar-knox-ppd-board',
    );
    expect(resolveOffice(row('Omaha SD 1 District 6'), PARSE)).toBe('ne-ops-d6');
    expect(resolveOffice(row('BOE Omaha Schools Distr. 6'), PARSE)).toBe('ne-ops-d6');
  });

  it('resolves Nebraska village shorthand titles (trailing V, leading Village, and county-scoped bare village with vote-for 2/3) while rejecting numbered school contests', () => {
    const villageParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:310041', kind: 'county', name: 'Custer County', parentKey: null },
        { key: 'census:310145', kind: 'county', name: 'Red Willow County', parentKey: null },
        { key: 'census:3100411', kind: 'city', name: 'Arnold village', parentKey: 'census:310041' },
        {
          key: 'census:3100412',
          kind: 'city',
          name: 'Callaway village',
          parentKey: 'census:310041',
        },
        {
          key: 'census:3100413',
          kind: 'city',
          name: 'Mason City village',
          parentKey: 'census:310041',
        },
        {
          key: 'census:3101451',
          kind: 'city',
          name: 'Bartley village',
          parentKey: 'census:310145',
        },
        {
          key: 'census:3101711',
          kind: 'city',
          name: 'Spencer village',
          parentKey: 'census:130171',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ne-arnold-village-board',
          title: 'Arnold village Board of Trustees',
          jurisdictionKey: 'census:3100411',
          districtKey: 'tiger:place:3102095',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-callaway-village-board',
          title: 'Callaway village Board of Trustees',
          jurisdictionKey: 'census:3100412',
          districtKey: 'tiger:place:3107660',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-mason-city-village-board',
          title: 'Mason City village Board of Trustees',
          jurisdictionKey: 'census:3100413',
          districtKey: 'tiger:place:3130975',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-bartley-village-board',
          title: 'Bartley village Board of Trustees',
          jurisdictionKey: 'census:3101451',
          districtKey: 'tiger:place:3103180',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ne-spencer-village-board',
          title: 'Spencer village Board of Trustees',
          jurisdictionKey: 'census:3101711',
          districtKey: 'tiger:place:3146240',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    // Trailing V shorthand (Custer County style)
    expect(
      resolveOffice(
        row('Arnold V', { jurisdiction_text: 'Custer County', election_date: '2024-11-05' }),
        villageParse,
      ),
    ).toBe('ne-arnold-village-board');
    expect(
      resolveOffice(
        row('Mason City V Trustees (Vote for 3)', {
          jurisdiction_text: 'Custer County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBe('ne-mason-city-village-board');

    // Leading "Village <Name>" without "of"
    expect(
      resolveOffice(
        row('Village Callaway', {
          jurisdiction_text: 'Custer County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBe('ne-callaway-village-board');

    // Bare village name accepted ONLY when matching a village of that county AND vote for 2 or 3
    expect(
      resolveOffice(
        row('Bartley (Vote for 3)', {
          jurisdiction_text: 'Red Willow County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBe('ne-bartley-village-board');
    expect(
      resolveOffice(
        row('Spencer - Vote for 2', {
          jurisdiction_text: 'Boyd County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBe('ne-spencer-village-board');

    // Reject numbered school district contest ("Arnold 89" is the school district, not Arnold V)
    expect(
      resolveOffice(
        row('Arnold 89 (Vote for 3)', {
          jurisdiction_text: 'Custer County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBeNull();

    // Reject bare village name without vote-for 2/3, with vote-for 1, or from wrong county
    expect(
      resolveOffice(
        row('Bartley', { jurisdiction_text: 'Red Willow County', election_date: '2024-11-05' }),
        villageParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Bartley (Vote for 1)', {
          jurisdiction_text: 'Red Willow County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Bartley (Vote for 3)', {
          jurisdiction_text: 'Boyd County',
          election_date: '2024-11-05',
        }),
        villageParse,
      ),
    ).toBeNull();
  });

  it('rejects judicial retention, initiatives, dissolve questions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President of the United States',
      'Initiative Measure 434',
      'Shall Judge Fixture One be retained in office?',
      'Dissolve Hall County Weed Control Board',
      'U.S. Representative District 4',
      'Member of the Legislature District 50',
      'Board of Regents District 9',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'IA' })).toBeNull();
  });
});
