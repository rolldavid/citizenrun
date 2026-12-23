import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './fl.ts';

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
    source_url: 'https://results.elections.myflorida.com/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:FL', kind: 'state', name: 'Florida', parentKey: null },
  { key: 'census:120001', kind: 'county', name: 'Orange County', parentKey: null },
  { key: 'census:120002', kind: 'county', name: 'Miami-Dade County', parentKey: null },
  { key: 'census:120100', kind: 'city', name: 'Orlando city', parentKey: null },
  {
    key: 'census:120200',
    kind: 'school_district',
    name: 'Orange County School District',
    parentKey: null,
  },
  {
    key: 'census:120300',
    kind: 'special_district',
    name: 'Orange Soil and Water Conservation District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'fl-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-cd-10',
    title: 'U.S. Representative, Congressional District 10',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:cd:1210',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-gov',
    title: 'Governor of Florida',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-ag',
    title: 'Attorney General of Florida',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-cfo',
    title: 'Chief Financial Officer of Florida',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-ag-comm',
    title: 'Commissioner of Agriculture of Florida',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-sen-15',
    title: 'State Senator, District 15',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:sldu:12015',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-house-42',
    title: 'State Representative, District 42',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:sldl:12042',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-sc',
    title: 'Justice of the Supreme Court of Florida',
    jurisdictionKey: 'state:FL',
    districtKey: 'tiger:state:12',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'fl-dca-5',
    title: 'Judge of the District Court of Appeal, Fifth District',
    jurisdictionKey: 'state:FL',
    districtKey: 'county_union:FL:court-dca-5',
    officeTypeId: 'state-appellate-judge',
    seats: 12,
    placeholder: false,
  },
  {
    slug: 'fl-circ-9',
    title: 'Circuit Judge, Judicial Circuit 9',
    jurisdictionKey: 'state:FL',
    districtKey: 'county_union:FL:court-circuit-9',
    officeTypeId: 'trial-judge',
    seats: 44,
    placeholder: false,
  },
  {
    slug: 'fl-duval-ccj',
    title: 'County Court Judge, Duval County',
    jurisdictionKey: 'state:FL',
    districtKey: 'county_union:FL:court-county-duval',
    officeTypeId: 'trial-judge',
    seats: 17,
    placeholder: false,
  },
  {
    slug: 'fl-orange-ccj',
    title: 'County Court Judge, Orange County',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'trial-judge',
    seats: 19,
    placeholder: false,
  },
  {
    slug: 'fl-sa-9',
    title: 'State Attorney, Judicial Circuit 9',
    jurisdictionKey: 'state:FL',
    districtKey: 'county_union:FL:sa-pd-circuit-9',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-pd-9',
    title: 'Public Defender, Judicial Circuit 9',
    jurisdictionKey: 'state:FL',
    districtKey: 'county_union:FL:sa-pd-circuit-9',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-comm-3',
    title: 'Orange County Commissioner, District 3',
    jurisdictionKey: 'census:120001',
    districtKey: 'parent_fallback:census:120001:district-3',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-sheriff',
    title: 'Orange County Sheriff',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-pa',
    title: 'Orange County Property Appraiser',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'county-assessor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-tc',
    title: 'Orange County Tax Collector',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-soe',
    title: 'Orange County Supervisor of Elections',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-clerk',
    title: 'Orange County Clerk of the Circuit Court',
    jurisdictionKey: 'census:120001',
    districtKey: 'tiger:county:12095',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-sb-2',
    title: 'Orange County School District Member, District 2',
    jurisdictionKey: 'census:120200',
    districtKey: 'parent_fallback:census:120200:district-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-supt',
    title: 'Orange County School District Superintendent of Schools',
    jurisdictionKey: 'census:120200',
    districtKey: 'tiger:unsd:1201440',
    officeTypeId: 'school-superintendent',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orlando-mayor',
    title: 'Orlando city Mayor',
    jurisdictionKey: 'census:120100',
    districtKey: 'tiger:place:1253000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orlando-comm-4',
    title: 'Orlando city City Commissioner, District 4',
    jurisdictionKey: 'census:120100',
    districtKey: 'parent_fallback:census:120100:district-4',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'fl-orange-swcd',
    title: 'Orange Soil and Water Conservation District Supervisor',
    jurisdictionKey: 'census:120300',
    districtKey: 'census:120300',
    officeTypeId: 'soil-water-conservation-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'FL',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('FL results contest map', () => {
  it('resolves federal, cabinet, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('fl-us-sen-c1');
    expect(resolveOffice(row('United States Representative, District 10'), PARSE)).toBe('fl-cd-10');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('fl-gov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('fl-ag');
    expect(resolveOffice(row('Chief Financial Officer'), PARSE)).toBe('fl-cfo');
    expect(resolveOffice(row('Commissioner of Agriculture'), PARSE)).toBe('fl-ag-comm');
    expect(resolveOffice(row('State Senator, District 15'), PARSE)).toBe('fl-sen-15');
    expect(resolveOffice(row('State Representative, District 42'), PARSE)).toBe('fl-house-42');
  });

  it('resolves appellate, circuit, county court, state attorney, and public defender contests', () => {
    expect(resolveOffice(row('Supreme Court Justice'), PARSE)).toBe('fl-sc');
    expect(resolveOffice(row('District Court of Appeal, District 5'), PARSE)).toBe('fl-dca-5');
    expect(resolveOffice(row('5th District Court of Appeal'), PARSE)).toBe('fl-dca-5');
    expect(resolveOffice(row('Circuit Judge, Circuit 9, Group 14'), PARSE)).toBe('fl-circ-9');
    expect(resolveOffice(row('9th Judicial Circuit Judge, Seat 3'), PARSE)).toBe('fl-circ-9');
    expect(resolveOffice(row('County Court Judge, Duval County, Group 4'), PARSE)).toBe(
      'fl-duval-ccj',
    );
    expect(
      resolveOffice(
        row('County Court Judge, Group 2', { jurisdiction_text: 'Orange County' }),
        PARSE,
      ),
    ).toBe('fl-orange-ccj');
    expect(resolveOffice(row('State Attorney, Circuit 9'), PARSE)).toBe('fl-sa-9');
    expect(resolveOffice(row('Public Defender, Circuit 9'), PARSE)).toBe('fl-pd-9');
  });

  it('resolves county officers, school boards, municipal offices, and special districts', () => {
    expect(
      resolveOffice(
        row('Board of County Commissioners, District 3', { jurisdiction_text: 'Orange County' }),
        PARSE,
      ),
    ).toBe('fl-orange-comm-3');
    expect(resolveOffice(row('Orange County Sheriff'), PARSE)).toBe('fl-orange-sheriff');
    expect(
      resolveOffice(row('Property Appraiser', { jurisdiction_text: 'Orange County' }), PARSE),
    ).toBe('fl-orange-pa');
    expect(resolveOffice(row('Tax Collector', { jurisdiction_text: 'Orange County' }), PARSE)).toBe(
      'fl-orange-tc',
    );
    expect(
      resolveOffice(row('Supervisor of Elections', { jurisdiction_text: 'Orange County' }), PARSE),
    ).toBe('fl-orange-soe');
    expect(
      resolveOffice(
        row('Clerk of the Circuit Court and Comptroller', { jurisdiction_text: 'Orange County' }),
        PARSE,
      ),
    ).toBe('fl-orange-clerk');
    expect(
      resolveOffice(
        row('School Board Member, District 2', { jurisdiction_text: 'Orange County' }),
        PARSE,
      ),
    ).toBe('fl-orange-sb-2');
    expect(
      resolveOffice(
        row('Superintendent of Schools', { jurisdiction_text: 'Orange County' }),
        PARSE,
      ),
    ).toBe('fl-orange-supt');
    expect(resolveOffice(row('City of Orlando Mayor'), PARSE)).toBe('fl-orlando-mayor');
    expect(resolveOffice(row('Orlando City Commissioner, District 4'), PARSE)).toBe(
      'fl-orlando-comm-4',
    );
    expect(resolveOffice(row('Orange Soil & Water Conservation Dist, Group 1'), PARSE)).toBe(
      'fl-orange-swcd',
    );
  });

  it('rejects presidential, amendments, party committees, and wrong state', () => {
    expect(resolveOffice(row('President of the United States'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment 2'), PARSE)).toBeNull();
    expect(resolveOffice(row('Republican State Committeeman'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'GA' })).toBeNull();
  });
});
