import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './in.ts';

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
    source_url: 'https://enr.indianavoters.in.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:IN', kind: 'state', name: 'Indiana', parentKey: null },
  { key: 'census:180001', kind: 'county', name: 'Allen County', parentKey: null },
  { key: 'census:180002', kind: 'county', name: 'Wayne County', parentKey: null },
  { key: 'census:180100', kind: 'city', name: 'Indianapolis city (balance)', parentKey: null },
  { key: 'census:180101', kind: 'city', name: 'Carmel city', parentKey: null },
  { key: 'census:180200', kind: 'township', name: 'Center township', parentKey: null },
  { key: 'census:180201', kind: 'township', name: 'Abington township', parentKey: 'census:180002' },
  { key: 'census:180202', kind: 'township', name: 'Jackson township', parentKey: 'census:180001' },
  { key: 'census:180203', kind: 'township', name: 'Jackson township', parentKey: 'census:180002' },
  {
    key: 'census:180301',
    kind: 'school_district',
    name: 'Fort Wayne Community Schools',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'in-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-cd-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:cd:1807',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-gov',
    title: 'Governor of Indiana',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-ag',
    title: 'Indiana Attorney General',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-sos',
    title: 'Indiana Secretary of State',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-comp',
    title: 'Indiana State Comptroller',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-treas',
    title: 'Indiana Treasurer of State',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-sen-30',
    title: 'Indiana State Senator, District 30',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:sldu:18030',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-house-88',
    title: 'Indiana State Representative, District 88',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:sldl:18088',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-sc',
    title: 'Justice, Indiana Supreme Court',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'state-appellate-judge',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'in-coa-4',
    title: 'Judge, Court of Appeals of Indiana, Fourth District',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'state-appellate-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-tax',
    title: 'Judge, Indiana Tax Court',
    jurisdictionKey: 'state:IN',
    districtKey: 'tiger:state:18',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-clark-circ-3',
    title: 'Judge, Clark Circuit Court No. 3',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-clark',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-allen-sup',
    title: 'Judge, Allen Superior Court',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-allen',
    officeTypeId: 'trial-judge',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'in-carmel-ct',
    title: 'Judge, Carmel City Court',
    jurisdictionKey: 'census:180101',
    districtKey: 'tiger:place:1810342',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-dearborn-ohio-pros',
    title: 'Prosecuting Attorney, Dearborn and Ohio Counties',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:in-prosecutor-dearborn-ohio',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-marion-pros',
    title: 'Marion County Prosecuting Attorney',
    jurisdictionKey: 'census:180100',
    districtKey: 'tiger:county:18097',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-allen-comm',
    title: 'Allen County Board of Commissioners',
    jurisdictionKey: 'census:180001',
    districtKey: 'tiger:county:18003',
    officeTypeId: 'county-executive',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-allen-council-al',
    title: 'Allen County Council, At Large',
    jurisdictionKey: 'census:180001',
    districtKey: 'tiger:county:18003',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-allen-council-2',
    title: 'Allen County Council, District 2',
    jurisdictionKey: 'census:180001',
    districtKey: 'parent_fallback:census:180001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-allen-aud',
    title: 'Allen County Auditor',
    jurisdictionKey: 'census:180001',
    districtKey: 'tiger:county:18003',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-allen-clerk',
    title: 'Allen County Clerk of the Circuit Court',
    jurisdictionKey: 'census:180001',
    districtKey: 'tiger:county:18003',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-indy-mayor',
    title: 'Indianapolis Mayor',
    jurisdictionKey: 'census:180100',
    districtKey: 'tiger:place:1836003',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-indy-council-14',
    title: 'Indianapolis City-County Council, District 14',
    jurisdictionKey: 'census:180100',
    districtKey: 'parent_fallback:census:180100:district-14',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-carmel-ct-officer',
    title: 'Carmel city Clerk-Treasurer',
    jurisdictionKey: 'census:180101',
    districtKey: 'tiger:place:1810342',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-allen-circ',
    title: 'Judge, Allen Circuit Court',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-allen',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-barth-sup-1',
    title: 'Judge, Bartholomew Superior Court No. 1',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-bartholomew',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-center-trustee',
    title: 'Center township Trustee',
    jurisdictionKey: 'census:180200',
    districtKey: 'tiger:cousub:1809711458',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-abington-board',
    title: 'Abington township Board',
    jurisdictionKey: 'census:180201',
    districtKey: 'tiger:cousub:1817700118',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-jackson-allen-trustee',
    title: 'Jackson township Trustee',
    jurisdictionKey: 'census:180202',
    districtKey: 'tiger:cousub:1800337170',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-jackson-wayne-board',
    title: 'Jackson township Board',
    jurisdictionKey: 'census:180203',
    districtKey: 'tiger:cousub:1817737386',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-fwcs-board',
    title: 'Fort Wayne Community Schools School Board',
    jurisdictionKey: 'census:180301',
    districtKey: 'tiger:unsd:1803630',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'in-fwcs-board-2',
    title: 'Fort Wayne Community Schools School Board, District 2',
    jurisdictionKey: 'census:180301',
    districtKey: 'parent_fallback:census:180301:district-2',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'IN',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('IN results contest map', () => {
  it('resolves federal, statewide executive (including Comptroller/Auditor), and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('in-us-sen-c1');
    expect(resolveOffice(row('U.S. Representative, District 7'), PARSE)).toBe('in-cd-7');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('in-gov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('in-ag');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('in-sos');
    expect(resolveOffice(row('State Comptroller'), PARSE)).toBe('in-comp');
    expect(resolveOffice(row('Auditor of State'), PARSE)).toBe('in-comp');
    expect(resolveOffice(row('Treasurer of State'), PARSE)).toBe('in-treas');
    expect(resolveOffice(row('State Senator, District 30'), PARSE)).toBe('in-sen-30');
    expect(resolveOffice(row('State Representative, District 88'), PARSE)).toBe('in-house-88');
  });

  it('resolves appellate, tax, circuit, superior, and city/town courts', () => {
    expect(resolveOffice(row('Indiana Supreme Court Justice Retention'), PARSE)).toBe('in-sc');
    expect(resolveOffice(row('Court of Appeals of Indiana, 4th District'), PARSE)).toBe('in-coa-4');
    expect(resolveOffice(row('Judge, Indiana Tax Court'), PARSE)).toBe('in-tax');
    expect(resolveOffice(row('Judge, Clark Circuit Court No. 3'), PARSE)).toBe('in-clark-circ-3');
    expect(resolveOffice(row('Allen Superior Court Judge'), PARSE)).toBe('in-allen-sup');
    expect(resolveOffice(row('Bartholomew Superior Court Judge No. 1'), PARSE)).toBe(
      'in-barth-sup-1',
    );
    expect(
      resolveOffice(
        row('Judge of the Circuit Court, 38th Judicial Circuit', {
          jurisdiction_text: 'Allen County',
        }),
        PARSE,
      ),
    ).toBe('in-allen-circ');
    expect(
      resolveOffice(
        row('38th Judicial Circuit Judge', { jurisdiction_text: 'Allen County' }),
        PARSE,
      ),
    ).toBe('in-allen-circ');
    expect(resolveOffice(row('Carmel City Court Judge'), PARSE)).toBe('in-carmel-ct');
  });

  it('resolves county officers, Marion/Dearborn-Ohio prosecutors, Indianapolis, townships, and school boards', () => {
    expect(resolveOffice(row('Prosecuting Attorney, Dearborn and Ohio Counties'), PARSE)).toBe(
      'in-dearborn-ohio-pros',
    );
    expect(resolveOffice(row('Marion County Prosecuting Attorney'), PARSE)).toBe('in-marion-pros');
    expect(resolveOffice(row('Allen County Commissioner'), PARSE)).toBe('in-allen-comm');
    expect(
      resolveOffice(row('Board of County Commissioners, District 2, Allen County'), PARSE),
    ).toBe('in-allen-comm');
    expect(resolveOffice(row('Allen County Council Member, At-Large'), PARSE)).toBe(
      'in-allen-council-al',
    );
    expect(resolveOffice(row('Allen County Council At-Large'), PARSE)).toBe('in-allen-council-al');
    expect(resolveOffice(row('Allen County Council, District 2'), PARSE)).toBe(
      'in-allen-council-2',
    );
    expect(resolveOffice(row('Allen County Auditor'), PARSE)).toBe('in-allen-aud');
    expect(
      resolveOffice(
        row('Clerk of the Circuit Court', { jurisdiction_text: 'Allen County' }),
        PARSE,
      ),
    ).toBe('in-allen-clerk');
    expect(resolveOffice(row('Indianapolis Mayor'), PARSE)).toBe('in-indy-mayor');
    expect(resolveOffice(row('Indianapolis City-County Council, District 14'), PARSE)).toBe(
      'in-indy-council-14',
    );
    expect(resolveOffice(row('Carmel Clerk-Treasurer'), PARSE)).toBe('in-carmel-ct-officer');
    expect(resolveOffice(row('Center Township Trustee'), PARSE)).toBe('in-center-trustee');
    expect(resolveOffice(row('Abington Township Board Member, Wayne County'), PARSE)).toBe(
      'in-abington-board',
    );
    expect(resolveOffice(row('Jackson Township Trustee, Allen County'), PARSE)).toBe(
      'in-jackson-allen-trustee',
    );
    expect(resolveOffice(row('Jackson Township Board Member, Wayne County'), PARSE)).toBe(
      'in-jackson-wayne-board',
    );
    expect(resolveOffice(row('Jackson Township Trustee'), PARSE)).toBeNull();
    expect(
      resolveOffice(row('Fort Wayne Community Schools School Board Member, District 2'), PARSE),
    ).toBe('in-fwcs-board-2');
    expect(
      resolveOffice(row('Fort Wayne Comm Schools School Board Member Wayne Township'), PARSE),
    ).toBe('in-fwcs-board');
    expect(resolveOffice(row('School Board Member, Fort Wayne Community Schools'), PARSE)).toBe(
      'in-fwcs-board',
    );
  });

  it('rejects presidential, public questions, delegates, and wrong state', () => {
    expect(
      resolveOffice(row('President and Vice President of the United States'), PARSE),
    ).toBeNull();
    expect(resolveOffice(row('Public Question #1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Republican State Convention Delegate'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'OH' })).toBeNull();
  });
});
