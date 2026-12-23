import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ct.ts';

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
    source_url: 'https://ctemspublic.tgstg.net/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:CT', kind: 'state', name: 'Connecticut', parentKey: null },
  { key: 'census:090001', kind: 'city', name: 'Hartford city', parentKey: null },
  { key: 'census:090002', kind: 'city', name: 'Waterbury city', parentKey: null },
  { key: 'census:090010', kind: 'township', name: 'Greenwich town', parentKey: null },
  { key: 'census:090011', kind: 'township', name: 'West Hartford town', parentKey: null },
  {
    key: 'census:090100',
    kind: 'school_district',
    name: 'Hartford School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ct-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-cd-1',
    title: 'U.S. Representative, Congressional District 1',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:cd:0901',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-gov',
    title: 'Governor of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-ltgov',
    title: 'Lieutenant Governor of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-sots',
    title: 'Secretary of the State of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-treas',
    title: 'Treasurer of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-comp',
    title: 'Comptroller of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-ag',
    title: 'Attorney General of Connecticut',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:state:09',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-sen-4',
    title: 'State Senator, District 4',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:sldu:09004',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-house-151',
    title: 'State Representative, District 151',
    jurisdictionKey: 'state:CT',
    districtKey: 'tiger:sldl:09151',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-probate-3',
    title: 'Judge of probate, Tobacco Valley Probate District',
    jurisdictionKey: 'state:CT',
    districtKey: 'county_union:CT:court-probate-tobacco-valley',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-probate-54',
    title: 'Judge of probate, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-hartford-mayor',
    title: 'Mayor, Hartford city',
    jurisdictionKey: 'census:090001',
    districtKey: 'tiger:place:0937000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-hartford-council',
    title: 'Court of Common Council member, Hartford city',
    jurisdictionKey: 'census:090001',
    districtKey: 'tiger:place:0937000',
    officeTypeId: 'city-council',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'ct-waterbury-ald-2',
    title: 'Board of Aldermen member, Waterbury city District 2',
    jurisdictionKey: 'census:090002',
    districtKey: 'parent_fallback:census:090002:district-2',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ct-greenwich-first-sel',
    title: 'First selectman, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'township-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-greenwich-sel',
    title: 'Selectman, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'township-board',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ct-greenwich-clerk',
    title: 'Town clerk, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-greenwich-tax',
    title: 'Collector of taxes, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ct-greenwich-baa',
    title: 'Board of assessment appeals member, Greenwich town',
    jurisdictionKey: 'census:090010',
    districtKey: 'tiger:cousub:0900133620',
    officeTypeId: 'township-officer',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ct-hartford-reg',
    title: 'Registrar of voters, Hartford city',
    jurisdictionKey: 'census:090001',
    districtKey: 'tiger:place:0937000',
    officeTypeId: 'city-officer',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ct-hartford-boe',
    title: 'Hartford Board of Education',
    jurisdictionKey: 'census:090100',
    districtKey: 'tiger:unsd:0901920',
    officeTypeId: 'school-board',
    seats: 4,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'CT',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('CT results contest map', () => {
  it('resolves federal, statewide, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('ct-us-sen-c1');
    expect(resolveOffice(row('U.S. Senator', { election_date: '2022-11-08' }), PARSE)).toBe(
      'ct-us-sen-c3',
    );
    expect(resolveOffice(row('Representative in Congress', { district_text: '1' }), PARSE)).toBe(
      'ct-cd-1',
    );
    expect(resolveOffice(row('1st Congressional District'), PARSE)).toBe('ct-cd-1');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('ct-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('ct-ltgov');
    expect(resolveOffice(row('Secretary of the State'), PARSE)).toBe('ct-sots');
    expect(resolveOffice(row('Treasurer'), PARSE)).toBe('ct-treas');
    expect(resolveOffice(row('Comptroller'), PARSE)).toBe('ct-comp');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ct-ag');
    expect(resolveOffice(row('State Senator District 4'), PARSE)).toBe('ct-sen-4');
    expect(resolveOffice(row('State Representative', { district_text: '151' }), PARSE)).toBe(
      'ct-house-151',
    );
  });

  it('resolves statutory probate districts by number and name', () => {
    expect(resolveOffice(row('Judge of Probate', { district_text: '3' }), PARSE)).toBe(
      'ct-probate-3',
    );
    expect(resolveOffice(row('Judge of Probate Tobacco Valley Probate District'), PARSE)).toBe(
      'ct-probate-3',
    );
    expect(resolveOffice(row('Judge of Probate', { district_text: '54' }), PARSE)).toBe(
      'ct-probate-54',
    );
    expect(resolveOffice(row('Judge of Probate', { jurisdiction_text: 'Greenwich' }), PARSE)).toBe(
      'ct-probate-54',
    );
  });

  it('resolves municipal city, town, officer, and school board contests', () => {
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Hartford' }), PARSE)).toBe(
      'ct-hartford-mayor',
    );
    expect(
      resolveOffice(row('Court of Common Council', { jurisdiction_text: 'Hartford' }), PARSE),
    ).toBe('ct-hartford-council');
    expect(
      resolveOffice(
        row('Board of Aldermen/women', { jurisdiction_text: 'Waterbury', district_text: '2' }),
        PARSE,
      ),
    ).toBe('ct-waterbury-ald-2');
    expect(resolveOffice(row('First Selectman', { jurisdiction_text: 'Greenwich' }), PARSE)).toBe(
      'ct-greenwich-first-sel',
    );
    expect(
      resolveOffice(row('Board of Selectmen Full Term', { jurisdiction_text: 'Greenwich' }), PARSE),
    ).toBe('ct-greenwich-sel');
    expect(resolveOffice(row('City/Town Clerk', { jurisdiction_text: 'Greenwich' }), PARSE)).toBe(
      'ct-greenwich-clerk',
    );
    expect(resolveOffice(row('Tax Collector', { jurisdiction_text: 'Greenwich' }), PARSE)).toBe(
      'ct-greenwich-tax',
    );
    expect(
      resolveOffice(
        row('Board of Assessment Appeals To Fill Vacancy', { jurisdiction_text: 'Greenwich' }),
        PARSE,
      ),
    ).toBe('ct-greenwich-baa');
    expect(
      resolveOffice(row('Registrar of Voters', { jurisdiction_text: 'Hartford' }), PARSE),
    ).toBe('ct-hartford-reg');
    expect(resolveOffice(row('Hartford Board of Education'), PARSE)).toBe('ct-hartford-boe');
  });

  it('rejects presidential, ballot questions, and non-CT contexts', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment Question 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Senator District 37'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'MA' })).toBeNull();
  });
});
