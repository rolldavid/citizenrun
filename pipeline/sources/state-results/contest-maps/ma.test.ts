import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ma.ts';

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
    source_url: 'https://electionstats.state.ma.us/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MA', kind: 'state', name: 'Massachusetts', parentKey: null },
  { key: 'census:250001', kind: 'county', name: 'Norfolk County', parentKey: null },
  { key: 'census:250100', kind: 'city', name: 'Boston city', parentKey: null },
  { key: 'census:250200', kind: 'township', name: 'Brookline town', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ma-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-cd-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:cd:2507',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-gov',
    title: 'Governor of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sec',
    title: 'Secretary of the Commonwealth of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-ag',
    title: 'Attorney General of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-treas',
    title: 'Treasurer and Receiver-General of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-aud',
    title: 'State Auditor of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-councillor-4',
    title: "Governor's Councillor, District 4",
    jurisdictionKey: 'state:MA',
    districtKey: 'parent_fallback:state:MA:district-4',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sen-1-suffolk',
    title: 'State Senator, First Suffolk',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldu:25D30',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sen-bfh',
    title: 'State Senator, Berkshire, Hampden, Franklin and Hampshire',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldu:25D01',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-house-10-bristol',
    title: 'State Representative, 10th Bristol',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldl:25019',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-da-suffolk',
    title: 'District Attorney, Suffolk District',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-da-suffolk',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-suffolk-sheriff',
    title: 'Suffolk County Sheriff',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-county-suffolk',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-suffolk-probate',
    title: 'Suffolk County Register of Probate',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-county-suffolk',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-deeds-mid-south',
    title: 'Register of Deeds, Middlesex Southern District',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-registry-middlesex-southern',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-norfolk-comm',
    title: 'Norfolk County Commissioner',
    jurisdictionKey: 'census:250001',
    districtKey: 'tiger:county:25021',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ma-boston-mayor',
    title: 'Boston city Mayor',
    jurisdictionKey: 'census:250100',
    districtKey: 'tiger:place:2507000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-boston-council-al',
    title: 'Boston city City Council, At Large',
    jurisdictionKey: 'census:250100',
    districtKey: 'tiger:place:2507000',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ma-boston-council-3',
    title: 'Boston city City Council, District 3',
    jurisdictionKey: 'census:250100',
    districtKey: 'parent_fallback:census:250100:district-3',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-brookline-clerk',
    title: 'Brookline town Town Clerk',
    jurisdictionKey: 'census:250200',
    districtKey: 'tiger:cousub:2502109210',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-worcester-sc-a',
    title: 'Worcester School Committee District A',
    jurisdictionKey: 'census:250300',
    districtKey: 'parent_fallback:census:250300:district-a',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'MA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MA results contest map', () => {
  it('resolves federal, statewide executive, and Governor Council contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('ma-us-sen-c1');
    expect(resolveOffice(row('Representative in Congress', { district_text: '7th' }), PARSE)).toBe(
      'ma-cd-7',
    );
    expect(resolveOffice(row('Governor'), PARSE)).toBe('ma-gov');
    expect(resolveOffice(row('Secretary of the Commonwealth'), PARSE)).toBe('ma-sec');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ma-ag');
    expect(resolveOffice(row('Treasurer'), PARSE)).toBe('ma-treas');
    expect(resolveOffice(row('Auditor'), PARSE)).toBe('ma-aud');
    expect(resolveOffice(row('Councillor, Fourth District'), PARSE)).toBe('ma-councillor-4');
  });

  it('resolves named Massachusetts General Court districts in word and numeric ordinal forms', () => {
    expect(resolveOffice(row('Senator in General Court, First Suffolk'), PARSE)).toBe(
      'ma-sen-1-suffolk',
    );
    expect(resolveOffice(row('State Senator', { district_text: '1st Suffolk' }), PARSE)).toBe(
      'ma-sen-1-suffolk',
    );
    expect(
      resolveOffice(
        row('Senator in General Court, Berkshire-Hampden-Franklin-Hampshire District'),
        PARSE,
      ),
    ).toBe('ma-sen-bfh');
    expect(resolveOffice(row('Representative in General Court, Tenth Bristol'), PARSE)).toBe(
      'ma-house-10-bristol',
    );
    expect(resolveOffice(row('State Representative, 10th Bristol District'), PARSE)).toBe(
      'ma-house-10-bristol',
    );
  });

  it('resolves district attorneys, county row officers, municipal, town, and school committee contests', () => {
    expect(resolveOffice(row('District Attorney, Suffolk District'), PARSE)).toBe('ma-da-suffolk');
    expect(resolveOffice(row('Suffolk County Sheriff'), PARSE)).toBe('ma-suffolk-sheriff');
    expect(resolveOffice(row('Suffolk County Register of Probate'), PARSE)).toBe(
      'ma-suffolk-probate',
    );
    expect(resolveOffice(row('Register of Deeds, Middlesex Southern District'), PARSE)).toBe(
      'ma-deeds-mid-south',
    );
    expect(resolveOffice(row('Norfolk County Commissioner'), PARSE)).toBe('ma-norfolk-comm');
    expect(resolveOffice(row('Boston Mayor'), PARSE)).toBe('ma-boston-mayor');
    expect(resolveOffice(row('Boston City Councillor At-Large'), PARSE)).toBe(
      'ma-boston-council-al',
    );
    expect(resolveOffice(row('Boston City Council, District 3'), PARSE)).toBe(
      'ma-boston-council-3',
    );
    expect(resolveOffice(row('Brookline Town Clerk'), PARSE)).toBe('ma-brookline-clerk');
    expect(resolveOffice(row('Worcester School Committee, District A'), PARSE)).toBe(
      'ma-worcester-sc-a',
    );
  });

  it('rejects presidential, ballot questions, party committees, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Question 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Committee Man'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'CT' })).toBeNull();
  });
});
