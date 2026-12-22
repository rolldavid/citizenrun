import { countyUnionDistrictKey } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './nh.ts';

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
    source_url: 'https://www.sos.nh.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NH', kind: 'state', name: 'New Hampshire', parentKey: null },
  { key: 'census:330001', kind: 'county', name: 'Hillsborough County', parentKey: null },
  { key: 'census:330100', kind: 'city', name: 'Manchester city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nh-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:state:33',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:state:33',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-cd-1',
    title: 'U.S. Representative, New Hampshire District 1',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:cd:3301',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-gov',
    title: 'Governor of New Hampshire',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:state:33',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-ec-4',
    title: 'Executive Councilor, District 4',
    jurisdictionKey: 'state:NH',
    districtKey: countyUnionDistrictKey('NH', 'executive-council-district-4'),
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-sen-18',
    title: 'State Senator, District 18',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:sldu:33018',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-rep-h12',
    title: 'State Representative, Hillsborough District 12',
    jurisdictionKey: 'state:NH',
    districtKey: 'tiger:sldl:33512',
    officeTypeId: 'state-house',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'nh-rep-h40',
    title: 'State Representative, Hillsborough District 40',
    jurisdictionKey: 'state:NH',
    districtKey: 'sldl_union:NH:hillsborough-40',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-hill-comm-1',
    title: 'Hillsborough County Commissioner, District 1',
    jurisdictionKey: 'census:330001',
    districtKey: 'parent_fallback:census:330001:district-1',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-hill-sheriff',
    title: 'Hillsborough County Sheriff',
    jurisdictionKey: 'census:330001',
    districtKey: 'census:330001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-hill-deeds',
    title: 'Hillsborough County Register of Deeds',
    jurisdictionKey: 'census:330001',
    districtKey: 'census:330001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-hill-probate',
    title: 'Hillsborough County Register of Probate',
    jurisdictionKey: 'census:330001',
    districtKey: 'census:330001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-manch-mayor',
    title: 'Mayor, Manchester city',
    jurisdictionKey: 'census:330100',
    districtKey: 'census:330100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nh-manch-al',
    title: 'Alderman at large, Manchester city',
    jurisdictionKey: 'census:330100',
    districtKey: 'census:330100',
    officeTypeId: 'city-council',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'nh-manch-w5',
    title: 'Alderman, Manchester city Ward 5',
    jurisdictionKey: 'census:330100',
    districtKey: 'parent_fallback:census:330100:ward-5',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'NH',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NH results contest map', () => {
  it('resolves federal, Governor, Executive Council, State Senate, and State House (including floterial)', () => {
    expect(resolveOffice(row('U.S. Senator', { election_date: '2026-11-03' }), PARSE)).toBe(
      'nh-us-sen-c2',
    );
    expect(
      resolveOffice(
        row('United States Senator - Democratic', { election_date: '2022-09-13' }),
        PARSE,
      ),
    ).toBe('nh-us-sen-c3');
    expect(resolveOffice(row('Representative in Congress District 1'), PARSE)).toBe('nh-cd-1');
    expect(resolveOffice(row('Governor - Republican'), PARSE)).toBe('nh-gov');
    expect(resolveOffice(row('Executive Councilor District 4'), PARSE)).toBe('nh-ec-4');
    expect(resolveOffice(row('State Senator District 18'), PARSE)).toBe('nh-sen-18');
    expect(resolveOffice(row('State Representative, Hillsborough County District 12'), PARSE)).toBe(
      'nh-rep-h12',
    );
    expect(resolveOffice(row('State Representative Hillsborough District 40'), PARSE)).toBe(
      'nh-rep-h40',
    );
  });

  it('resolves county row officers and municipal offices without mixing Register of Deeds and Register of Probate', () => {
    expect(resolveOffice(row('County Commissioner, Hillsborough County District 1'), PARSE)).toBe(
      'nh-hill-comm-1',
    );
    expect(resolveOffice(row('Sheriff, Hillsborough County'), PARSE)).toBe('nh-hill-sheriff');
    expect(resolveOffice(row('Register of Deeds, Hillsborough County'), PARSE)).toBe(
      'nh-hill-deeds',
    );
    expect(resolveOffice(row('Register of Probate, Hillsborough County'), PARSE)).toBe(
      'nh-hill-probate',
    );
    expect(resolveOffice(row('Manchester Mayor'), PARSE)).toBe('nh-manch-mayor');
    expect(resolveOffice(row('Alderman At-Large, Manchester'), PARSE)).toBe('nh-manch-al');
    expect(resolveOffice(row('Manchester Alderman Ward 5'), PARSE)).toBe('nh-manch-w5');
  });

  it('rejects constitutional questions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President of the United States',
      'Constitutional Amendment Question 1',
      'Representative in Congress District 3',
      'Executive Councilor District 6',
      'State Senator District 25',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'VT' })).toBeNull();
  });
});
