import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ms.ts';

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
    source_url: 'https://www.sos.ms.gov/elections-voting',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MS', kind: 'state', name: 'Mississippi', parentKey: null },
  { key: 'census:280001', kind: 'county', name: 'Hinds County', parentKey: null },
  { key: 'census:280100', kind: 'city', name: 'Jackson city', parentKey: null },
  {
    key: 'census:280200',
    kind: 'school_district',
    name: 'Madison County School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ms-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-cd-2',
    title: 'U.S. Representative, Congressional District 2',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:cd:2802',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-gov',
    title: 'Governor of Mississippi',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-ltgov',
    title: 'Lieutenant Governor of Mississippi',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-sos',
    title: 'Mississippi Secretary of State',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-ag',
    title: 'Mississippi Attorney General',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-treas',
    title: 'Mississippi State Treasurer',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-aud',
    title: 'Mississippi State Auditor',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-agr',
    title: 'Mississippi Commissioner of Agriculture and Commerce',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-ins',
    title: 'Mississippi Commissioner of Insurance',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:state:28',
    officeTypeId: 'insurance-commissioner',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-psc-central',
    title: 'Public Service Commissioner, Central District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:psc-central',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-trans-north',
    title: 'Transportation Commissioner, Northern District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:trans-northern',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-sen-28',
    title: 'State Senator, District 28',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:sldu:28028',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-house-66',
    title: 'State Representative, District 66',
    jurisdictionKey: 'state:MS',
    districtKey: 'tiger:sldl:28066',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-sc-1',
    title: 'Justice of the Supreme Court of Mississippi, First District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-supreme-district-1',
    officeTypeId: 'state-appellate-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ms-coa-2',
    title: 'Judge of the Court of Appeals of Mississippi, Second District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-appeals-district-2',
    officeTypeId: 'state-appellate-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ms-circ-7',
    title: 'Judge of the Seventh Circuit Court District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-circuit-district-7',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ms-chan-3',
    title: 'Chancellor of the Third Chancery Court District',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-chancery-district-3',
    officeTypeId: 'trial-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ms-chan-3-p3',
    title: 'Chancellor of the Third Chancery Court District, Place Three',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-chancery-district-3',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-chan-7-1',
    title: 'Chancellor of the Seventh Chancery Court District, Subdistrict 7-1',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-chancery-subdistrict-7-1',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-chan-11-p3',
    title: 'Chancellor of the Eleventh Chancery Court District, Place Three',
    jurisdictionKey: 'state:MS',
    districtKey: 'county_union:MS:court-chancery-district-11',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-hinds-ccj',
    title: 'Judge of the County Court of Hinds County',
    jurisdictionKey: 'census:280001',
    districtKey: 'tiger:county:28049',
    officeTypeId: 'trial-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ms-hinds-sup-2',
    title: 'Hinds County Board of Supervisors, District 2',
    jurisdictionKey: 'census:280001',
    districtKey: 'parent_fallback:census:280001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-hinds-ec-3',
    title: 'Hinds County Election Commissioner, District 3',
    jurisdictionKey: 'census:280001',
    districtKey: 'tiger:county:28049',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-hinds-chancery',
    title: 'Hinds County Chancery Clerk',
    jurisdictionKey: 'census:280001',
    districtKey: 'tiger:county:28049',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-hinds-tax',
    title: 'Hinds County Tax Assessor',
    jurisdictionKey: 'census:280001',
    districtKey: 'tiger:county:28049',
    officeTypeId: 'county-assessor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-jackson-mayor',
    title: 'Jackson city Mayor',
    jurisdictionKey: 'census:280100',
    districtKey: 'tiger:place:2836000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ms-madison-sb-4',
    title: 'Madison County School District Board of Education, District 4',
    jurisdictionKey: 'census:280200',
    districtKey: 'parent_fallback:census:280200:district-4',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'MS',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MS results contest map', () => {
  it('resolves federal, statewide executive, PSC, Transportation, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('ms-us-sen-c1');
    expect(resolveOffice(row('U.S. Representative, District 2'), PARSE)).toBe('ms-cd-2');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('ms-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('ms-ltgov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('ms-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ms-ag');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('ms-treas');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('ms-aud');
    expect(resolveOffice(row('Commissioner of Agriculture and Commerce'), PARSE)).toBe('ms-agr');
    expect(resolveOffice(row('Commissioner of Insurance'), PARSE)).toBe('ms-ins');
    expect(resolveOffice(row('Public Service Commissioner, Central District'), PARSE)).toBe(
      'ms-psc-central',
    );
    expect(resolveOffice(row('Transportation Commissioner, Northern District'), PARSE)).toBe(
      'ms-trans-north',
    );
    expect(resolveOffice(row('State Senator, District 28'), PARSE)).toBe('ms-sen-28');
    expect(resolveOffice(row('State Representative, District 66'), PARSE)).toBe('ms-house-66');
  });

  it('resolves Supreme, Appeals, Circuit, Chancery, and County courts', () => {
    expect(resolveOffice(row('Supreme Court Justice, District 1, Position 2'), PARSE)).toBe(
      'ms-sc-1',
    );
    expect(resolveOffice(row('Court of Appeals Judge, District 2, Position 1'), PARSE)).toBe(
      'ms-coa-2',
    );
    expect(resolveOffice(row('Judge, Court of Appeals, District 2, Position 1'), PARSE)).toBe(
      'ms-coa-2',
    );
    expect(resolveOffice(row('Circuit Judge, 7th District, Place 1'), PARSE)).toBe('ms-circ-7');
    expect(resolveOffice(row('Chancery Judge, 7th District, Subdistrict 7-1'), PARSE)).toBe(
      'ms-chan-7-1',
    );
    expect(resolveOffice(row('Chancery Court Judge, District 7, Sub-District 7-1'), PARSE)).toBe(
      'ms-chan-7-1',
    );
    expect(resolveOffice(row('Chancery Judge, District 7, Place 1, Subdistrict 1'), PARSE)).toBe(
      'ms-chan-7-1',
    );
    expect(resolveOffice(row('Chancery Court Judge, District 3, Place 1'), PARSE)).toBe(
      'ms-chan-3',
    );
    expect(resolveOffice(row('Chancery Court Judge, District 3, Place 3'), PARSE)).toBe(
      'ms-chan-3-p3',
    );
    expect(resolveOffice(row('Chancery Judge, Eleventh District, Place Three'), PARSE)).toBe(
      'ms-chan-11-p3',
    );
    expect(resolveOffice(row('Judge of the County Court of Hinds County'), PARSE)).toBe(
      'ms-hinds-ccj',
    );
  });

  it('resolves county supervisors, election commissioners, row officers, mayors, and school boards', () => {
    expect(
      resolveOffice(
        row('Board of Supervisors, District 2', { jurisdiction_text: 'Hinds County' }),
        PARSE,
      ),
    ).toBe('ms-hinds-sup-2');
    expect(
      resolveOffice(
        row('Election Commissioner, District 3', { jurisdiction_text: 'Hinds County' }),
        PARSE,
      ),
    ).toBe('ms-hinds-ec-3');
    expect(resolveOffice(row('Hinds County Chancery Clerk'), PARSE)).toBe('ms-hinds-chancery');
    expect(resolveOffice(row('Hinds County Tax Assessor/Collector'), PARSE)).toBe('ms-hinds-tax');
    expect(resolveOffice(row('Jackson Mayor'), PARSE)).toBe('ms-jackson-mayor');
    expect(resolveOffice(row('Madison County School Board, District 4'), PARSE)).toBe(
      'ms-madison-sb-4',
    );
  });

  it('rejects presidential, initiatives, and wrong state', () => {
    expect(resolveOffice(row('President of the United States'), PARSE)).toBeNull();
    expect(resolveOffice(row('Initiative 65'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'AL' })).toBeNull();
  });
});
