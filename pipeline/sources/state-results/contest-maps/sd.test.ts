import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './sd.ts';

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
    source_url: 'https://electionresults.sd.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:SD', kind: 'state', name: 'South Dakota', parentKey: null },
  { key: 'census:460001', kind: 'county', name: 'Minnehaha County', parentKey: null },
  { key: 'census:460100', kind: 'city', name: 'Sioux Falls city', parentKey: null },
  {
    key: 'census:460200',
    kind: 'school_district',
    name: 'Sioux Falls School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'sd-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-cd-al',
    title: 'U.S. Representative, South Dakota At-Large',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:cd:4600',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-gov',
    title: 'Governor of South Dakota',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-sos',
    title: 'South Dakota Secretary of State',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-ag',
    title: 'South Dakota Attorney General',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-aud',
    title: 'South Dakota State Auditor',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-treas',
    title: 'South Dakota State Treasurer',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-lands',
    title: 'South Dakota Commissioner of School and Public Lands',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'oil-gas-land-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-puc',
    title: 'South Dakota Public Utilities Commissioner',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'utility-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'sd-sen-15',
    title: 'State Senator, District 15',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:sldu:46015',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-house-26a',
    title: 'State Representative, District 26A',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:sldl:4626A',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-sc-2',
    title: 'South Dakota Supreme Court Justice, Second District (retention)',
    jurisdictionKey: 'state:SD',
    districtKey: 'tiger:state:46',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-circ-2',
    title: 'South Dakota Circuit Court Judge, Second Circuit',
    jurisdictionKey: 'state:SD',
    districtKey: 'county_union:SD:court-circuit-2',
    officeTypeId: 'trial-judge',
    seats: 14,
    placeholder: false,
  },
  {
    slug: 'sd-minn-sa',
    title: "Minnehaha County State's Attorney",
    jurisdictionKey: 'census:460001',
    districtKey: 'tiger:county:46099',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-minn-reg',
    title: 'Minnehaha County Register of Deeds',
    jurisdictionKey: 'census:460001',
    districtKey: 'tiger:county:46099',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-sf-mayor',
    title: 'Sioux Falls city Mayor',
    jurisdictionKey: 'census:460100',
    districtKey: 'tiger:place:4659020',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'sd-sf-council-al',
    title: 'Sioux Falls city Council, At Large',
    jurisdictionKey: 'census:460100',
    districtKey: 'tiger:place:4659020',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'sd-sf-sb',
    title: 'Sioux Falls School District School Board',
    jurisdictionKey: 'census:460200',
    districtKey: 'tiger:unsd:4666270',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'SD',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('SD results contest map', () => {
  it('resolves federal, statewide executive (including School & Public Lands and PUC), and legislative contests', () => {
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('sd-us-sen-c3');
    expect(resolveOffice(row('United States Representative At-Large'), PARSE)).toBe('sd-cd-al');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('sd-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('sd-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('sd-ag');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('sd-aud');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('sd-treas');
    expect(resolveOffice(row('Commissioner of School and Public Lands'), PARSE)).toBe('sd-lands');
    expect(resolveOffice(row('Public Utilities Commissioner'), PARSE)).toBe('sd-puc');
    expect(resolveOffice(row('State Senator, District 15'), PARSE)).toBe('sd-sen-15');
    expect(resolveOffice(row('State Representative, District 26A'), PARSE)).toBe('sd-house-26a');
    expect(resolveOffice(row('State Representative, District 26'), PARSE)).toBeNull();
  });

  it('resolves Supreme Court retention, Circuit Courts, county officers, municipal, and school contests', () => {
    expect(resolveOffice(row('Supreme Court Justice, Second District Retention'), PARSE)).toBe(
      'sd-sc-2',
    );
    expect(resolveOffice(row('Circuit Court Judge, 2nd Circuit, Position A'), PARSE)).toBe(
      'sd-circ-2',
    );
    expect(
      resolveOffice(row("State's Attorney", { jurisdiction_text: 'Minnehaha County' }), PARSE),
    ).toBe('sd-minn-sa');
    expect(resolveOffice(row('Minnehaha County Register of Deeds'), PARSE)).toBe('sd-minn-reg');
    expect(resolveOffice(row('Sioux Falls Mayor'), PARSE)).toBe('sd-sf-mayor');
    expect(resolveOffice(row('Sioux Falls City Council At-Large'), PARSE)).toBe('sd-sf-council-al');
    expect(resolveOffice(row('Sioux Falls School Board'), PARSE)).toBe('sd-sf-sb');
  });

  it('rejects presidential, initiated measures, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Initiated Measure 28'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment H'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'ND' })).toBeNull();
  });
});
