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
    election_date: '2024-11-05',
    source_url: 'https://electionresults.nebraska.gov/ResultsMedia.aspx',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NE', kind: 'state', name: 'Nebraska', parentKey: null },
  { key: 'census:310001', kind: 'county', name: 'Douglas County', parentKey: null },
  { key: 'census:310100', kind: 'city', name: 'Omaha city', parentKey: null },
  { key: 'census:310200', kind: 'school_district', name: 'Omaha Public Schools', parentKey: null },
  {
    key: 'census:310201',
    kind: 'school_district',
    name: 'Metropolitan Community College',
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
    name: 'Papio-missouri River Natural Resources District',
    parentKey: null,
  },
  {
    key: 'census:206813',
    kind: 'special_district',
    name: 'Dawson County Public Power District',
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
    key: 'census:206815',
    kind: 'special_district',
    name: 'Omaha Metropolitan Utilities District',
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
    title: 'Metropolitan Community College Board of Governors, District 2',
    jurisdictionKey: 'census:310201',
    districtKey: 'parent_fallback:census:310201:district-2',
    officeTypeId: 'community-college-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ne-mcc-al',
    title: 'Metropolitan Community College Board of Governors, At Large',
    jurisdictionKey: 'census:310201',
    districtKey: 'census:310201',
    officeTypeId: 'community-college-board',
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
    slug: 'ne-wncc-d1',
    title: 'Western Nebraska Community College Area Board of Governors, District 1',
    jurisdictionKey: 'census:181063',
    districtKey: 'parent_fallback:census:181063:district-1',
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
    slug: 'ne-nlrppid-s3',
    title: 'North Loup River Public Power & Irrigation District Board of Directors, Subdistrict 3',
    jurisdictionKey: 'census:152054',
    districtKey: 'parent_fallback:census:152054:subdistrict-3',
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
    slug: 'ne-loup-basin-sub2',
    title: 'Loup Basin Reclamation District Board of Directors, Subdivision 2',
    jurisdictionKey: 'census:139160',
    districtKey: 'parent_fallback:census:139160:subdivision-2',
    officeTypeId: 'water-district-board',
    seats: 3,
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
  it('resolves federal, statewide, unicameral Legislature, PSC, Regents, and State Board of Education', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('ne-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - 2-Year Term', { election_date: '2026-11-03' }),
        PARSE,
      ),
    ).toBe('ne-us-sen-c2');
    expect(resolveOffice(row('U.S. Representative District 2 (REP)'), PARSE)).toBe('ne-cd-2');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('ne-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('ne-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ne-ag');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('ne-treas');
    expect(resolveOffice(row('Auditor of Public Accounts'), PARSE)).toBe('ne-aud');
    expect(resolveOffice(row('Member of the Legislature - District 13'), PARSE)).toBe('ne-leg-13');
    expect(resolveOffice(row('Public Service Commission District 2'), PARSE)).toBe('ne-psc-2');
    expect(resolveOffice(row('Board of Regents District 8'), PARSE)).toBe('ne-regent-8');
    expect(resolveOffice(row('State Board of Education District 4'), PARSE)).toBe('ne-sboe-4');
  });

  it('resolves county, municipal, school board, and community college contests', () => {
    expect(resolveOffice(row('Douglas County Commissioner District 5'), PARSE)).toBe(
      'ne-douglas-comm-5',
    );
    expect(
      resolveOffice(row('Public Defender', { jurisdiction_text: 'Douglas County' }), PARSE),
    ).toBe('ne-douglas-pd');
    expect(resolveOffice(row('Mayor, City of Omaha'), PARSE)).toBe('ne-omaha-mayor');
    expect(resolveOffice(row('Omaha City Council District 3'), PARSE)).toBe('ne-omaha-d3');
    expect(resolveOffice(row('Omaha Public Schools Board of Education District 6'), PARSE)).toBe(
      'ne-ops-d6',
    );
    expect(
      resolveOffice(row('Metropolitan Community College Board of Governors District 2'), PARSE),
    ).toBe('ne-mcc-d2');
    expect(
      resolveOffice(row('Metropolitan Community College Board of Governors At-Large'), PARSE),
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
  });

  it('rejects judicial retention, initiatives, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President of the United States',
      'Initiative Measure 434',
      'Shall Judge Fixture One be retained in office?',
      'U.S. Representative District 4',
      'Member of the Legislature District 50',
      'Board of Regents District 9',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'IA' })).toBeNull();
  });
});
