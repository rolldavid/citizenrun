import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ga.ts';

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
    source_url: 'https://results.sos.ga.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:GA', kind: 'state', name: 'Georgia', parentKey: null },
  { key: 'census:130001', kind: 'county', name: 'Fulton County', parentKey: null },
  { key: 'census:130002', kind: 'county', name: 'DeKalb County', parentKey: null },
  { key: 'census:130100', kind: 'city', name: 'Atlanta city', parentKey: null },
  {
    key: 'census:130200',
    kind: 'school_district',
    name: 'Fulton County School District',
    parentKey: null,
  },
  {
    key: 'census:130501',
    kind: 'city',
    name: 'Augusta-Richmond County consolidated government (balance)',
    parentKey: null,
  },
  {
    key: 'census:130502',
    kind: 'city',
    name: 'Columbus city',
    parentKey: null,
  },
  {
    key: 'census:130503',
    kind: 'city',
    name: 'Athens-Clarke County unified government',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ga-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-cd-5',
    title: 'U.S. Representative, Congressional District 5',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:cd:1305',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-gov',
    title: 'Governor of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-ltgov',
    title: 'Lieutenant Governor of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-sos',
    title: 'Secretary of State of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-ag',
    title: 'Attorney General of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-agr',
    title: 'Commissioner of Agriculture of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-ins',
    title: 'Commissioner of Insurance of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'insurance-commissioner',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-lab',
    title: 'Commissioner of Labor of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'labor-commissioner',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-supt',
    title: 'State School Superintendent',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-psc-3',
    title: 'Public Service Commissioner, District 3',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-sen-36',
    title: 'State Senator, District 36',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:sldu:13036',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-house-58',
    title: 'State Representative, District 58',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:sldl:13058',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-sc',
    title: 'Justice of the Supreme Court of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'state-appellate-judge',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'ga-coa',
    title: 'Judge of the Court of Appeals of Georgia',
    jurisdictionKey: 'state:GA',
    districtKey: 'tiger:state:13',
    officeTypeId: 'state-appellate-judge',
    seats: 15,
    placeholder: false,
  },
  {
    slug: 'ga-sup-atl',
    title: 'Judge of the Superior Court, Atlanta Judicial Circuit',
    jurisdictionKey: 'state:GA',
    districtKey: 'county_union:GA:court-atlanta-circuit',
    officeTypeId: 'trial-judge',
    seats: 20,
    placeholder: false,
  },
  {
    slug: 'ga-da-atl',
    title: 'District Attorney, Atlanta Judicial Circuit',
    jurisdictionKey: 'state:GA',
    districtKey: 'county_union:GA:court-atlanta-circuit',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-state-ct',
    title: 'Judge of the State Court of Fulton County',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'trial-judge',
    seats: 10,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-probate',
    title: 'Judge of the Probate Court of Fulton County',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-mag',
    title: 'Chief Magistrate of Fulton County',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-chair',
    title: 'Fulton County Board of Commissioners, Chairman',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-comm-2',
    title: 'Fulton County Board of Commissioners, District 2',
    jurisdictionKey: 'census:130001',
    districtKey: 'parent_fallback:census:130001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-dekalb-ceo',
    title: 'DeKalb County Chief Executive Officer',
    jurisdictionKey: 'census:130002',
    districtKey: 'tiger:county:13089',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-sheriff',
    title: 'Fulton County Sheriff',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-clerk',
    title: 'Fulton County Clerk of Superior Court',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-tax',
    title: 'Fulton County Tax Commissioner',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-sol',
    title: 'Fulton County Solicitor-General',
    jurisdictionKey: 'census:130001',
    districtKey: 'tiger:county:13121',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-boe-1',
    title: 'Fulton County Board of Education Member, District 1',
    jurisdictionKey: 'census:130200',
    districtKey: 'parent_fallback:census:130200:district-1',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-atlanta-mayor',
    title: 'Atlanta city Mayor',
    jurisdictionKey: 'census:130100',
    districtKey: 'tiger:place:1304000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-atlanta-pres',
    title: 'Atlanta city City Council President',
    jurisdictionKey: 'census:130100',
    districtKey: 'tiger:place:1304000',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-atlanta-post2',
    title: 'Atlanta city City Council Member, Post 2 At Large',
    jurisdictionKey: 'census:130100',
    districtKey: 'tiger:place:1304000',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-fulton-swcd',
    title: 'Fulton County Soil and Water Conservation District Supervisor, Fulton County',
    jurisdictionKey: 'census:130300',
    districtKey: 'census:130300',
    officeTypeId: 'soil-water-conservation-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-augusta-mayor',
    title: 'Augusta Mayor',
    jurisdictionKey: 'census:130501',
    districtKey: 'tiger:place:1304204',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-augusta-comm-8',
    title: 'Augusta Commissioner, District 8',
    jurisdictionKey: 'census:130501',
    districtKey: 'parent_fallback:census:130501:district-8',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-columbus-mayor',
    title: 'Columbus city Mayor',
    jurisdictionKey: 'census:130502',
    districtKey: 'tiger:place:1319000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-columbus-council-7',
    title: 'Columbus city Councilor, District 7',
    jurisdictionKey: 'census:130502',
    districtKey: 'parent_fallback:census:130502:district-7',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-columbus-post-9',
    title: 'Columbus city Councilor, Post 9 At Large',
    jurisdictionKey: 'census:130502',
    districtKey: 'tiger:place:1319000',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-athens-mayor',
    title: 'Athens-Clarke County unified government Mayor',
    jurisdictionKey: 'census:130503',
    districtKey: 'tiger:place:1303440',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ga-athens-comm-5',
    title: 'Athens-Clarke County unified government Commissioner, District 5',
    jurisdictionKey: 'census:130503',
    districtKey: 'parent_fallback:census:130503:district-5',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'GA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('GA results contest map', () => {
  it('resolves federal, statewide executive, PSC, and legislative contests', () => {
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('ga-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative, District 5'), PARSE)).toBe('ga-cd-5');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('ga-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('ga-ltgov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('ga-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ga-ag');
    expect(resolveOffice(row('Commissioner of Agriculture'), PARSE)).toBe('ga-agr');
    expect(resolveOffice(row('Commissioner of Insurance'), PARSE)).toBe('ga-ins');
    expect(resolveOffice(row('Commissioner of Labor'), PARSE)).toBe('ga-lab');
    expect(resolveOffice(row('State School Superintendent'), PARSE)).toBe('ga-supt');
    expect(resolveOffice(row('Public Service Commissioner, District 3'), PARSE)).toBe('ga-psc-3');
    expect(resolveOffice(row('State Senator, District 36'), PARSE)).toBe('ga-sen-36');
    expect(resolveOffice(row('State Representative, District 58'), PARSE)).toBe('ga-house-58');
  });

  it('resolves appellate, superior, district attorney, and county courts', () => {
    expect(
      resolveOffice(row('Justice, Supreme Court of Georgia - To Succeed Fixture One'), PARSE),
    ).toBe('ga-sc');
    expect(resolveOffice(row('Judge, Court of Appeals of Georgia'), PARSE)).toBe('ga-coa');
    expect(resolveOffice(row('Superior Court Judge, Atlanta Judicial Circuit'), PARSE)).toBe(
      'ga-sup-atl',
    );
    expect(resolveOffice(row('District Attorney, Atlanta Judicial Circuit'), PARSE)).toBe(
      'ga-da-atl',
    );
    expect(resolveOffice(row('Judge of the State Court of Fulton County'), PARSE)).toBe(
      'ga-fulton-state-ct',
    );
    expect(resolveOffice(row('Probate Judge', { jurisdiction_text: 'Fulton County' }), PARSE)).toBe(
      'ga-fulton-probate',
    );
    expect(
      resolveOffice(row('Chief Magistrate', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-mag');
  });

  it('resolves county officers, school boards, municipal offices, and conservation districts', () => {
    expect(
      resolveOffice(
        row('Chairman of the Board of Commissioners', { jurisdiction_text: 'Fulton County' }),
        PARSE,
      ),
    ).toBe('ga-fulton-chair');
    expect(resolveOffice(row('Fulton County Board of Commissioners, District 2'), PARSE)).toBe(
      'ga-fulton-comm-2',
    );
    expect(resolveOffice(row('DeKalb County Chief Executive Officer'), PARSE)).toBe(
      'ga-dekalb-ceo',
    );
    expect(resolveOffice(row('Fulton County Sheriff'), PARSE)).toBe('ga-fulton-sheriff');
    expect(
      resolveOffice(row('Superior Court Clerk', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-clerk');
    expect(
      resolveOffice(row('Tax Commissioner', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-tax');
    expect(
      resolveOffice(row('Solicitor General', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-sol');
    expect(resolveOffice(row('Fulton County Board of Education, District 1'), PARSE)).toBe(
      'ga-fulton-boe-1',
    );
    expect(resolveOffice(row('Atlanta Mayor'), PARSE)).toBe('ga-atlanta-mayor');
    expect(resolveOffice(row('Atlanta City Council President'), PARSE)).toBe('ga-atlanta-pres');
    expect(resolveOffice(row('Atlanta City Council Member, Post 2 At-Large'), PARSE)).toBe(
      'ga-atlanta-post2',
    );
    expect(
      resolveOffice(
        row('Soil and Water Conservation District Supervisor', {
          jurisdiction_text: 'Fulton County',
        }),
        PARSE,
      ),
    ).toBe('ga-fulton-swcd');
  });

  it('resolves May 2026 ACCG and local contest title variants including BOE, Post, Solicitor-State Court, and (S)', () => {
    expect(
      resolveOffice(row('BOE District 1', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-boe-1');
    expect(
      resolveOffice(
        row('Fulton County Board of Education District 1 Post 1', {
          jurisdiction_text: 'Fulton County',
        }),
        PARSE,
      ),
    ).toBe('ga-fulton-boe-1');
    expect(
      resolveOffice(row('Commissioner 2 (S)', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-comm-2');
    expect(
      resolveOffice(
        row('County Commisioner District 2 - Rep', { jurisdiction_text: 'Fulton County' }),
        PARSE,
      ),
    ).toBe('ga-fulton-comm-2');
    expect(
      resolveOffice(
        row('Solicitor General - State Court', { jurisdiction_text: 'Fulton County' }),
        PARSE,
      ),
    ).toBe('ga-fulton-sol');
    expect(
      resolveOffice(row('Special - Chairman', { jurisdiction_text: 'Fulton County' }), PARSE),
    ).toBe('ga-fulton-chair');
  });

  it('resolves consolidated city-county mayors and commissions for Augusta, Columbus, and Athens', () => {
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Richmond County' }), PARSE)).toBe(
      'ga-augusta-mayor',
    );
    expect(
      resolveOffice(
        row('Augusta Commission - District 8', { jurisdiction_text: 'Richmond County' }),
        PARSE,
      ),
    ).toBe('ga-augusta-comm-8');
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Muscogee County' }), PARSE)).toBe(
      'ga-columbus-mayor',
    );
    expect(
      resolveOffice(row('Council - District 7', { jurisdiction_text: 'Muscogee County' }), PARSE),
    ).toBe('ga-columbus-council-7');
    expect(
      resolveOffice(
        row('Council - District 9 - At Large', { jurisdiction_text: 'Muscogee County' }),
        PARSE,
      ),
    ).toBe('ga-columbus-post-9');
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Clarke County' }), PARSE)).toBe(
      'ga-athens-mayor',
    );
    expect(
      resolveOffice(
        row('County Commission - District 5', { jurisdiction_text: 'Clarke County' }),
        PARSE,
      ),
    ).toBe('ga-athens-comm-5');
  });

  it('rejects presidential, SPLOST/amendments, and wrong state', () => {
    expect(resolveOffice(row('President of the United States'), PARSE)).toBeNull();
    expect(resolveOffice(row('Proposed Constitutional Amendment 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('County ESPLOST Referendum'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'FL' })).toBeNull();
  });
});
