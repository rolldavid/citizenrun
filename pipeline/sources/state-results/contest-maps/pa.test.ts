import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './pa.ts';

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
    source_url: 'https://www.electionreturns.pa.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
  { key: 'census:420001', kind: 'county', name: 'Allegheny County', parentKey: null },
  { key: 'census:420100', kind: 'city', name: 'Pittsburgh city', parentKey: null },
  { key: 'census:420200', kind: 'township', name: 'Lower Merion township', parentKey: null },
  {
    key: 'census:420300',
    kind: 'school_district',
    name: 'Lower Merion School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'pa-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-cd-12',
    title: 'U.S. Representative, Congressional District 12',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:cd:4212',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-gov',
    title: 'Governor of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-ltgov',
    title: 'Lieutenant Governor of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-ag',
    title: 'Attorney General of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-audgen',
    title: 'Auditor General of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-treas',
    title: 'State Treasurer of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-sen-43',
    title: 'State Senator, District 43',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:sldu:42043',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-house-23',
    title: 'State Representative, District 23',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:sldl:42023',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-sc',
    title: 'Justice of the Supreme Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'pa-sup',
    title: 'Judge of the Superior Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 15,
    placeholder: false,
  },
  {
    slug: 'pa-comm-ct',
    title: 'Judge of the Commonwealth Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'pa-phila-muni',
    title: 'Judge of the Philadelphia Municipal Court',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-1',
    officeTypeId: 'trial-judge',
    seats: 27,
    placeholder: false,
  },
  {
    slug: 'pa-cp-5',
    title: 'Judge of the Court of Common Pleas of Allegheny County',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-5',
    officeTypeId: 'trial-judge',
    seats: 43,
    placeholder: false,
  },
  {
    slug: 'pa-cp-17',
    title: 'Judge of the Court of Common Pleas of the Seventeenth Judicial District',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-17',
    officeTypeId: 'trial-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'pa-phila-da',
    title: 'Philadelphia District Attorney',
    jurisdictionKey: 'census:420101',
    districtKey: 'tiger:county:42101',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-da',
    title: 'Allegheny County District Attorney',
    jurisdictionKey: 'census:420001',
    districtKey: 'tiger:county:42003',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-proth',
    title: 'Allegheny County Prothonotary',
    jurisdictionKey: 'census:420001',
    districtKey: 'tiger:county:42003',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-pgh-mayor',
    title: 'Pittsburgh city Mayor',
    jurisdictionKey: 'census:420100',
    districtKey: 'tiger:place:4261000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-pgh-council-8',
    title: 'Pittsburgh city Council Member, District 8',
    jurisdictionKey: 'census:420100',
    districtKey: 'parent_fallback:census:420100:district-8',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-lm-sup',
    title: 'Lower Merion township Board of Supervisors',
    jurisdictionKey: 'census:420200',
    districtKey: 'tiger:cousub:4209144976',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'pa-lm-sd',
    title: 'Lower Merion School District Board of School Directors',
    jurisdictionKey: 'census:420300',
    districtKey: 'tiger:unsd:4214040',
    officeTypeId: 'school-board',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-judge-swissvale-d-2',
    title: 'Allegheny County Judge of Elections, Precinct SWISSVALE D 2',
    jurisdictionKey: 'census:420001',
    districtKey: 'precinct:PA:42003:00F750',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-inspector-swissvale-d-2',
    title: 'Allegheny County Inspector of Elections, Precinct SWISSVALE D 2',
    jurisdictionKey: 'census:420001',
    districtKey: 'precinct:PA:42003:00F750',
    officeTypeId: 'county-clerk',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'pa-phila-judge-w-1-p-1',
    title: 'Philadelphia Judge of Elections, Precinct PHILADELPHIA W 1 P 1',
    jurisdictionKey: 'census:420101',
    districtKey: 'precinct:PA:42101:000101',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'PA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('PA results contest map', () => {
  it('resolves federal, statewide executive, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('pa-us-sen-c1');
    expect(resolveOffice(row('Representative in Congress, 12th District'), PARSE)).toBe('pa-cd-12');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('pa-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('pa-ltgov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('pa-ag');
    expect(resolveOffice(row('Auditor General'), PARSE)).toBe('pa-audgen');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('pa-treas');
    expect(resolveOffice(row('Senator in the General Assembly, 43rd District'), PARSE)).toBe(
      'pa-sen-43',
    );
    expect(resolveOffice(row('Representative in the General Assembly, 23rd District'), PARSE)).toBe(
      'pa-house-23',
    );
  });

  it('resolves statewide appellate, Common Pleas, and Philadelphia Municipal courts', () => {
    expect(resolveOffice(row('Justice of the Supreme Court'), PARSE)).toBe('pa-sc');
    expect(resolveOffice(row('Judge of the Superior Court'), PARSE)).toBe('pa-sup');
    expect(resolveOffice(row('Judge of the Commonwealth Court'), PARSE)).toBe('pa-comm-ct');
    expect(resolveOffice(row('Judge of the Philadelphia Municipal Court'), PARSE)).toBe(
      'pa-phila-muni',
    );
    expect(
      resolveOffice(row('Judge of the Court of Common Pleas of Allegheny County'), PARSE),
    ).toBe('pa-cp-5');
    expect(
      resolveOffice(row('Judge of the Court of Common Pleas, 17th Judicial District'), PARSE),
    ).toBe('pa-cp-17');
  });

  it('resolves county row officers, municipal, township, and school director contests', () => {
    expect(resolveOffice(row('Philadelphia District Attorney'), PARSE)).toBe('pa-phila-da');
    expect(resolveOffice(row('Allegheny County District Attorney'), PARSE)).toBe('pa-allegheny-da');
    expect(resolveOffice(row('Allegheny County Prothonotary'), PARSE)).toBe('pa-allegheny-proth');
    expect(resolveOffice(row('Pittsburgh Mayor'), PARSE)).toBe('pa-pgh-mayor');
    expect(resolveOffice(row('Pittsburgh City Council, District 8'), PARSE)).toBe(
      'pa-pgh-council-8',
    );
    expect(resolveOffice(row('Township Supervisor Lower Merion'), PARSE)).toBe('pa-lm-sup');
    expect(resolveOffice(row('School Director Lower Merion'), PARSE)).toBe('pa-lm-sd');
  });

  it('rejects presidential, amendments, election inspectors, and wrong state', () => {
    expect(resolveOffice(row('President of the United States'), PARSE)).toBeNull();
    expect(resolveOffice(row('Proposed Constitutional Amendment 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Inspector of Election'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constable'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NJ' })).toBeNull();
  });

  it('handles Vote for N, Full Term, Twp/SD abbreviations, township commissioners, and post-office municipal names', () => {
    expect(
      resolveOffice(row('Township Commissioner Lower Merion Twp (Full Term) (Vote for 2)'), PARSE),
    ).toBe('pa-lm-sup');
    expect(resolveOffice(row('School Director Lower Merion SD (Vote for 4)'), PARSE)).toBe(
      'pa-lm-sd',
    );
    expect(resolveOffice(row('District Attorney of Allegheny County (Vote for 1)'), PARSE)).toBe(
      'pa-allegheny-da',
    );
    expect(resolveOffice(row('Member of Council Pittsburgh District 8 (4 Yr Term)'), PARSE)).toBe(
      'pa-pgh-council-8',
    );
    expect(resolveOffice(row('Township Commissioner Unknown Twp'), PARSE)).toBeNull();
  });

  it('resolves precinct Judge of Elections and Inspector of Elections contests', () => {
    expect(
      resolveOffice(
        row('Swissvale District 02 Judge of Elections', { jurisdiction_text: 'Allegheny County' }),
        PARSE,
      ),
    ).toBe('pa-allegheny-judge-swissvale-d-2');
    expect(
      resolveOffice(
        row('Majority Inspector of Elections Swissvale D 2', {
          jurisdiction_text: 'Allegheny County',
        }),
        PARSE,
      ),
    ).toBe('pa-allegheny-inspector-swissvale-d-2');
    expect(
      resolveOffice(
        row('Judge of Elections', {
          jurisdiction_text: 'Philadelphia',
          district_text: 'Philadelphia Ward 01 Division 01',
        }),
        PARSE,
      ),
    ).toBe('pa-phila-judge-w-1-p-1');
  });
});
