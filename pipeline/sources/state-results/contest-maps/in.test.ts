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
  { key: 'census:180102', kind: 'city', name: 'Advance town', parentKey: 'census:180001' },
  { key: 'census:180103', kind: 'city', name: 'Zionsville town', parentKey: 'census:180001' },
  { key: 'census:180104', kind: 'city', name: 'Fort Wayne city', parentKey: 'census:180001' },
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
    slug: 'in-clark-circ-5',
    title: 'Judge, Clark Circuit Court No. 5',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-clark',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-dearborn-ohio-circ',
    title: 'Judge, Dearborn and Ohio Circuit Court',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-dearborn-ohio',
    officeTypeId: 'trial-judge',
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
  {
    slug: 'in-allen-coroner',
    title: 'Allen County Coroner',
    jurisdictionKey: 'census:180001',
    districtKey: 'tiger:county:18003',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-carmel-mayor',
    title: 'Carmel city Mayor',
    jurisdictionKey: 'census:180101',
    districtKey: 'tiger:place:1810342',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-carmel-council-al',
    title: 'Carmel city Common Council, At Large',
    jurisdictionKey: 'census:180101',
    districtKey: 'tiger:place:1810342',
    officeTypeId: 'city-council',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'in-carmel-council-2',
    title: 'Carmel city Common Council, District 2',
    jurisdictionKey: 'census:180101',
    districtKey: 'parent_fallback:census:180101:district-2',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-advance-council',
    title: 'Advance town Council',
    jurisdictionKey: 'census:180102',
    districtKey: 'tiger:place:1800532',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'in-advance-clerk-treas',
    title: 'Advance town Clerk-Treasurer',
    jurisdictionKey: 'census:180102',
    districtKey: 'tiger:place:1800532',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-zionsville-town-court',
    title: 'Judge, Zionsville Town Court',
    jurisdictionKey: 'census:180103',
    districtKey: 'tiger:place:1886372',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-fw-mayor',
    title: 'Fort Wayne city Mayor',
    jurisdictionKey: 'census:180104',
    districtKey: 'tiger:place:1825000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-fw-clerk',
    title: 'Fort Wayne city Clerk or Clerk-Treasurer',
    jurisdictionKey: 'census:180104',
    districtKey: 'tiger:place:1825000',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-marion-center-small-claims',
    title: 'Judge, Marion County Small Claims Court, Center Township',
    jurisdictionKey: 'state:IN',
    districtKey: 'county_union:IN:court-marion',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-center-assessor',
    title: 'Center township Assessor',
    jurisdictionKey: 'census:180200',
    districtKey: 'tiger:cousub:1809711458',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'in-center-constable',
    title: 'Center township Constable',
    jurisdictionKey: 'census:180200',
    districtKey: 'tiger:cousub:1809711458',
    officeTypeId: 'township-officer',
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
    expect(
      resolveOffice(row('Judge Of The Clark Circuit Court, 4th Judicial Circuit, No. 5'), PARSE),
    ).toBe('in-clark-circ-5');
    expect(
      resolveOffice(row('Judge Of The Dearborn/ohio Circuit Court, 7th Judicial Circuit'), PARSE),
    ).toBe('in-dearborn-ohio-circ');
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
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Dearborn & Ohio Counties, 7th Judicial Circuit'),
        PARSE,
      ),
    ).toBe('in-dearborn-ohio-pros');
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
    expect(
      resolveOffice(row('Mayor Of Indianapolis', { jurisdiction_text: 'Marion' }), PARSE),
    ).toBe('in-indy-mayor');
    expect(resolveOffice(row('Indianapolis City-County Council, District 14'), PARSE)).toBe(
      'in-indy-council-14',
    );
    expect(
      resolveOffice(
        row('City-County Council, District 14', { jurisdiction_text: 'Marion' }),
        PARSE,
      ),
    ).toBe('in-indy-council-14');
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

  it('matches Indiana city/town councils, mayors, clerks, city/town judges, small claims judges, and coroners without ever falling into county council', () => {
    // Town & city council titles match their municipal council and NEVER county council.
    expect(
      resolveOffice(
        row('Advance Town Council Member', { jurisdiction_text: 'Allen County' }),
        PARSE,
      ),
    ).toBe('in-advance-council');
    expect(
      resolveOffice(
        row('Town Council Member, Town of Advance', { jurisdiction_text: 'Allen County' }),
        PARSE,
      ),
    ).toBe('in-advance-council');
    expect(resolveOffice(row('Carmel City Council At-Large'), PARSE)).toBe('in-carmel-council-al');
    expect(resolveOffice(row('Carmel Common Council, District 2'), PARSE)).toBe(
      'in-carmel-council-2',
    );
    expect(resolveOffice(row('City Council Member District 2, City of Carmel'), PARSE)).toBe(
      'in-carmel-council-2',
    );
    // An unknown town council title must NEVER fall back into the reporting county's council.
    expect(
      resolveOffice(
        row('Nonexistent Town Council Member At-Large', { jurisdiction_text: 'Allen County' }),
        PARSE,
      ),
    ).toBeNull();
    // Bare "Council At Large" with no "County" marker must NEVER fall back into county council.
    expect(
      resolveOffice(row('Council At Large', { jurisdiction_text: 'Allen County' }), PARSE),
    ).toBeNull();
    // Explicit "County Council At-Large" with reporting county still resolves cleanly.
    expect(
      resolveOffice(row('County Council At-Large', { jurisdiction_text: 'Allen County' }), PARSE),
    ).toBe('in-allen-council-al');

    // Mayor variants ("Mayor Of X", "Mayor, City of X", "X City Mayor").
    expect(resolveOffice(row('Mayor Of Carmel'), PARSE)).toBe('in-carmel-mayor');
    expect(resolveOffice(row('Mayor Of Fort Wayne'), PARSE)).toBe('in-fw-mayor');
    expect(resolveOffice(row('Mayor Of The City Of Carmel'), PARSE)).toBe('in-carmel-mayor');
    expect(resolveOffice(row('Mayor, City of Fort Wayne'), PARSE)).toBe('in-fw-mayor');
    expect(resolveOffice(row('Carmel City Mayor'), PARSE)).toBe('in-carmel-mayor');

    // City/town clerk & clerk-treasurer variants.
    expect(resolveOffice(row('City Clerk Of Fort Wayne'), PARSE)).toBe('in-fw-clerk');
    expect(resolveOffice(row('Fort Wayne City Clerk'), PARSE)).toBe('in-fw-clerk');
    expect(resolveOffice(row('Town Clerk-Treasurer Of Advance'), PARSE)).toBe(
      'in-advance-clerk-treas',
    );
    expect(resolveOffice(row('Advance Town Clerk Treasurer'), PARSE)).toBe(
      'in-advance-clerk-treas',
    );

    // City & town court judges ("X City Judge", "X Town Judge", "City Judge Of X", etc.).
    expect(resolveOffice(row('Carmel City Judge'), PARSE)).toBe('in-carmel-ct');
    expect(resolveOffice(row('City Judge Of Carmel'), PARSE)).toBe('in-carmel-ct');
    expect(resolveOffice(row('Judge Of The Carmel City Court'), PARSE)).toBe('in-carmel-ct');
    expect(resolveOffice(row('Zionsville Town Judge'), PARSE)).toBe('in-zionsville-town-court');
    expect(resolveOffice(row('Town Court Judge, Zionsville'), PARSE)).toBe(
      'in-zionsville-town-court',
    );

    // Marion County small claims judge & township assessor/constable.
    expect(resolveOffice(row('Center Township Small Claims Court Judge'), PARSE)).toBe(
      'in-marion-center-small-claims',
    );
    expect(resolveOffice(row('Judge Of The Small Claims Court, Center Township'), PARSE)).toBe(
      'in-marion-center-small-claims',
    );
    expect(resolveOffice(row('Judge Of The Marion Small Claims Court, Center Twp.'), PARSE)).toBe(
      'in-marion-center-small-claims',
    );
    expect(resolveOffice(row('Center Township Assessor'), PARSE)).toBe('in-center-assessor');
    expect(resolveOffice(row('Center Township Constable'), PARSE)).toBe('in-center-constable');
    expect(
      resolveOffice(
        row('Constable Of Small Claims Court, Center Township, Marion County', {
          jurisdiction_text: 'Marion',
        }),
        PARSE,
      ),
    ).toBe('in-center-constable');

    // County coroner variants.
    expect(resolveOffice(row('Allen County Coroner'), PARSE)).toBe('in-allen-coroner');
    expect(resolveOffice(row('Coroner Of Allen County'), PARSE)).toBe('in-allen-coroner');
    expect(resolveOffice(row('County Coroner', { jurisdiction_text: 'Allen County' }), PARSE)).toBe(
      'in-allen-coroner',
    );

    // Duplicate Indiana township names across counties always require county disambiguation.
    expect(resolveOffice(row('Allen County Jackson Township Trustee'), PARSE)).toBe(
      'in-jackson-allen-trustee',
    );
    expect(resolveOffice(row('Wayne County Jackson Township Board'), PARSE)).toBe(
      'in-jackson-wayne-board',
    );
    expect(resolveOffice(row('Jackson Township Trustee'), PARSE)).toBeNull();
  });

  it('resolves merged Carroll and Johnson county township contests (Tri-Township, Franklin Union Needham, Southern Johnson)', () => {
    const mergedParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:180015', kind: 'county', name: 'Carroll County', parentKey: null },
        { key: 'census:180081', kind: 'county', name: 'Johnson County', parentKey: null },
        {
          key: 'census:225541',
          kind: 'township',
          name: 'Tri-Township',
          parentKey: 'census:180015',
        },
        {
          key: 'census:163949',
          kind: 'township',
          name: 'Franklin Union Needham Township',
          parentKey: 'census:180081',
        },
        {
          key: 'census:163950',
          kind: 'township',
          name: 'Southern Johnson Township',
          parentKey: 'census:180081',
        },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'in-tri-township-trustee',
          title: 'Tri-Township Trustee',
          jurisdictionKey: 'census:225541',
          districtKey: 'tiger:cousub:1801517236',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-tri-township-board',
          title: 'Tri-Township Board',
          jurisdictionKey: 'census:225541',
          districtKey: 'tiger:cousub:1801517236',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-franklin-union-needham-trustee',
          title: 'Franklin Union Needham Township Trustee',
          jurisdictionKey: 'census:163949',
          districtKey: 'tiger:cousub:1808125468',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-southern-johnson-trustee',
          title: 'Southern Johnson Township Trustee',
          jurisdictionKey: 'census:163950',
          districtKey: 'tiger:cousub:1808133160',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('Tri-Township Township Trustee, Carroll County', { election_date: '2026-11-03' }),
        mergedParse,
      ),
    ).toBe('in-tri-township-trustee');
    expect(
      resolveOffice(
        row('Tri-Township Township Board Member, Carroll County', { election_date: '2026-11-03' }),
        mergedParse,
      ),
    ).toBe('in-tri-township-board');
    expect(
      resolveOffice(
        row('Franklin Union Needham Township Trustee, Johnson County', {
          election_date: '2026-11-03',
        }),
        mergedParse,
      ),
    ).toBe('in-franklin-union-needham-trustee');
    expect(
      resolveOffice(
        row('Southern Johnson Township Trustee, Johnson County', { election_date: '2026-11-03' }),
        mergedParse,
      ),
    ).toBe('in-southern-johnson-trustee');
  });

  it('matches judicial-circuit prosecuting attorneys, school boards, undivided county councils, commissioners, clerks, townships, and town councils', () => {
    const extendedParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:180003', kind: 'county', name: 'Lawrence County', parentKey: null },
        { key: 'census:180004', kind: 'county', name: 'Jackson County', parentKey: null },
        { key: 'census:180005', kind: 'county', name: 'Shelby County', parentKey: null },
        { key: 'census:180006', kind: 'county', name: 'Warren County', parentKey: null },
        { key: 'census:180007', kind: 'county', name: 'Jay County', parentKey: null },
        { key: 'census:180008', kind: 'county', name: 'Dubois County', parentKey: null },
        { key: 'census:180110', kind: 'city', name: 'Tell City city', parentKey: null },
        { key: 'census:180111', kind: 'city', name: 'Mount Vernon city', parentKey: null },
        {
          key: 'census:180210',
          kind: 'township',
          name: 'Bear Creek township',
          parentKey: 'census:180007',
        },
        {
          key: 'census:180211',
          kind: 'township',
          name: 'Harbison township',
          parentKey: 'census:180008',
        },
        {
          key: 'census:180310',
          kind: 'school_district',
          name: 'Adams Central Community Schools',
          parentKey: null,
        },
        {
          key: 'census:180311',
          kind: 'school_district',
          name: 'Paoli Community School Corporation',
          parentKey: null,
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'in-lawrence-pros',
          title: 'Lawrence County Prosecuting Attorney',
          jurisdictionKey: 'census:180003',
          districtKey: 'tiger:county:18093',
          officeTypeId: 'district-attorney',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-jackson-pros',
          title: 'Jackson County Prosecuting Attorney',
          jurisdictionKey: 'census:180004',
          districtKey: 'tiger:county:18071',
          officeTypeId: 'district-attorney',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-shelby-pros',
          title: 'Shelby County Prosecuting Attorney',
          jurisdictionKey: 'census:180005',
          districtKey: 'tiger:county:18145',
          officeTypeId: 'district-attorney',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-shelby-comm',
          title: 'Shelby County Board of Commissioners',
          jurisdictionKey: 'census:180005',
          districtKey: 'tiger:county:18145',
          officeTypeId: 'county-executive',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-warren-council',
          title: 'Warren County Council',
          jurisdictionKey: 'census:180006',
          districtKey: 'tiger:county:18171',
          officeTypeId: 'county-commission',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'in-jay-assessor',
          title: 'Jay County Assessor',
          jurisdictionKey: 'census:180007',
          districtKey: 'tiger:county:18075',
          officeTypeId: 'county-assessor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-bear-creek-board',
          title: 'Bear Creek township Board',
          jurisdictionKey: 'census:180210',
          districtKey: 'tiger:cousub:1807504000',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-harbison-trustee',
          title: 'Harbison township Trustee',
          jurisdictionKey: 'census:180211',
          districtKey: 'tiger:cousub:1803731342',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-tell-city-council',
          title: 'Tell City city Common Council',
          jurisdictionKey: 'census:180110',
          districtKey: 'tiger:place:1875266',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-mount-vernon-clerk',
          title: 'Mount Vernon city Clerk-Treasurer',
          jurisdictionKey: 'census:180111',
          districtKey: 'tiger:place:1851642',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'in-adams-central-sb',
          title: 'Adams Central Community Schools School Board',
          jurisdictionKey: 'census:180310',
          districtKey: 'tiger:unsd:1800030',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'in-paoli-sb',
          title: 'Paoli Community School Corporation School Board',
          jurisdictionKey: 'census:180311',
          districtKey: 'tiger:unsd:1808580',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    // Trailing judicial circuit / district on prosecutors + shared Dearborn/Ohio preserved.
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Lawrence County, 81st Judicial Circuit', {
          jurisdiction_text: 'Lawrence',
        }),
        extendedParse,
      ),
    ).toBe('in-lawrence-pros');
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Jackson County, 40th Judical Circuit', {
          jurisdiction_text: 'Jackson',
        }),
        extendedParse,
      ),
    ).toBe('in-jackson-pros');
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Shelby County, 16th Judicial District', {
          jurisdiction_text: 'Shelby',
        }),
        extendedParse,
      ),
    ).toBe('in-shelby-pros');
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Dearborn And Ohio Counties, 7th Judicial Circuit'),
        extendedParse,
      ),
    ).toBe('in-dearborn-ohio-pros');
    expect(
      resolveOffice(
        row('Prosecuting Attorney Of Marion County, 19th Judicial Circuit', {
          jurisdiction_text: 'Marion',
        }),
        extendedParse,
      ),
    ).toBe('in-marion-pros');

    // County council undivided fallback, commissioners with compass/typos, county clerk aliases.
    expect(
      resolveOffice(
        row('Warren County Council, District 1', { jurisdiction_text: 'Warren' }),
        extendedParse,
      ),
    ).toBe('in-warren-council');
    expect(
      resolveOffice(
        row('Shelby County Commissioner, District Center', { jurisdiction_text: 'Shelby' }),
        extendedParse,
      ),
    ).toBe('in-shelby-comm');
    expect(
      resolveOffice(
        row('Allen County Commssioner, District #2', { jurisdiction_text: 'Allen' }),
        extendedParse,
      ),
    ).toBe('in-allen-comm');
    expect(resolveOffice(row('County Clerk', { jurisdiction_text: 'Allen' }), extendedParse)).toBe(
      'in-allen-clerk',
    );

    // School boards with "Community School Board", county prefix, and subdistrict tails.
    expect(
      resolveOffice(
        row('Adams Central Community School Board, District 2', { jurisdiction_text: 'Adams' }),
        extendedParse,
      ),
    ).toBe('in-adams-central-sb');
    expect(
      resolveOffice(
        row('Orange Paoli School Board, District 1', { jurisdiction_text: 'Orange' }),
        extendedParse,
      ),
    ).toBe('in-paoli-sb');

    // Townships: space-insensitive, advisory board typo, Dubois "Town Trustee" shorthand.
    expect(
      resolveOffice(
        row('Bearcreek Township Adivosry Board, Jay County', { jurisdiction_text: 'Jay' }),
        extendedParse,
      ),
    ).toBe('in-bear-creek-board');
    expect(
      resolveOffice(row('Harbison Town Trustee', { jurisdiction_text: 'Dubois' }), extendedParse),
    ).toBe('in-harbison-trustee');

    // Municipal "... City" preservation and Mt. expansion.
    expect(resolveOffice(row('Tell City Council District 1'), extendedParse)).toBe(
      'in-tell-city-council',
    );
    expect(resolveOffice(row('Mt Vernon City Clerk - Treasurer'), extendedParse)).toBe(
      'in-mount-vernon-clerk',
    );

    // Jay County assessor person-as-title quirk returns null safely.
    expect(
      resolveOffice(
        row('Pat Holloway', { name: 'Pat Holloway', jurisdiction_text: 'Jay' }),
        extendedParse,
      ),
    ).toBeNull();
  });

  it('resolves Indiana township Advisory Board, Twp abbreviation, and bare <name> Trustee titles without matching non-township trustees', () => {
    expect(resolveOffice(row('Abington Twp Board, Wayne County'), PARSE)).toBe('in-abington-board');
    expect(resolveOffice(row('Abington Twp. Board Member, Wayne County'), PARSE)).toBe(
      'in-abington-board',
    );
    expect(resolveOffice(row('Abington Township Advisory Board, Wayne County'), PARSE)).toBe(
      'in-abington-board',
    );
    expect(resolveOffice(row('Abington Advisory Board, Wayne County'), PARSE)).toBe(
      'in-abington-board',
    );
    expect(resolveOffice(row('Township Advisory Board, Abington Twp, Wayne County'), PARSE)).toBe(
      'in-abington-board',
    );
    expect(resolveOffice(row('Jackson Twp Trustee, Allen County'), PARSE)).toBe(
      'in-jackson-allen-trustee',
    );
    expect(resolveOffice(row('Center Trustee'), PARSE)).toBe('in-center-trustee');
    expect(resolveOffice(row('Jackson Trustee, Allen County'), PARSE)).toBe(
      'in-jackson-allen-trustee',
    );
    // Bare township title without role stays null until qualified by category.
    expect(resolveOffice(row('Abington Township, Wayne County'), PARSE)).toBeNull();
    // Non-township trustees must never map to a township trustee.
    expect(resolveOffice(row('Center School Trustee'), PARSE)).toBeNull();
    expect(resolveOffice(row('Center Library Trustee'), PARSE)).toBeNull();
  });

  it('does not map Dubois County Madison, Marion, and Patoka Town Boards to cities in other counties, while keeping multi-county cities', () => {
    const countyGuardParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:180037', kind: 'county', name: 'Dubois County', parentKey: null },
        { key: 'census:180077', kind: 'county', name: 'Jefferson County', parentKey: null },
        { key: 'census:180053', kind: 'county', name: 'Grant County', parentKey: null },
        { key: 'census:180051', kind: 'county', name: 'Gibson County', parentKey: null },
        { key: 'census:180005', kind: 'county', name: 'Bartholomew County', parentKey: null },
        { key: 'census:180081', kind: 'county', name: 'Johnson County', parentKey: null },
        { key: 'census:180099', kind: 'county', name: 'Kosciusko County', parentKey: null },
        // Single-county cities in other counties sharing township names with Dubois County.
        { key: 'census:1845990', kind: 'city', name: 'Madison city', parentKey: 'census:180077' },
        { key: 'census:1846908', kind: 'city', name: 'Marion city', parentKey: 'census:180053' },
        { key: 'census:1858302', kind: 'city', name: 'Patoka town', parentKey: 'census:180051' },
        // Multi-county town spanning Bartholomew, Johnson, and Shelby counties.
        { key: 'census:1820350', kind: 'city', name: 'Edinburgh town', parentKey: 'census:180005' },
        // Dubois County townships.
        {
          key: 'census:1845991',
          kind: 'township',
          name: 'Madison township',
          parentKey: 'census:180037',
        },
        {
          key: 'census:1846909',
          kind: 'township',
          name: 'Marion township',
          parentKey: 'census:180037',
        },
        {
          key: 'census:1858303',
          kind: 'township',
          name: 'Patoka township',
          parentKey: 'census:180037',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'in-madison-city-council',
          title: 'Madison City Council',
          jurisdictionKey: 'census:1845990',
          districtKey: 'tiger:place:1845990',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-marion-city-council',
          title: 'Marion City Council',
          jurisdictionKey: 'census:1846908',
          districtKey: 'tiger:place:1846908',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-patoka-town-council',
          title: 'Patoka Town Council',
          jurisdictionKey: 'census:1858302',
          districtKey: 'tiger:place:1858302',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-edinburgh-town-council',
          title: 'Edinburgh Town Council',
          jurisdictionKey: 'census:1820350',
          districtKey: 'tiger:place:1820350',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'in-dubois-madison-twp-board',
          title: 'Madison township Board',
          jurisdictionKey: 'census:1845991',
          districtKey: 'tiger:cousub:1803745991',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-dubois-marion-twp-board',
          title: 'Marion township Board',
          jurisdictionKey: 'census:1846909',
          districtKey: 'tiger:cousub:1803746909',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'in-dubois-patoka-twp-board',
          title: 'Patoka township Board',
          jurisdictionKey: 'census:1858303',
          districtKey: 'tiger:cousub:1803758303',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
      ],
    };

    // Dubois County township boards printed as "<Name> Town Board" resolve to Dubois townships.
    expect(
      resolveOffice(
        row('Madison Town Board', { jurisdiction_text: 'Dubois County' }),
        countyGuardParse,
      ),
    ).toBe('in-dubois-madison-twp-board');
    expect(
      resolveOffice(
        row('Marion Town Board', { jurisdiction_text: 'Dubois County' }),
        countyGuardParse,
      ),
    ).toBe('in-dubois-marion-twp-board');
    expect(
      resolveOffice(
        row('Patoka Town Board', { jurisdiction_text: 'Dubois County' }),
        countyGuardParse,
      ),
    ).toBe('in-dubois-patoka-twp-board');

    // Genuine city contests in the city's own county still match the city council.
    expect(
      resolveOffice(
        row('Madison City Council', { jurisdiction_text: 'Jefferson County' }),
        countyGuardParse,
      ),
    ).toBe('in-madison-city-council');

    // A multi-county municipality still resolves from any county it spans.
    expect(
      resolveOffice(
        row('Edinburgh Town Council', { jurisdiction_text: 'Johnson County' }),
        countyGuardParse,
      ),
    ).toBe('in-edinburgh-town-council');

    // A county with neither the city nor a township of that name returns null.
    expect(
      resolveOffice(
        row('Madison Town Board', { jurisdiction_text: 'Kosciusko County' }),
        countyGuardParse,
      ),
    ).toBeNull();
  });
});
