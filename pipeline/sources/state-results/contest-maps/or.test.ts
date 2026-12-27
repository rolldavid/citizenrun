import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './or.ts';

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
    source_url: 'https://results.oregonvotes.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:OR', kind: 'state', name: 'Oregon', parentKey: null },
  { key: 'census:410001', kind: 'county', name: 'Multnomah County', parentKey: null },
  { key: 'census:410100', kind: 'city', name: 'Portland city', parentKey: null },
  {
    key: 'census:410200',
    kind: 'special_district',
    name: 'Central Lincoln People’s Utility District',
    parentKey: null,
  },
  {
    key: 'census:154595',
    kind: 'special_district',
    name: 'Baker Rural Fire Protection District',
    parentKey: null,
  },
  {
    key: 'census:154902',
    kind: 'special_district',
    name: 'Mount Angel Rural Fire Protection District',
    parentKey: null,
  },
  {
    key: 'census:182472',
    kind: 'school_district',
    name: 'North Wasco County School District 21',
    parentKey: null,
  },
  {
    key: 'census:111779',
    kind: 'special_district',
    name: 'Port of The Dalles',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'or-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-cd-3',
    title: 'U.S. Representative, Congressional District 3',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:cd:4103',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-gov',
    title: 'Governor of Oregon',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-sos',
    title: 'Oregon Secretary of State',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-treas',
    title: 'Oregon State Treasurer',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-ag',
    title: 'Attorney General of Oregon',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-boli',
    title: 'Commissioner of the Bureau of Labor and Industries',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'labor-commissioner',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-sen-21',
    title: 'State Senator, District 21',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:sldu:41021',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-house-42',
    title: 'State Representative, District 42',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:sldl:41042',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-sc',
    title: 'Justice of the Oregon Supreme Court',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'or-coa',
    title: 'Judge of the Oregon Court of Appeals',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'state-appellate-judge',
    seats: 13,
    placeholder: false,
  },
  {
    slug: 'or-tax',
    title: 'Judge of the Oregon Tax Court',
    jurisdictionKey: 'state:OR',
    districtKey: 'tiger:state:41',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-circ-4',
    title: 'Judge of the Circuit Court, Fourth Judicial District',
    jurisdictionKey: 'state:OR',
    districtKey: 'county_union:OR:court-district-4',
    officeTypeId: 'trial-judge',
    seats: 38,
    placeholder: false,
  },
  {
    slug: 'or-mult-da',
    title: 'Multnomah County District Attorney',
    jurisdictionKey: 'census:410001',
    districtKey: 'tiger:county:41051',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-mult-sheriff',
    title: 'Multnomah County Sheriff',
    jurisdictionKey: 'census:410001',
    districtKey: 'tiger:county:41051',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-portland-mayor',
    title: 'Portland city Mayor',
    jurisdictionKey: 'census:410100',
    districtKey: 'tiger:place:4159000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-portland-aud',
    title: 'Portland city Auditor',
    jurisdictionKey: 'census:410100',
    districtKey: 'tiger:place:4159000',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-portland-council-2',
    title: 'Portland city Council, District 2',
    jurisdictionKey: 'census:410100',
    districtKey: 'parent_fallback:census:410100:district-2',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'or-pud',
    title: 'Central Lincoln People’s Utility District Board of Directors',
    jurisdictionKey: 'census:410200',
    districtKey: 'census:410200',
    officeTypeId: 'public-power-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'or-baker-rfpd-pos-1',
    title: 'Baker Rural Fire Protection District Board of Directors, Position 1',
    jurisdictionKey: 'census:154595',
    districtKey: 'parent_fallback:census:154595:position-1',
    officeTypeId: 'fire-district-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-mount-angel-rfpd',
    title: 'Mount Angel Rural Fire Protection District Board of Directors',
    jurisdictionKey: 'census:154902',
    districtKey: 'census:154902',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'or-north-wasco-sd-21-zone-3',
    title: 'North Wasco County School District 21 Board, Zone 3',
    jurisdictionKey: 'census:182472',
    districtKey: 'parent_fallback:census:182472:zone-3',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-port-of-the-dalles',
    title: 'Port of The Dalles Board of Commissioners',
    jurisdictionKey: 'census:111779',
    districtKey: 'census:111779',
    officeTypeId: 'special-district-other',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'OR',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('OR results contest map', () => {
  it('resolves federal, statewide executive (including BOLI), and legislative contests', () => {
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('or-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative, 3rd District'), PARSE)).toBe('or-cd-3');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('or-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('or-sos');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('or-treas');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('or-ag');
    expect(resolveOffice(row('Commissioner of the Bureau of Labor and Industries'), PARSE)).toBe(
      'or-boli',
    );
    expect(resolveOffice(row('State Senator, 21st District'), PARSE)).toBe('or-sen-21');
    expect(resolveOffice(row('State Representative, 42nd District'), PARSE)).toBe('or-house-42');
  });

  it('resolves Supreme, Appeals, Tax, and Circuit courts', () => {
    expect(resolveOffice(row('Judge of the Supreme Court, Position 3'), PARSE)).toBe('or-sc');
    expect(resolveOffice(row('Judge of the Court of Appeals, Position 7'), PARSE)).toBe('or-coa');
    expect(resolveOffice(row('Judge of the Oregon Tax Court'), PARSE)).toBe('or-tax');
    expect(resolveOffice(row('Judge of the Circuit Court, 4th District, Position 12'), PARSE)).toBe(
      'or-circ-4',
    );
  });

  it('resolves county officers, Portland municipal offices, and special districts', () => {
    expect(resolveOffice(row('Multnomah County District Attorney'), PARSE)).toBe('or-mult-da');
    expect(resolveOffice(row('Multnomah County Sheriff'), PARSE)).toBe('or-mult-sheriff');
    expect(resolveOffice(row('City of Portland Mayor'), PARSE)).toBe('or-portland-mayor');
    expect(resolveOffice(row('Portland City Auditor'), PARSE)).toBe('or-portland-aud');
    expect(resolveOffice(row('Portland City Councilor, District 2'), PARSE)).toBe(
      'or-portland-council-2',
    );
    expect(resolveOffice(row('Central Lincoln PUD Director, Zone 3'), PARSE)).toBe('or-pud');
  });

  it('resolves Oregon special-district and school board May 2023/2025 contests and excludes Mount Angel RFPD', () => {
    expect(
      resolveOffice(
        row('Baker Rural Fire Protection District Director Position 14 Year Term', {
          election_date: '2023-05-16',
        }),
        PARSE,
      ),
    ).toBe('or-baker-rfpd-pos-1');
    expect(
      resolveOffice(
        row('North Wasco County SD 21 Director, Zone 3', { election_date: '2023-05-16' }),
        PARSE,
      ),
    ).toBe('or-north-wasco-sd-21-zone-3');
    expect(
      resolveOffice(
        row('Port of The Dalles Commissioner, Position 2', { election_date: '2025-05-20' }),
        PARSE,
      ),
    ).toBe('or-port-of-the-dalles');
    // Mount Angel RFPD dissolves December 31, 2026 and must never map to an office.
    expect(
      resolveOffice(
        row('Mount Angel Rural Fire Protection District Director, Position 1', {
          election_date: '2023-05-16',
        }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('Mt. Angel RFPD, Position 3', { election_date: '2025-05-20' }), PARSE),
    ).toBeNull();
  });

  it('rejects presidential, ballot measures, precinct committeepersons, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Measure 118'), PARSE)).toBeNull();
    expect(resolveOffice(row('Precinct Committeeperson'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'WA' })).toBeNull();
  });

  it('resolves compound Circuit Court district+position strings and rejects position-only or out-of-range districts', () => {
    expect(
      resolveOffice(
        row('Judge of the Circuit Court', { district_text: '4th District, Position 12' }),
        PARSE,
      ),
    ).toBe('or-circ-4');
    expect(
      resolveOffice(
        row('Judge of the Circuit Court (Vote for 1)', { district_text: 'District 4, Position 2' }),
        PARSE,
      ),
    ).toBe('or-circ-4');
    // Without a judicial district number, a bare Position string must stay unmapped.
    expect(
      resolveOffice(row('Judge of the Circuit Court', { district_text: 'Position 12' }), PARSE),
    ).toBeNull();
    expect(
      resolveOffice(row('Judge of the Circuit Court', { district_text: '28th District' }), PARSE),
    ).toBeNull();
  });
});
