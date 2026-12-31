import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { IA_RESULTS_CONTEST_RULES, iaResultsRuleOf, resolveOffice } from './ia.ts';

function office(
  slug: string,
  officeTypeId: string,
  title: string,
  districtKey: string,
  jurisdictionKey = 'state:IA',
  placeholder = false,
): ContestOffice {
  return {
    slug,
    title,
    officeTypeId,
    districtKey,
    jurisdictionKey,
    seats: 1,
    placeholder,
  };
}

const POLK = 'census:190153';
const LINN = 'census:190113';
const DUBUQUE = 'census:190061';
const ADAIR = 'census:190001';
const GREENE = 'census:190073';
const HENRY = 'census:190087';
const KOSSUTH = 'census:190109';
const DES_MOINES = 'census:190201';
const DM_SCHOOL = 'census:190301';
const DMACC = 'census:190401';
const POLK_SWCD = 'census:190501';
const CUMMING_SANITARY = 'census:190502';
const SPRING_HILL_LIGHT = 'census:190503';
const LAKE_PONDEROSA = 'census:190504';
const CLEAR_LAKE_SANITARY_PLACEHOLDER = 'census:190505';
const POLK_WASHINGTON_TWP = 'tiger:cousub:1915394595';
const LINN_WASHINGTON_TWP = 'tiger:cousub:1911394592';
const OSCEOLA = 'census:190143';
const OSCEOLA_BAKER_TWP = 'tiger:cousub:1914390150';

const PARSE: ParseContext = {
  state: 'IA',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:IA', name: 'Iowa', kind: 'state', parentKey: null },
    { key: POLK, name: 'Polk County', kind: 'county', parentKey: 'state:IA' },
    { key: LINN, name: 'Linn County', kind: 'county', parentKey: 'state:IA' },
    { key: DUBUQUE, name: 'Dubuque County', kind: 'county', parentKey: 'state:IA' },
    { key: ADAIR, name: 'Adair County', kind: 'county', parentKey: 'state:IA' },
    { key: GREENE, name: 'Greene County', kind: 'county', parentKey: 'state:IA' },
    { key: HENRY, name: 'Henry County', kind: 'county', parentKey: 'state:IA' },
    { key: KOSSUTH, name: 'Kossuth County', kind: 'county', parentKey: 'state:IA' },
    { key: DES_MOINES, name: 'Des Moines city', kind: 'city', parentKey: POLK },
    {
      key: DM_SCHOOL,
      name: 'Des Moines Independent School District',
      kind: 'school_district',
      parentKey: POLK,
    },
    {
      key: DMACC,
      name: 'Des Moines Area Community College',
      kind: 'school_district',
      parentKey: 'state:IA',
    },
    {
      key: POLK_SWCD,
      name: 'Polk County Soil and Water Conservation District',
      kind: 'special_district',
      parentKey: POLK,
    },
    { key: OSCEOLA, name: 'Osceola County', kind: 'county', parentKey: 'state:IA' },
    {
      key: CUMMING_SANITARY,
      name: 'Cumming Sanitary District',
      kind: 'special_district',
      parentKey: POLK,
    },
    {
      key: SPRING_HILL_LIGHT,
      name: 'Spring Hill Benefited Street Lighting District',
      kind: 'special_district',
      parentKey: POLK,
    },
    {
      key: LAKE_PONDEROSA,
      name: 'Lake Ponderosa Recreational Lake District',
      kind: 'special_district',
      parentKey: POLK,
    },
    {
      key: CLEAR_LAKE_SANITARY_PLACEHOLDER,
      name: 'Clear Lake Sanitary District',
      kind: 'special_district',
      parentKey: POLK,
    },
    {
      key: POLK_WASHINGTON_TWP,
      name: 'Washington township',
      kind: 'township',
      parentKey: POLK,
    },
    {
      key: LINN_WASHINGTON_TWP,
      name: 'Washington township',
      kind: 'township',
      parentKey: null,
    },
    {
      key: OSCEOLA_BAKER_TWP,
      name: 'Baker township',
      kind: 'township',
      parentKey: OSCEOLA,
    },
  ],
  districts: [
    { key: 'tiger:state:19', jurisdictionKey: 'state:IA', name: 'Iowa' },
    { key: 'tiger:cd:1903', jurisdictionKey: 'state:IA', name: 'Congressional District 3' },
    { key: 'tiger:sldu:19017', jurisdictionKey: 'state:IA', name: 'State Senate District 17' },
    { key: 'tiger:sldl:19034', jurisdictionKey: 'state:IA', name: 'State House District 34' },
    { key: 'tiger:county:19153', jurisdictionKey: POLK, name: 'Polk County' },
    { key: 'tiger:county:19113', jurisdictionKey: LINN, name: 'Linn County' },
    { key: 'tiger:place:1921000', jurisdictionKey: DES_MOINES, name: 'Des Moines city' },
  ],
  offices: [
    office('ia-us-senator-class-2', 'us-senate', 'U.S. Senator, Class 2', 'tiger:state:19'),
    office('ia-us-senator-class-3', 'us-senate', 'U.S. Senator, Class 3', 'tiger:state:19'),
    office(
      'ia-us-house-3',
      'us-house',
      'U.S. Representative, Congressional District 3',
      'tiger:cd:1903',
    ),
    office('ia-governor', 'governor', 'Governor of Iowa', 'tiger:state:19'),
    office(
      'ia-lieutenant-governor',
      'statewide-executive-other',
      'Lieutenant Governor of Iowa',
      'tiger:state:19',
    ),
    office(
      'ia-secretary-of-state',
      'secretary-of-state',
      'Iowa Secretary of State',
      'tiger:state:19',
    ),
    office(
      'ia-auditor-of-state',
      'statewide-executive-other',
      'Iowa Auditor of State',
      'tiger:state:19',
    ),
    office('ia-treasurer-of-state', 'state-treasurer', 'Iowa Treasurer of State', 'tiger:state:19'),
    office(
      'ia-secretary-of-agriculture',
      'statewide-executive-other',
      'Iowa Secretary of Agriculture',
      'tiger:state:19',
    ),
    office('ia-attorney-general', 'attorney-general', 'Iowa Attorney General', 'tiger:state:19'),
    office(
      'ia-state-senate-17',
      'state-senate',
      'Iowa State Senator, District 17',
      'tiger:sldu:19017',
    ),
    office(
      'ia-state-house-34',
      'state-house',
      'Iowa State Representative, District 34',
      'tiger:sldl:19034',
    ),
    office(
      'ia-polk-supervisor-d2',
      'county-commission',
      'Polk County Board of Supervisors, District 2',
      `parent_fallback:${POLK}:district-2`,
      POLK,
    ),
    office(
      'ia-linn-supervisor-placeholder',
      'county-commission',
      'Linn County Board of Supervisors',
      'tiger:county:19113',
      LINN,
      true,
    ),
    office('ia-polk-auditor', 'county-clerk', 'Polk County Auditor', 'tiger:county:19153', POLK),
    office('ia-polk-sheriff', 'sheriff', 'Polk County Sheriff', 'tiger:county:19153', POLK),
    office(
      'ia-polk-treasurer',
      'county-treasurer',
      'Polk County Treasurer',
      'tiger:county:19153',
      POLK,
    ),
    office(
      'ia-polk-recorder',
      'county-row-other',
      'Polk County Recorder',
      'tiger:county:19153',
      POLK,
    ),
    office(
      'ia-polk-attorney',
      'district-attorney',
      'Polk County Attorney',
      'tiger:county:19153',
      POLK,
    ),
    office(
      'ia-polk-ag-extension',
      'special-district-other',
      'Polk County Agricultural Extension Council',
      'tiger:county:19153',
      POLK,
    ),
    office(
      'ia-polk-hospital',
      'hospital-district-board',
      'Polk County Hospital Trustees',
      'tiger:county:19153',
      POLK,
    ),
    office(
      'ia-dubuque-hospital',
      'hospital-district-board',
      'Dubuque County Hospital Trustees',
      'tiger:county:19061',
      DUBUQUE,
    ),
    office(
      'ia-adair-hospital',
      'hospital-district-board',
      'Adair County Hospital Trustees',
      'tiger:county:19001',
      ADAIR,
    ),
    office(
      'ia-greene-hospital',
      'hospital-district-board',
      'Greene County Hospital Trustees',
      'tiger:county:19073',
      GREENE,
    ),
    office(
      'ia-henry-hospital',
      'hospital-district-board',
      'Henry County Hospital Trustees',
      'tiger:county:19087',
      HENRY,
    ),
    office(
      'ia-kossuth-hospital',
      'hospital-district-board',
      'Kossuth County Hospital Trustees',
      'tiger:county:19109',
      KOSSUTH,
    ),
    office(
      'ia-dmacc-d4',
      'community-college-board',
      'Des Moines Area Community College Board of Directors, District 4',
      `parent_fallback:${DMACC}:district-4`,
      DMACC,
    ),
    office(
      'ia-dm-school-board',
      'school-board',
      'Des Moines Independent School District Board of Directors',
      'tiger:unsd:1908970',
      DM_SCHOOL,
    ),
    office(
      'ia-polk-swcd',
      'soil-water-conservation-board',
      'Polk County Soil and Water Conservation District Commissioners',
      'tiger:county:19153',
      POLK_SWCD,
    ),
    office(
      'ia-cumming-sanitary-board',
      'water-district-board',
      'Cumming Sanitary District Board',
      `parent_fallback:${CUMMING_SANITARY}`,
      CUMMING_SANITARY,
    ),
    office(
      'ia-spring-hill-light-board',
      'special-district-other',
      'Spring Hill Benefited Street Lighting District Board',
      `parent_fallback:${SPRING_HILL_LIGHT}`,
      SPRING_HILL_LIGHT,
    ),
    office(
      'ia-lake-ponderosa-board',
      'special-district-other',
      'Lake Ponderosa Recreational Lake District Board',
      `parent_fallback:${LAKE_PONDEROSA}`,
      LAKE_PONDEROSA,
    ),
    office(
      'ia-clear-lake-sanitary-placeholder',
      'water-district-board',
      'Clear Lake Sanitary District Board',
      `parent_fallback:${CLEAR_LAKE_SANITARY_PLACEHOLDER}`,
      CLEAR_LAKE_SANITARY_PLACEHOLDER,
      true,
    ),
    office(
      'ia-des-moines-mayor',
      'mayor',
      'Des Moines city Mayor',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-des-moines-council-ward-3',
      'city-council',
      'Des Moines city Council, Ward 3',
      `parent_fallback:${DES_MOINES}:ward-3`,
      DES_MOINES,
    ),
    office(
      'ia-des-moines-council-at-large',
      'city-council',
      'Des Moines city Council, At Large',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-des-moines-hospital',
      'city-officer',
      'Des Moines city Hospital Board of Trustees',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-des-moines-park',
      'city-officer',
      'Des Moines city Park Board',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-des-moines-treasurer',
      'city-officer',
      'Des Moines city Treasurer',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-des-moines-library',
      'city-officer',
      'Des Moines city Library Board of Trustees',
      'tiger:place:1921000',
      DES_MOINES,
    ),
    office(
      'ia-polk-washington-twp-trustees',
      'township-board',
      'Washington township Board of Trustees',
      POLK_WASHINGTON_TWP,
      POLK_WASHINGTON_TWP,
    ),
    office(
      'ia-polk-washington-twp-clerk',
      'township-officer',
      'Washington township Clerk',
      POLK_WASHINGTON_TWP,
      POLK_WASHINGTON_TWP,
    ),
    office(
      'ia-linn-washington-twp-trustees',
      'township-board',
      'Washington township Board of Trustees',
      LINN_WASHINGTON_TWP,
      LINN_WASHINGTON_TWP,
    ),
    office(
      'ia-linn-washington-twp-clerk',
      'township-officer',
      'Washington township Clerk',
      LINN_WASHINGTON_TWP,
      LINN_WASHINGTON_TWP,
    ),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

function row(
  officeText: string,
  options: { district?: string | null; jurisdiction?: string | null; date?: string } = {},
): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: options.district ?? null,
    jurisdiction_text: options.jurisdiction ?? null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: options.date ?? '2024-11-05',
    source_url: 'https://electionresults.iowa.gov/IA/122248/',
  };
}

const CASES: readonly {
  rule: string;
  office: string;
  jurisdiction?: string | null;
  date?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'United States Senator',
    date: '2022-11-08',
    slug: 'ia-us-senator-class-3',
  },
  { rule: 'us-house', office: 'United States Representative District 3', slug: 'ia-us-house-3' },
  { rule: 'governor', office: 'Governor and Lieutenant Governor', slug: 'ia-governor' },
  { rule: 'lieutenant-governor', office: 'Lieutenant Governor', slug: 'ia-lieutenant-governor' },
  { rule: 'secretary-of-state', office: 'Secretary of State', slug: 'ia-secretary-of-state' },
  { rule: 'auditor-of-state', office: 'Auditor of State', slug: 'ia-auditor-of-state' },
  { rule: 'treasurer-of-state', office: 'Treasurer of State', slug: 'ia-treasurer-of-state' },
  {
    rule: 'secretary-of-agriculture',
    office: 'Secretary of Agriculture',
    slug: 'ia-secretary-of-agriculture',
  },
  { rule: 'attorney-general', office: 'Attorney General', slug: 'ia-attorney-general' },
  { rule: 'state-senate', office: 'State Senator District 17', slug: 'ia-state-senate-17' },
  { rule: 'state-house', office: 'State Representative District 34', slug: 'ia-state-house-34' },
  {
    rule: 'county-supervisor',
    office: 'County Board of Supervisors District 2',
    jurisdiction: 'Polk County',
    slug: 'ia-polk-supervisor-d2',
  },
  {
    rule: 'county-row-office',
    office: 'County Auditor',
    jurisdiction: 'Polk County',
    slug: 'ia-polk-auditor',
  },
  {
    rule: 'county-hospital-trustees',
    office: 'Polk County Public Hospital Trustees',
    slug: 'ia-polk-hospital',
  },
  {
    rule: 'community-college-board',
    office: 'Des Moines Area Community College Board of Directors - District 4',
    slug: 'ia-dmacc-d4',
  },
  {
    rule: 'school-board',
    office: 'Des Moines Independent School District Board of Directors',
    slug: 'ia-dm-school-board',
  },
  {
    rule: 'school-director',
    office: 'Des Moines School Director At-Large',
    slug: 'ia-dm-school-board',
  },
  {
    rule: 'soil-water',
    office: 'Soil and Water Conservation District Commissioner',
    jurisdiction: 'Polk County',
    slug: 'ia-polk-swcd',
  },
  {
    rule: 'sanitary-light-lake-district',
    office: 'Cumming Sanitary District Trustee - 6 Year Term',
    slug: 'ia-cumming-sanitary-board',
  },
  { rule: 'municipal-mayor', office: 'Des Moines Mayor', slug: 'ia-des-moines-mayor' },
  {
    rule: 'municipal-council',
    office: 'Des Moines City Council Ward 3',
    slug: 'ia-des-moines-council-ward-3',
  },
  {
    rule: 'municipal-hospital-trustees',
    office: 'Des Moines - Hospital Trustees',
    slug: 'ia-des-moines-hospital',
  },
  {
    rule: 'municipal-park-board',
    office: 'Des Moines - Park Board Member',
    slug: 'ia-des-moines-park',
  },
  {
    rule: 'municipal-treasurer',
    office: 'Des Moines - City Treasurer',
    slug: 'ia-des-moines-treasurer',
  },
  {
    rule: 'municipal-library-trustees',
    office: 'Des Moines - Library Trustees',
    slug: 'ia-des-moines-library',
  },
  {
    rule: 'township-trustee',
    office: 'Washington Township Trustee',
    jurisdiction: 'Polk County',
    date: '2022-11-08',
    slug: 'ia-polk-washington-twp-trustees',
  },
  {
    rule: 'township-clerk',
    office: 'Washington Township Clerk',
    jurisdiction: 'Polk County',
    date: '2022-11-08',
    slug: 'ia-polk-washington-twp-clerk',
  },
];

describe('ia results contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(IA_RESULTS_CONTEST_RULES.map((r) => r.id));
  });

  it('places every Iowa Clarity ENR and canvass contest family', () => {
    for (const c of CASES) {
      expect(iaResultsRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(
        resolveOffice(
          row(c.office, { jurisdiction: c.jurisdiction ?? null, date: c.date ?? '2024-11-05' }),
          PARSE,
        ),
        c.office,
      ).toBe(c.slug);
    }
  });

  it('handles archived Senate classes, primary party tails, vacancies, and prefixed county names', () => {
    expect(resolveOffice(row('U.S. Senator', { date: '2020-11-03' }), PARSE)).toBe(
      'ia-us-senator-class-2',
    );
    expect(resolveOffice(row('United States Senator', { date: '2024-11-05' }), PARSE)).toBeNull();
    expect(resolveOffice(row('United States Representative District 3 - Republican'), PARSE)).toBe(
      'ia-us-house-3',
    );
    expect(resolveOffice(row('State Representative District 34 (DEM)'), PARSE)).toBe(
      'ia-state-house-34',
    );
    expect(resolveOffice(row('Polk County Sheriff'), PARSE)).toBe('ia-polk-sheriff');
    expect(
      resolveOffice(row('County Treasurer To Fill a Vacancy', { jurisdiction: 'Polk' }), PARSE),
    ).toBe('ia-polk-treasurer');
    expect(resolveOffice(row('County Recorder', { jurisdiction: 'Polk County' }), PARSE)).toBe(
      'ia-polk-recorder',
    );
    expect(resolveOffice(row('County Attorney', { jurisdiction: 'Polk County' }), PARSE)).toBe(
      'ia-polk-attorney',
    );
    expect(
      resolveOffice(
        row('County Agricultural Extension Council', { jurisdiction: 'Polk County' }),
        PARSE,
      ),
    ).toBe('ia-polk-ag-extension');
    expect(
      resolveOffice(
        row('County Agricultural Extension Council To Fill a Vacancy', {
          jurisdiction: 'Polk County',
        }),
        PARSE,
      ),
    ).toBe('ia-polk-ag-extension');
    expect(resolveOffice(row('Adair County Hospital Trustee'), PARSE)).toBe('ia-adair-hospital');
    expect(resolveOffice(row('County Hospital Trustee', { jurisdiction: 'Greene' }), PARSE)).toBe(
      'ia-greene-hospital',
    );
    expect(
      resolveOffice(
        row('County Hospital Trustee To Fill a Vacancy', { jurisdiction: 'Adair' }),
        PARSE,
      ),
    ).toBe('ia-adair-hospital');
    expect(
      resolveOffice(row('County Hospital Board of Truestees', { jurisdiction: 'Kossuth' }), PARSE),
    ).toBe('ia-kossuth-hospital');
    expect(resolveOffice(row('Broadlawns Trustee', { jurisdiction: 'Polk' }), PARSE)).toBe(
      'ia-polk-hospital',
    );
    expect(resolveOffice(row('Broadlawns Trustee', { jurisdiction: 'Dubuque' }), PARSE)).toBeNull();
    expect(
      resolveOffice(row('Sunnycrest Manor Hospital Trustee', { jurisdiction: 'Dubuque' }), PARSE),
    ).toBe('ia-dubuque-hospital');
    expect(
      resolveOffice(row('Sunnycrest Manor Hospital Trustee', { jurisdiction: 'Polk' }), PARSE),
    ).toBeNull();
    expect(resolveOffice(row('Henry County Health Center Trustee'), PARSE)).toBe(
      'ia-henry-hospital',
    );
    expect(resolveOffice(row('Des Moines City Council At-Large'), PARSE)).toBe(
      'ia-des-moines-council-at-large',
    );
    expect(
      resolveOffice(row('United States Representative - District 3 - Democratic Party'), PARSE),
    ).toBe('ia-us-house-3');
    expect(resolveOffice(row('State Senator - District 17 - Republican Party'), PARSE)).toBe(
      'ia-state-senate-17',
    );
    expect(
      resolveOffice(
        row('County Auditor & Commissioner of Elections - Democratic Party', {
          jurisdiction: 'Polk County',
        }),
        PARSE,
      ),
    ).toBe('ia-polk-auditor');
    expect(resolveOffice(row('DMACC Director District 4'), PARSE)).toBe('ia-dmacc-d4');
    expect(resolveOffice(row('Des Moines CSD School Board'), PARSE)).toBe('ia-dm-school-board');
    expect(resolveOffice(row('Des Moines School Director At-Large'), PARSE)).toBe(
      'ia-dm-school-board',
    );
    expect(
      resolveOffice(row('Des Moines School Director District 2 To Fill a Vacancy'), PARSE),
    ).toBe('ia-dm-school-board');
    expect(resolveOffice(row('Mayor - Des Moines'), PARSE)).toBe('ia-des-moines-mayor');
    expect(resolveOffice(row('Des Moines City Council - Ward 3'), PARSE)).toBe(
      'ia-des-moines-council-ward-3',
    );
    expect(
      resolveOffice(row('Polk County Soil and Water Conservation District Commissioners'), PARSE),
    ).toBe('ia-polk-swcd');
    // Iowa township contests of 2022/2024/2026 resolve strictly within their county (via parentKey
    // or COUSUB county FIPS), handle vacancy/Twp./typo forms, and refuse missing county or appointed counties.
    expect(
      resolveOffice(
        row('Washington Twp. Trustee', { jurisdiction: 'Linn County', date: '2022-11-08' }),
        PARSE,
      ),
    ).toBe('ia-linn-washington-twp-trustees');
    expect(
      resolveOffice(
        row('Washington Township Clerk', { jurisdiction: 'Linn', date: '2026-11-03' }),
        PARSE,
      ),
    ).toBe('ia-linn-washington-twp-clerk');
    expect(
      resolveOffice(
        row('Washington Township Trustee To Fill a Vacancy', {
          jurisdiction: 'Polk County',
          date: '2024-11-05',
        }),
        PARSE,
      ),
    ).toBe('ia-polk-washington-twp-trustees');
    expect(
      resolveOffice(
        row('Washington Township Trustee', { jurisdiction: null, date: '2022-11-08' }),
        PARSE,
      ),
    ).toBeNull();
    // Appointed Osceola County township has no elected office and returns null.
    expect(
      resolveOffice(
        row('Baker Township Trustee', { jurisdiction: 'Osceola County', date: '2022-11-08' }),
        PARSE,
      ),
    ).toBeNull();
  });

  it('keeps Iowa sanitary, light, and lake district contests with printed term years and vacancy markers', () => {
    expect(resolveOffice(row('Cumming Sanitary District Trustee 6 Year Term'), PARSE)).toBe(
      'ia-cumming-sanitary-board',
    );
    expect(
      resolveOffice(
        row('Cumming Sanitary District Trustees - 2 Year Term To Fill a Vacancy'),
        PARSE,
      ),
    ).toBe('ia-cumming-sanitary-board');
    expect(
      resolveOffice(row('Cumming Sanitary Sewer District Board of Trustees (4-Yr Term)'), PARSE),
    ).toBe('ia-cumming-sanitary-board');
    expect(resolveOffice(row('Spring Hill Light District Trustee - 3 Year Term'), PARSE)).toBe(
      'ia-spring-hill-light-board',
    );
    expect(resolveOffice(row('Spring Hill Street Lighting District Trustees 2 Yr'), PARSE)).toBe(
      'ia-spring-hill-light-board',
    );
    expect(
      resolveOffice(row('Lake Ponderosa Recreational Lake District Trustee - 3 Year Term'), PARSE),
    ).toBe('ia-lake-ponderosa-board');
    expect(
      resolveOffice(row('Lake Ponderosa Lake District Trustee Unexpired 2 Year Term'), PARSE),
    ).toBe('ia-lake-ponderosa-board');
    // Placeholder and unknown districts stay null.
    expect(
      resolveOffice(row('Clear Lake Sanitary District Trustee - 6 Year Term'), PARSE),
    ).toBeNull();
    expect(
      resolveOffice(row('Unknown Creek Sanitary District Trustee - 6 Year Term'), PARSE),
    ).toBeNull();
  });

  it('rejects presidential, judicial retention, public measures, placeholders, and out-of-range seats', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Supreme Court Justice - David May'), PARSE)).toBeNull();
    expect(
      resolveOffice(row('Court of Appeals Judge - Mary Elizabeth Chicchelly'), PARSE),
    ).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment 1'), PARSE)).toBeNull();
    // Placeholder supervisor office must never be placed.
    expect(
      resolveOffice(row('County Board of Supervisors', { jurisdiction: 'Linn County' }), PARSE),
    ).toBeNull();
    // Out-of-range districts.
    expect(resolveOffice(row('United States Representative District 5'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Senator District 51'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Representative District 101'), PARSE)).toBeNull();
    // School ballot measures must never resolve to a school board office.
    expect(resolveOffice(row('Des Moines School Director Public Measure FC'), PARSE)).toBeNull();
    expect(resolveOffice(row('Ar-We-Va School Director Public Measure FI'), PARSE)).toBeNull();
    // Wrong state.
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'TX' })).toBeNull();
  });

  it('places City of X - Mayor, City Council At-Large, vacancy variants, and guards ward cities', () => {
    const ST_ANSGAR = 'census:193318';
    const ACKLEY = 'census:190010';
    const WARD_ONLY = 'census:199999';
    const extended: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: ST_ANSGAR, name: 'St. Ansgar city', kind: 'city', parentKey: 'state:IA' },
        { key: ACKLEY, name: 'Ackley city', kind: 'city', parentKey: 'state:IA' },
        { key: WARD_ONLY, name: 'Wardville city', kind: 'city', parentKey: 'state:IA' },
      ],
      offices: [
        ...PARSE.offices,
        office(
          'ia-st-ansgar-mayor',
          'mayor',
          'St. Ansgar city Mayor',
          'tiger:place:1969735',
          ST_ANSGAR,
        ),
        office('ia-ackley-mayor', 'mayor', 'Ackley city Mayor', 'tiger:place:1900190', ACKLEY),
        office(
          'ia-ackley-council',
          'city-council',
          'Ackley city Council',
          'tiger:place:1900190',
          ACKLEY,
        ),
        office(
          'ia-wardville-ward-1',
          'city-council',
          'Wardville city Council, Ward 1',
          `parent_fallback:${WARD_ONLY}:ward-1`,
          WARD_ONLY,
        ),
      ],
    };

    expect(resolveOffice(row('City of St. Ansgar - Mayor', { date: '2021-11-02' }), extended)).toBe(
      'ia-st-ansgar-mayor',
    );
    expect(resolveOffice(row('City of St Ansgar - Mayor', { date: '2021-11-02' }), extended)).toBe(
      'ia-st-ansgar-mayor',
    );
    expect(
      resolveOffice(
        row('City of Ackley - Mayor To Fill A Vacancy', { date: '2019-11-05' }),
        extended,
      ),
    ).toBe('ia-ackley-mayor');
    expect(
      resolveOffice(
        row('City of Ackley - City Council At-Large', { date: '2019-11-05' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Ackley - City Council At-Large To Fill A Vacancy', { date: '2021-11-02' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Ackley - City Council To Fill A Vacancy At-Large', { date: '2019-11-05' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Ackley - City Council To Fill A Vacancy-At-Large', { date: '2021-11-02' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Ackley - City Council At-Large 2-year', { date: '2019-11-05' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Ackley - City Council At-Large- To Fill Vacancy', { date: '2025-11-04' }),
        extended,
      ),
    ).toBe('ia-ackley-council');
    expect(
      resolveOffice(
        row('City of Des Moines - City Council At-Large', { date: '2023-11-07' }),
        extended,
      ),
    ).toBe('ia-des-moines-council-at-large');
    expect(
      resolveOffice(
        row('City of Des Moines - City Council Ward 3', { date: '2023-11-07' }),
        extended,
      ),
    ).toBe('ia-des-moines-council-ward-3');
    // Ward contest for an undivided city must NOT fall back to the whole council.
    expect(
      resolveOffice(row('City of Ackley - City Council Ward 1', { date: '2023-11-07' }), extended),
    ).toBeNull();
    // At-large contest for a ward city lacking an at-large office must NOT land on a ward seat.
    expect(
      resolveOffice(
        row('City of Wardville - City Council At-Large', { date: '2023-11-07' }),
        extended,
      ),
    ).toBeNull();
    // School director with vacancy clause before At-Large / term suffix.
    expect(
      resolveOffice(
        row('Des Moines School Director To Fill A Vacancy At-Large', { date: '2019-11-05' }),
        extended,
      ),
    ).toBe('ia-dm-school-board');
    expect(
      resolveOffice(
        row('Des Moines School Director At-Large 2-year Term', { date: '2023-11-07' }),
        extended,
      ),
    ).toBe('ia-dm-school-board');
  });

  it('resolves named Iowa city hospital, park, treasurer, and library trustee contests', () => {
    const cityCtx: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:ia-if', name: 'Iowa Falls city', kind: 'city', parentKey: null },
        { key: 'census:ia-hw', name: 'Hartwick city', kind: 'city', parentKey: null },
        { key: 'census:ia-rb', name: 'Reinbeck city', kind: 'city', parentKey: null },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'ia-iowa-falls-hospital',
          title: 'Iowa Falls city Hospital Board of Trustees',
          jurisdictionKey: 'census:ia-if',
          districtKey: 'tiger:place:1938640',
          officeTypeId: 'city-officer',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ia-iowa-falls-park',
          title: 'Iowa Falls city Park Board',
          jurisdictionKey: 'census:ia-if',
          districtKey: 'tiger:place:1938640',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-hartwick-treasurer',
          title: 'Hartwick city Treasurer',
          jurisdictionKey: 'census:ia-hw',
          districtKey: 'tiger:place:1934950',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-reinbeck-library',
          title: 'Reinbeck city Library Board of Trustees',
          jurisdictionKey: 'census:ia-rb',
          districtKey: 'tiger:place:1966270',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('Iowa Falls - Hospital Trustees'), cityCtx)).toBe(
      'ia-iowa-falls-hospital',
    );
    expect(resolveOffice(row('Iowa Falls - Park Commissioner'), cityCtx)).toBe(
      'ia-iowa-falls-park',
    );
    expect(resolveOffice(row('Hartwick - City Treasurer'), cityCtx)).toBe('ia-hartwick-treasurer');
    expect(resolveOffice(row('Reinbeck - Library Trustees'), cityCtx)).toBe('ia-reinbeck-library');
  });
});
