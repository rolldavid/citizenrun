import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './mt.ts';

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
    source_url: 'https://sosmt.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MT', kind: 'state', name: 'Montana', parentKey: null },
  { key: 'census:300001', kind: 'county', name: 'Missoula County', parentKey: null },
  { key: 'census:300002', kind: 'city', name: 'Butte-Silver Bow', parentKey: null },
  { key: 'census:300100', kind: 'city', name: 'Missoula city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'mt-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-cd-1',
    title: 'U.S. Representative, Montana District 1',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:cd:3001',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-gov',
    title: 'Governor of Montana',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sos',
    title: 'Montana Secretary of State',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-ag',
    title: 'Attorney General of Montana',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-aud',
    title: 'Montana State Auditor',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-spi',
    title: 'Superintendent of Public Instruction',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-clerk',
    title: 'Clerk of the Montana Supreme Court',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-psc-4',
    title: 'Montana Public Service Commissioner, District 4',
    jurisdictionKey: 'state:MT',
    districtKey: 'parent_fallback:state:MT:psc-4',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sen-48',
    title: 'State Senator, District 48',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:sldu:30048',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-rep-95',
    title: 'State Representative, District 95',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:sldl:30095',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-chief',
    title: 'Chief Justice of the Montana Supreme Court',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-j3',
    title: 'Montana Supreme Court Justice No. 3',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-dc-4-dept2',
    title: 'Montana District Court Judge, 4th Judicial District, Department 2',
    jurisdictionKey: 'state:MT',
    districtKey: 'county_union:MT:court-district-4',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-clk-dc',
    title: 'Missoula County Clerk of the District Court',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-cr',
    title: 'Missoula County Clerk and Recorder',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-sheriff',
    title: 'Missoula County Sheriff',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-bsb-exec',
    title: 'Butte-Silver Bow Chief Executive',
    jurisdictionKey: 'census:300002',
    districtKey: 'census:300002',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-bsb-d7',
    title: 'Butte-Silver Bow Council of Commissioners, District 7',
    jurisdictionKey: 'census:300002',
    districtKey: 'parent_fallback:census:300002:district-7',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-mayor',
    title: 'Missoula city Mayor',
    jurisdictionKey: 'census:300100',
    districtKey: 'census:300100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'MT',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MT results contest map', () => {
  it('resolves federal, statewide, PSC, legislative, and judicial contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('mt-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Republican', { election_date: '2026-06-02' }),
        PARSE,
      ),
    ).toBe('mt-us-sen-c2');
    expect(resolveOffice(row('U.S. Representative District 1 (DEM)'), PARSE)).toBe('mt-cd-1');
    expect(resolveOffice(row('Governor & Lt. Governor'), PARSE)).toBe('mt-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('mt-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('mt-ag');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('mt-aud');
    expect(resolveOffice(row('State Superintendent of Public Instruction'), PARSE)).toBe('mt-spi');
    expect(resolveOffice(row('Clerk of the Supreme Court'), PARSE)).toBe('mt-sc-clerk');
    expect(resolveOffice(row('Public Service Commissioner District 4'), PARSE)).toBe('mt-psc-4');
    expect(resolveOffice(row('State Senator District 48'), PARSE)).toBe('mt-sen-48');
    expect(resolveOffice(row('State Representative District 95'), PARSE)).toBe('mt-rep-95');
    expect(resolveOffice(row('Supreme Court Chief Justice'), PARSE)).toBe('mt-sc-chief');
    expect(resolveOffice(row('Supreme Court Justice #3'), PARSE)).toBe('mt-sc-j3');
    expect(resolveOffice(row('District Court Judge, 4th Judicial District, Dept. 2'), PARSE)).toBe(
      'mt-dc-4-dept2',
    );
  });

  it('resolves county row officers, Butte-Silver Bow consolidated seats, and city mayors', () => {
    expect(
      resolveOffice(
        row('Clerk of District Court', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBe('mt-miss-clk-dc');
    expect(resolveOffice(row('Missoula County Clerk & Recorder'), PARSE)).toBe('mt-miss-cr');
    expect(resolveOffice(row('Sheriff/Coroner', { jurisdiction_text: 'Missoula' }), PARSE)).toBe(
      'mt-miss-sheriff',
    );
    expect(resolveOffice(row('Butte-Silver Bow Chief Executive'), PARSE)).toBe('mt-bsb-exec');
    expect(resolveOffice(row('Butte-Silver Bow Commissioner District 7'), PARSE)).toBe('mt-bsb-d7');
    expect(resolveOffice(row('Mayor, City of Missoula'), PARSE)).toBe('mt-miss-mayor');
  });

  it('rejects retention, initiatives, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President',
      'Constitutional Initiative CI-128',
      'District Court Judge Retention - Shall Judge Fixture One Be Retained?',
      'U.S. Representative District 3',
      'State Senator District 51',
      'State Representative District 101',
      'Supreme Court Justice #7',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'WY' })).toBeNull();
  });
});
