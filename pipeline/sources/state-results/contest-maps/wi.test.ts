import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './wi.ts';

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
    source_url: 'https://elections.wi.gov/elections/election-results',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:WI', kind: 'state', name: 'Wisconsin', parentKey: null },
  { key: 'census:550001', kind: 'county', name: 'Milwaukee County', parentKey: null },
  { key: 'census:550002', kind: 'county', name: 'Dane County', parentKey: null },
  { key: 'census:550003', kind: 'county', name: 'St. Croix County', parentKey: null },
  { key: 'census:550004', kind: 'county', name: 'Grant County', parentKey: null },
  { key: 'census:550100', kind: 'city', name: 'Madison city', parentKey: null },
  { key: 'census:550101', kind: 'city', name: 'Shorewood village', parentKey: null },
  {
    key: 'census:550200',
    kind: 'school_district',
    name: 'Milwaukee School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'wi-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-cd-2',
    title: 'U.S. Representative, Wisconsin District 2',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:cd:5502',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-gov',
    title: 'Governor of Wisconsin',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-sos',
    title: 'Wisconsin Secretary of State',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-treas',
    title: 'Wisconsin State Treasurer',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-ag',
    title: 'Attorney General of Wisconsin',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-spi',
    title: 'State Superintendent of Public Instruction',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-sen-16',
    title: 'State Senator, District 16',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:sldu:55016',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-asm-77',
    title: 'State Representative to the Assembly, District 77',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:sldl:55077',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-sc',
    title: 'Justice of the Wisconsin Supreme Court',
    jurisdictionKey: 'state:WI',
    districtKey: 'tiger:state:55',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'wi-coa-4',
    title: 'Judge of the Wisconsin Court of Appeals, District IV',
    jurisdictionKey: 'state:WI',
    districtKey: 'county_union:WI:court-appeals-district-4',
    officeTypeId: 'state-appellate-judge',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'wi-cc-dane',
    title: 'Circuit Court Judge, Dane County',
    jurisdictionKey: 'state:WI',
    districtKey: 'county_union:WI:court-circuit-dane',
    officeTypeId: 'trial-judge',
    seats: 17,
    placeholder: false,
  },
  {
    slug: 'wi-cc-bp',
    title: 'Circuit Court Judge, Buffalo and Pepin Counties',
    jurisdictionKey: 'state:WI',
    districtKey: 'county_union:WI:court-circuit-buffalo-pepin',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-da-sm',
    title: 'District Attorney, Shawano and Menominee Counties',
    jurisdictionKey: 'state:WI',
    districtKey: 'county_union:WI:da-shawano-menominee',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-milw-exec',
    title: 'Milwaukee County Executive',
    jurisdictionKey: 'census:550001',
    districtKey: 'census:550001',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-milw-comp',
    title: 'Milwaukee County Comptroller',
    jurisdictionKey: 'census:550001',
    districtKey: 'census:550001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-dane-sheriff',
    title: 'Dane County Sheriff',
    jurisdictionKey: 'census:550002',
    districtKey: 'census:550002',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-dane-cc',
    title: 'Dane County Clerk of Circuit Court',
    jurisdictionKey: 'census:550002',
    districtKey: 'census:550002',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-stcroix-sheriff',
    title: 'St. Croix County Sheriff',
    jurisdictionKey: 'census:550003',
    districtKey: 'census:550003',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-grant-coroner',
    title: 'Grant County Coroner',
    jurisdictionKey: 'census:550004',
    districtKey: 'census:550004',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-dane-rod',
    title: 'Dane County Register of Deeds',
    jurisdictionKey: 'census:550002',
    districtKey: 'census:550002',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-mad-mayor',
    title: 'Madison city Mayor',
    jurisdictionKey: 'census:550100',
    districtKey: 'census:550100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-shore-pres',
    title: 'Shorewood village President',
    jurisdictionKey: 'census:550101',
    districtKey: 'census:550101',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-mps-d5',
    title: 'Milwaukee School District Board of School Directors, District 5',
    jurisdictionKey: 'census:550200',
    districtKey: 'parent_fallback:census:550200:district-5',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wi-mps-al',
    title: 'Milwaukee School District Board of School Directors, At Large',
    jurisdictionKey: 'census:550200',
    districtKey: 'census:550200',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'WI',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('WI results contest map', () => {
  it('resolves federal, statewide, legislative, Supreme Court, Court of Appeals, and multi-county circuits/DAs', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('wi-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Democratic', { election_date: '2022-08-09' }),
        PARSE,
      ),
    ).toBe('wi-us-sen-c3');
    expect(resolveOffice(row('Representative in Congress District 2 (DEM)'), PARSE)).toBe(
      'wi-cd-2',
    );
    expect(resolveOffice(row('Governor / Lieutenant Governor'), PARSE)).toBe('wi-gov');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('wi-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('wi-sos');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('wi-treas');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('wi-ag');
    expect(resolveOffice(row('State Superintendent of Public Instruction'), PARSE)).toBe('wi-spi');
    expect(resolveOffice(row('State Senator District 16'), PARSE)).toBe('wi-sen-16');
    expect(resolveOffice(row('Representative to the Assembly District 77'), PARSE)).toBe(
      'wi-asm-77',
    );
    expect(resolveOffice(row('Justice of the Supreme Court'), PARSE)).toBe('wi-sc');
    expect(resolveOffice(row('Court of Appeals Judge District 4'), PARSE)).toBe('wi-coa-4');
    expect(resolveOffice(row('Judge of the Wisconsin Court of Appeals, District IV'), PARSE)).toBe(
      'wi-coa-4',
    );
    expect(resolveOffice(row('Dane County Circuit Court Judge, Branch 7'), PARSE)).toBe(
      'wi-cc-dane',
    );
    expect(resolveOffice(row('Buffalo/Pepin Counties Circuit Court Judge'), PARSE)).toBe(
      'wi-cc-bp',
    );
    expect(resolveOffice(row('Shawano/Menominee Counties District Attorney'), PARSE)).toBe(
      'wi-da-sm',
    );
  });

  it('resolves county row officers, municipal executives, and Milwaukee School Board', () => {
    expect(resolveOffice(row('Milwaukee County Executive'), PARSE)).toBe('wi-milw-exec');
    expect(resolveOffice(row('Milwaukee County Comptroller'), PARSE)).toBe('wi-milw-comp');
    expect(resolveOffice(row('Dane County Sheriff'), PARSE)).toBe('wi-dane-sheriff');
    expect(resolveOffice(row('Sheriff', { jurisdiction_text: 'Dane County' }), PARSE)).toBe(
      'wi-dane-sheriff',
    );
    expect(resolveOffice(row('Sheriff, Dane County'), PARSE)).toBe('wi-dane-sheriff');
    expect(resolveOffice(row('St Croix County Sheriff'), PARSE)).toBe('wi-stcroix-sheriff');
    expect(resolveOffice(row('Dane County Clerk of Circuit Court'), PARSE)).toBe('wi-dane-cc');
    expect(resolveOffice(row('Dane County Clerk of Courts'), PARSE)).toBe('wi-dane-cc');
    expect(resolveOffice(row('Clerk of Courts', { jurisdiction_text: 'Dane County' }), PARSE)).toBe(
      'wi-dane-cc',
    );
    expect(resolveOffice(row('Coroner - Grant County'), PARSE)).toBe('wi-grant-coroner');
    expect(resolveOffice(row('Dane County Register of Deeds'), PARSE)).toBe('wi-dane-rod');
    expect(resolveOffice(row('Mayor, City of Madison'), PARSE)).toBe('wi-mad-mayor');
    expect(resolveOffice(row('Shorewood Village President'), PARSE)).toBe('wi-shore-pres');
    expect(resolveOffice(row('Milwaukee School Board District 5'), PARSE)).toBe('wi-mps-d5');
    expect(resolveOffice(row('Milwaukee School Board At-Large'), PARSE)).toBe('wi-mps-al');
  });

  it('rejects referendums, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President / Vice President',
      'Statewide Referendum Question 1',
      'Representative in Congress District 9',
      'State Senator District 34',
      'Representative to the Assembly District 100',
      'Court of Appeals Judge District 5',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'MN' })).toBeNull();
  });
});
