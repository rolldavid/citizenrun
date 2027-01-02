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

  it('maps Georgia Superior Court variants with misspellings, aliases, Spanish tails, and seat tags cleanly', () => {
    const extraOffices: readonly ContestOffice[] = [
      ...OFFICES,
      {
        slug: 'ga-sup-alcovy',
        title: 'Judge of the Superior Court, Alcovy Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-alcovy-circuit',
        officeTypeId: 'trial-judge',
        seats: 5,
        placeholder: false,
      },
      {
        slug: 'ga-sup-chattahoochee',
        title: 'Judge of the Superior Court, Chattahoochee Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-chattahoochee-circuit',
        officeTypeId: 'trial-judge',
        seats: 7,
        placeholder: false,
      },
      {
        slug: 'ga-sup-ogeechee',
        title: 'Judge of the Superior Court, Ogeechee Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-ogeechee-circuit',
        officeTypeId: 'trial-judge',
        seats: 4,
        placeholder: false,
      },
      {
        slug: 'ga-sup-dekalb',
        title: 'Judge of the Superior Court, DeKalb Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-dekalb-circuit',
        officeTypeId: 'trial-judge',
        seats: 10,
        placeholder: false,
      },
      {
        slug: 'ga-sup-mountain',
        title: 'Judge of the Superior Court, Mountain Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-mountain-circuit',
        officeTypeId: 'trial-judge',
        seats: 2,
        placeholder: false,
      },
      {
        slug: 'ga-sup-lookout-mountain',
        title: 'Judge of the Superior Court, Lookout Mountain Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-lookout-mountain-circuit',
        officeTypeId: 'trial-judge',
        seats: 4,
        placeholder: false,
      },
      {
        slug: 'ga-sup-eastern',
        title: 'Judge of the Superior Court, Eastern Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-eastern-circuit',
        officeTypeId: 'trial-judge',
        seats: 6,
        placeholder: false,
      },
      {
        slug: 'ga-sup-northeastern',
        title: 'Judge of the Superior Court, Northeastern Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-northeastern-circuit',
        officeTypeId: 'trial-judge',
        seats: 5,
        placeholder: false,
      },
      {
        slug: 'ga-sup-gwinnett',
        title: 'Judge of the Superior Court, Gwinnett Judicial Circuit',
        jurisdictionKey: 'state:GA',
        districtKey: 'county_union:GA:court-gwinnett-circuit',
        officeTypeId: 'trial-judge',
        seats: 11,
        placeholder: false,
      },
    ];
    const courtParse: ParseContext = { ...PARSE, offices: extraOffices };

    expect(
      resolveOffice(row('Judge - Superior Court - Alcovy Judicial Circut (Foster)'), courtParse),
    ).toBe('ga-sup-alcovy');
    expect(
      resolveOffice(row('Judge - Superior Court - Chattachoochee (Martin, Sr.)'), courtParse),
    ).toBe('ga-sup-chattahoochee');
    expect(
      resolveOffice(row('Judge - Superior Court - Ogechee Judicial Circuit (Peed)'), courtParse),
    ).toBe('ga-sup-ogeechee');
    expect(
      resolveOffice(
        row('Judge - Superior Court - Stone Mountain Judicial Circuit (Tang)'),
        courtParse,
      ),
    ).toBe('ga-sup-dekalb');
    expect(
      resolveOffice(row('Judge - Superior Court - Mountain Judicial Circuit (Jones)'), courtParse),
    ).toBe('ga-sup-mountain');
    expect(resolveOffice(row('Judge - Superior Court - Lookout Mountain (Arnt)'), courtParse)).toBe(
      'ga-sup-lookout-mountain',
    );
    expect(
      resolveOffice(row('Judge - Superior Court - Eastern Judicial Circuit (Bass)'), courtParse),
    ).toBe('ga-sup-eastern');
    expect(
      resolveOffice(
        row('Judge - Superior Court - Northeastern Judicial Circuit (Fuller)'),
        courtParse,
      ),
    ).toBe('ga-sup-northeastern');
    expect(
      resolveOffice(
        row(
          'Judge - Superior Court - Gwinnett Judicial Circuit (Beyers)/ Para Juez, Tribunal Superior del Circuito Judicial de Gwinnett',
        ),
        courtParse,
      ),
    ).toBe('ga-sup-gwinnett');
    expect(
      resolveOffice(
        row('Special Election - Clerk of Superior Court', { jurisdiction_text: 'Fulton County' }),
        courtParse,
      ),
    ).toBe('ga-fulton-clerk');
  });

  it('resolves GA Nov 2025 municipal Ward, Seat, Post, District, City of X, and stand-in city contests', () => {
    const muniJurisdictions: readonly ContestJurisdiction[] = [
      ...JURISDICTIONS,
      { key: 'census:130601', kind: 'city', name: 'Alpharetta city', parentKey: null },
      { key: 'census:130602', kind: 'city', name: 'Marietta city', parentKey: null },
      { key: 'census:130603', kind: 'city', name: 'Roswell city', parentKey: null },
      { key: 'census:130604', kind: 'city', name: 'College Park city', parentKey: null },
    ];
    const muniOffices: readonly ContestOffice[] = [
      ...OFFICES,
      {
        slug: 'ga-atlanta-post1',
        title: 'Atlanta city City Council Member, Post 1 At Large',
        jurisdictionKey: 'census:130100',
        districtKey: 'tiger:place:1304000',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-atlanta-post3',
        title: 'Atlanta city City Council Member, Post 3 At Large',
        jurisdictionKey: 'census:130100',
        districtKey: 'tiger:place:1304000',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-atlanta-dist3',
        title: 'Atlanta city City Council Member, District 3',
        jurisdictionKey: 'census:130100',
        districtKey: 'parent_fallback:census:130100:district-3',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-atlanta-dist12',
        title: 'Atlanta city City Council Member, District 12',
        jurisdictionKey: 'census:130100',
        districtKey: 'parent_fallback:census:130100:district-12',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-alpharetta-mayor',
        title: 'Alpharetta city Mayor',
        jurisdictionKey: 'census:130601',
        districtKey: 'tiger:place:1301696',
        officeTypeId: 'mayor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-alpharetta-council',
        title: 'Alpharetta city City Council',
        jurisdictionKey: 'census:130601',
        districtKey: 'tiger:place:1301696',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-marietta-council',
        title: 'Marietta city City Council',
        jurisdictionKey: 'census:130602',
        districtKey: 'tiger:place:1349756',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-roswell-mayor',
        title: 'Roswell city Mayor',
        jurisdictionKey: 'census:130603',
        districtKey: 'tiger:place:1367284',
        officeTypeId: 'mayor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-roswell-council',
        title: 'Roswell city City Council',
        jurisdictionKey: 'census:130603',
        districtKey: 'tiger:place:1367284',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-collegepark-council',
        title: 'College Park city City Council',
        jurisdictionKey: 'census:130604',
        districtKey: 'tiger:place:1317776',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
    ];
    const muniParse: ParseContext = {
      ...PARSE,
      jurisdictions: muniJurisdictions,
      offices: muniOffices,
    };

    // Leading and trailing City of <X> for Mayor and Atlanta's 17-seat charter model.
    expect(resolveOffice(row('City of Atlanta - Mayor'), muniParse)).toBe('ga-atlanta-mayor');
    expect(resolveOffice(row('Mayor - City of Alpharetta'), muniParse)).toBe('ga-alpharetta-mayor');
    expect(resolveOffice(row('Mayor (City of Roswell)'), muniParse)).toBe('ga-roswell-mayor');
    expect(resolveOffice(row('City of Atlanta-Council President'), muniParse)).toBe(
      'ga-atlanta-pres',
    );
    expect(resolveOffice(row('City of Atlanta - Council Post 1 At Large'), muniParse)).toBe(
      'ga-atlanta-post1',
    );
    expect(resolveOffice(row('City of Atlanta - Council Post 3'), muniParse)).toBe(
      'ga-atlanta-post3',
    );
    expect(resolveOffice(row('City of Atlanta - Council District 3'), muniParse)).toBe(
      'ga-atlanta-dist3',
    );
    expect(resolveOffice(row('City Council Member District 12 - City of Atlanta'), muniParse)).toBe(
      'ga-atlanta-dist12',
    );
    // Unmatched district on a multi-seat chartered city must NOT land on another seat.
    expect(resolveOffice(row('City of Atlanta - Council District 9'), muniParse)).toBeNull();

    // Generic stand-in city councils accept Ward <n>, Seat <n>, Post <n>, District <n>, and multi-seat at-large.
    expect(resolveOffice(row('City of Marietta - City Council Ward 2'), muniParse)).toBe(
      'ga-marietta-council',
    );
    expect(
      resolveOffice(row('City Council Member, Ward 1 - City of College Park'), muniParse),
    ).toBe('ga-collegepark-council');
    expect(resolveOffice(row('City of Alpharetta City Council Post 3'), muniParse)).toBe(
      'ga-alpharetta-council',
    );
    expect(resolveOffice(row('City Council Seat 2 (City of Roswell)'), muniParse)).toBe(
      'ga-roswell-council',
    );
    expect(resolveOffice(row('City of Roswell - Council At Large (Vote for 2)'), muniParse)).toBe(
      'ga-roswell-council',
    );
    expect(resolveOffice(row('City of Marietta - Council Ward B'), muniParse)).toBe(
      'ga-marietta-council',
    );
    expect(resolveOffice(row('City of Roswell - Board of Aldermen Ward 2'), muniParse)).toBe(
      'ga-roswell-council',
    );
  });

  it('resolves Jackson County elected fire advisory board posts and refuses non-Jackson advisory boards', () => {
    const fireCtx: ParseContext = {
      ...PARSE,
      offices: [
        ...PARSE.offices,
        {
          slug: 'ga-jackson-arcade-fire',
          title: 'Arcade Fire Advisory Board',
          jurisdictionKey: 'ga_jackson:arcade-fire',
          districtKey: 'county_approx:ga_jackson:arcade-fire',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('Arcade Fire Advisory Board Post 2'), fireCtx)).toBe(
      'ga-jackson-arcade-fire',
    );
    expect(resolveOffice(row('Fulton Fire Advisory Board Post 1'), fireCtx)).toBeNull();
  });
});
