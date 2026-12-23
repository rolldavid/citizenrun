import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './nj.ts';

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
    source_url: 'https://nj.gov/state/elections/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NJ', kind: 'state', name: 'New Jersey', parentKey: null },
  { key: 'census:340001', kind: 'county', name: 'Essex County', parentKey: null },
  { key: 'census:340002', kind: 'county', name: 'Bergen County', parentKey: null },
  { key: 'census:340100', kind: 'city', name: 'Jersey City city', parentKey: null },
  { key: 'census:340101', kind: 'city', name: 'Newark city', parentKey: null },
  { key: 'census:340200', kind: 'school_district', name: 'Newark Public Schools', parentKey: null },
  {
    key: 'census:340300',
    kind: 'special_district',
    name: 'Cherry Hill Fire District No. 13',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nj-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-cd-10',
    title: 'U.S. Representative, Congressional District 10',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:cd:3410',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-gov',
    title: 'Governor of New Jersey',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-ltgov',
    title: 'Lieutenant Governor of New Jersey',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:state:34',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-sen-28',
    title: 'State Senator, District 28',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:sldu:34028',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-asm-28',
    title: 'Member of the General Assembly, District 28',
    jurisdictionKey: 'state:NJ',
    districtKey: 'tiger:sldl:34028',
    officeTypeId: 'state-house',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'nj-essex-exec',
    title: 'Essex County Executive',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-comm-2',
    title: 'Essex County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:340001',
    districtKey: 'parent_fallback:census:340001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-bergen-comm',
    title: 'Bergen County Board of County Commissioners',
    jurisdictionKey: 'census:340002',
    districtKey: 'tiger:county:34003',
    officeTypeId: 'county-commission',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'nj-essex-clerk',
    title: 'Essex County Clerk',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-surrogate',
    title: 'Essex County Surrogate',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-essex-reg',
    title: 'Essex County Registrar of Deeds',
    jurisdictionKey: 'census:340001',
    districtKey: 'tiger:county:34013',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-mayor',
    title: 'Newark city Mayor',
    jurisdictionKey: 'census:340101',
    districtKey: 'tiger:place:3451000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-council-al',
    title: 'Newark city Council Member at Large',
    jurisdictionKey: 'census:340101',
    districtKey: 'tiger:place:3451000',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'nj-jc-ward-b',
    title: 'Jersey City city Council Member, Ward B',
    jurisdictionKey: 'census:340100',
    districtKey: 'parent_fallback:census:340100:ward-b',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nj-newark-boe',
    title: 'Newark Public Schools Board of Education',
    jurisdictionKey: 'census:340200',
    districtKey: 'tiger:unsd:3411340',
    officeTypeId: 'school-board',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'nj-ch-fire',
    title: 'Cherry Hill Fire District No. 13 Board of Fire Commissioners',
    jurisdictionKey: 'census:340300',
    districtKey: 'census:340300',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'NJ',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NJ results contest map', () => {
  it('resolves federal, Governor/Lt. Governor, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('nj-us-sen-c1');
    expect(resolveOffice(row('House of Representatives, District 10'), PARSE)).toBe('nj-cd-10');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('nj-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('nj-ltgov');
    expect(resolveOffice(row('State Senate, District 28'), PARSE)).toBe('nj-sen-28');
    expect(resolveOffice(row('General Assembly, District 28'), PARSE)).toBe('nj-asm-28');
  });

  it('resolves county commissioners (and former freeholders), row officers, municipal, school, and fire contests', () => {
    expect(resolveOffice(row('Essex County Executive'), PARSE)).toBe('nj-essex-exec');
    expect(
      resolveOffice(
        row('Board of County Commissioners, District 2', { jurisdiction_text: 'Essex County' }),
        PARSE,
      ),
    ).toBe('nj-essex-comm-2');
    expect(
      resolveOffice(
        row('Board of Chosen Freeholders', { jurisdiction_text: 'Bergen County' }),
        PARSE,
      ),
    ).toBe('nj-bergen-comm');
    expect(resolveOffice(row('Essex County Clerk'), PARSE)).toBe('nj-essex-clerk');
    expect(resolveOffice(row('Essex County Surrogate'), PARSE)).toBe('nj-essex-surrogate');
    expect(
      resolveOffice(
        row('Register of Deeds and Mortgages', { jurisdiction_text: 'Essex County' }),
        PARSE,
      ),
    ).toBe('nj-essex-reg');
    expect(resolveOffice(row('Mayor City of Newark'), PARSE)).toBe('nj-newark-mayor');
    expect(resolveOffice(row('Council-Members-at-Large City of Newark'), PARSE)).toBe(
      'nj-newark-council-al',
    );
    expect(resolveOffice(row('Jersey City Council Member, Ward B'), PARSE)).toBe('nj-jc-ward-b');
    expect(resolveOffice(row('Members of the Board of Education City of Newark'), PARSE)).toBe(
      'nj-newark-boe',
    );
    expect(
      resolveOffice(row('Cherry Hill Fire District No. 13 Board of Fire Commissioners'), PARSE),
    ).toBe('nj-ch-fire');
  });

  it('rejects presidential, public questions, party committees, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Public Question #1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Democratic County Committee'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NY' })).toBeNull();
  });
});
