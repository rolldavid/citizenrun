import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './nv.ts';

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
    source_url: 'https://www.nvsos.gov/sos/elections',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NV', kind: 'state', name: 'Nevada', parentKey: null },
  { key: 'census:320001', kind: 'county', name: 'Clark County', parentKey: null },
  { key: 'census:320002', kind: 'county', name: 'Douglas County', parentKey: null },
  { key: 'census:320003', kind: 'city', name: 'Carson City', parentKey: null },
  { key: 'census:320100', kind: 'city', name: 'Las Vegas city', parentKey: null },
  { key: 'census:320101', kind: 'city', name: 'Mesquite city', parentKey: null },
  {
    key: 'census:320200',
    kind: 'school_district',
    name: 'Clark County School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nv-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-cd-3',
    title: 'U.S. Representative, Nevada District 3',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:cd:3203',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-gov',
    title: 'Governor of Nevada',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-ltgov',
    title: 'Lieutenant Governor of Nevada',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-sos',
    title: 'Nevada Secretary of State',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-treas',
    title: 'Nevada State Treasurer',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-ctrl',
    title: 'Nevada State Controller',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-ag',
    title: 'Attorney General of Nevada',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-sen-11',
    title: 'State Senator, District 11',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:sldu:32011',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-asm-21',
    title: 'Member of the Assembly, District 21',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:sldl:32021',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-sc-c',
    title: 'Justice of the Nevada Supreme Court, Seat C',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-coa-2',
    title: 'Nevada Court of Appeals Judge, Department 2',
    jurisdictionKey: 'state:NV',
    districtKey: 'tiger:state:32',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-dc-8-fam-b',
    title: 'Nevada District Court Judge, Eighth Judicial District, Family Division, Department B',
    jurisdictionKey: 'state:NV',
    districtKey: 'county_union:NV:court-district-8',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-sboe-2',
    title: 'State Board of Education, District 2',
    jurisdictionKey: 'state:NV',
    districtKey: 'parent_fallback:state:NV:sboe-2',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-regent-12',
    title: 'Board of Regents, District 12',
    jurisdictionKey: 'state:NV',
    districtKey: 'parent_fallback:state:NV:regent-12',
    officeTypeId: 'university-regent',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-clark-comm-b',
    title: 'Clark County Commissioner, District B',
    jurisdictionKey: 'census:320001',
    districtKey: 'parent_fallback:census:320001:district-b',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-douglas-ct',
    title: 'Douglas County Clerk-Treasurer',
    jurisdictionKey: 'census:320002',
    districtKey: 'census:320002',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-carson-cr',
    title: 'Carson City Clerk-Recorder',
    jurisdictionKey: 'census:320003',
    districtKey: 'census:320003',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-lv-mayor',
    title: 'Las Vegas city Mayor',
    jurisdictionKey: 'census:320100',
    districtKey: 'census:320100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-lv-w5',
    title: 'Las Vegas city Council Member, Ward 5',
    jurisdictionKey: 'census:320100',
    districtKey: 'parent_fallback:census:320100:ward-5',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-mesq-s2',
    title: 'Mesquite city Council Member, Seat 2',
    jurisdictionKey: 'census:320101',
    districtKey: 'census:320101',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nv-ccsd-f',
    title: 'Clark County School District Board of Trustees, District F',
    jurisdictionKey: 'census:320200',
    districtKey: 'parent_fallback:census:320200:district-f',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'NV',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NV results contest map', () => {
  it('resolves federal, statewide, legislative, judicial, SBOE, and Regents contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('nv-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Democratic', { election_date: '2022-06-14' }),
        PARSE,
      ),
    ).toBe('nv-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative District 3 (REP)'), PARSE)).toBe('nv-cd-3');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('nv-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('nv-ltgov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('nv-sos');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('nv-treas');
    expect(resolveOffice(row('State Controller'), PARSE)).toBe('nv-ctrl');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('nv-ag');
    expect(resolveOffice(row('State Senator District 11'), PARSE)).toBe('nv-sen-11');
    expect(resolveOffice(row('State Assembly District 21'), PARSE)).toBe('nv-asm-21');
    expect(resolveOffice(row('Supreme Court Justice Seat C'), PARSE)).toBe('nv-sc-c');
    expect(resolveOffice(row('Court of Appeals Judge Dept. 2'), PARSE)).toBe('nv-coa-2');
    expect(
      resolveOffice(
        row('District Court Judge, 8th Judicial District, Family Division, Dept. B'),
        PARSE,
      ),
    ).toBe('nv-dc-8-fam-b');
    expect(resolveOffice(row('State Board of Education District 2'), PARSE)).toBe('nv-sboe-2');
    expect(resolveOffice(row('Board of Regents District 12'), PARSE)).toBe('nv-regent-12');
  });

  it('resolves county lettered districts, combined clerk roles, Carson City, municipal, and school boards', () => {
    expect(resolveOffice(row('Clark County Commissioner District B'), PARSE)).toBe(
      'nv-clark-comm-b',
    );
    expect(resolveOffice(row('Douglas County Clerk-Treasurer'), PARSE)).toBe('nv-douglas-ct');
    expect(resolveOffice(row('Carson City Clerk-Recorder'), PARSE)).toBe('nv-carson-cr');
    expect(resolveOffice(row('Mayor, City of Las Vegas'), PARSE)).toBe('nv-lv-mayor');
    expect(
      resolveOffice(row('City of Las Vegas, Councilman', { district_text: 'Ward 5' }), PARSE),
    ).toBe('nv-lv-w5');
    expect(
      resolveOffice(row('City of Mesquite, Councilmember', { district_text: 'Seat 2' }), PARSE),
    ).toBe('nv-mesq-s2');
    expect(resolveOffice(row('Clark County School District Trustee District F'), PARSE)).toBe(
      'nv-ccsd-f',
    );
  });

  it('rejects questions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President of the United States',
      'State Question 3',
      'U.S. Representative District 5',
      'State Senator District 22',
      'State Assembly District 43',
      'Board of Regents District 14',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'AZ' })).toBeNull();
  });
});
