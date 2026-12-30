import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ky.ts';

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
    source_url: 'https://elect.ky.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:KY', kind: 'state', name: 'Kentucky', parentKey: null },
  { key: 'census:210001', kind: 'county', name: 'Kenton County', parentKey: null },
  {
    key: 'census:210100',
    kind: 'city',
    name: 'Louisville/Jefferson County metro government',
    parentKey: null,
  },
  {
    key: 'census:210101',
    kind: 'city',
    name: 'Lexington-Fayette urban county',
    parentKey: null,
  },
  {
    key: 'census:210200',
    kind: 'school_district',
    name: 'Kenton County School District',
    parentKey: null,
  },
  {
    key: 'census:210300',
    kind: 'special_district',
    name: 'Kenton County Soil and Water Conservation District',
    parentKey: null,
  },
  {
    key: 'census:210401',
    kind: 'city',
    name: 'St. Matthews city',
    parentKey: null,
  },
  {
    key: 'census:210402',
    kind: 'city',
    name: 'St. Regis Park city',
    parentKey: null,
  },
  {
    key: 'census:210403',
    kind: 'city',
    name: 'Heritage Creek city',
    parentKey: null,
  },
  {
    key: 'census:210404',
    kind: 'city',
    name: 'Hurstbourne city',
    parentKey: null,
  },
  {
    key: 'census:210405',
    kind: 'city',
    name: 'Covington city',
    parentKey: null,
  },
  {
    key: 'census:210406',
    kind: 'city',
    name: 'Hopkinsville city',
    parentKey: null,
  },
  {
    key: 'census:210407',
    kind: 'city',
    name: 'Madisonville city',
    parentKey: null,
  },
  {
    key: 'census:210408',
    kind: 'city',
    name: 'Somerset city',
    parentKey: null,
  },
  { key: 'census:210002', kind: 'county', name: 'Pike County', parentKey: null },
  { key: 'census:210003', kind: 'county', name: 'Allen County', parentKey: null },
  { key: 'census:210004', kind: 'county', name: 'Mercer County', parentKey: null },
  { key: 'census:210005', kind: 'county', name: 'Harlan County', parentKey: null },
  { key: 'census:210006', kind: 'county', name: 'Carter County', parentKey: null },
  { key: 'census:210007', kind: 'county', name: 'Metcalfe County', parentKey: null },
  { key: 'census:210008', kind: 'county', name: 'Ohio County', parentKey: null },
  {
    key: 'census:210201',
    kind: 'school_district',
    name: 'Allen County School District',
    parentKey: null,
  },
  {
    key: 'census:210202',
    kind: 'school_district',
    name: 'Mercer County School District',
    parentKey: null,
  },
  {
    key: 'census:210203',
    kind: 'school_district',
    name: 'Burgin Independent School District',
    parentKey: null,
  },
  {
    key: 'census:210204',
    kind: 'school_district',
    name: 'Harlan County School District',
    parentKey: null,
  },
  {
    key: 'census:210205',
    kind: 'school_district',
    name: 'Harlan Independent School District',
    parentKey: null,
  },
  {
    key: 'census:210206',
    kind: 'school_district',
    name: 'Carter County School District',
    parentKey: null,
  },
  {
    key: 'census:210207',
    kind: 'school_district',
    name: 'Metcalfe County School District',
    parentKey: null,
  },
  {
    key: 'census:210208',
    kind: 'school_district',
    name: 'Ohio County School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ky-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-cd-4',
    title: 'U.S. Representative, Congressional District 4',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:cd:2104',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-gov',
    title: 'Governor of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-ag',
    title: 'Attorney General of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-sos',
    title: 'Secretary of State of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-treas',
    title: 'State Treasurer of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-aud',
    title: 'Auditor of Public Accounts of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-agr',
    title: 'Commissioner of Agriculture of Kentucky',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:state:21',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-sen-23',
    title: 'State Senator, District 23',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:sldu:21023',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-house-65',
    title: 'State Representative, District 65',
    jurisdictionKey: 'state:KY',
    districtKey: 'tiger:sldl:21065',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-sc-6',
    title: 'Justice of the Supreme Court of Kentucky, Sixth Supreme Court District',
    jurisdictionKey: 'state:KY',
    districtKey: 'county_union:KY:court-supreme-district-6',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-coa-6',
    title: 'Judge of the Court of Appeals of Kentucky, Sixth Appellate District',
    jurisdictionKey: 'state:KY',
    districtKey: 'county_union:KY:court-appeals-district-6',
    officeTypeId: 'state-appellate-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ky-circ-16',
    title: 'Circuit Judge, Sixteenth Judicial Circuit',
    jurisdictionKey: 'state:KY',
    districtKey: 'county_union:KY:court-circuit-16',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ky-dist-16',
    title: 'District Judge, Sixteenth Judicial District',
    jurisdictionKey: 'state:KY',
    districtKey: 'county_union:KY:court-district-16',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ky-ca-16',
    title: "Commonwealth's Attorney, Sixteenth Judicial Circuit",
    jurisdictionKey: 'state:KY',
    districtKey: 'county_union:KY:ca-circuit-16',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-je',
    title: 'Kenton County Judge/Executive',
    jurisdictionKey: 'census:210001',
    districtKey: 'tiger:county:21117',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-comm-2',
    title: 'Kenton County Commissioner, District 2',
    jurisdictionKey: 'census:210001',
    districtKey: 'parent_fallback:census:210001:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-pva',
    title: 'Kenton County Property Valuation Administrator',
    jurisdictionKey: 'census:210001',
    districtKey: 'tiger:county:21117',
    officeTypeId: 'county-assessor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-jailer',
    title: 'Kenton County Jailer',
    jurisdictionKey: 'census:210001',
    districtKey: 'tiger:county:21117',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-jefferson-clerk',
    title: 'Jefferson County Clerk',
    jurisdictionKey: 'census:210100',
    districtKey: 'tiger:county:21111',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-jefferson-attorney',
    title: 'Jefferson County Attorney',
    jurisdictionKey: 'census:210100',
    districtKey: 'tiger:county:21111',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-fayette-clerk',
    title: 'Fayette County Clerk',
    jurisdictionKey: 'census:210101',
    districtKey: 'tiger:county:21067',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-fayette-attorney',
    title: 'Fayette County Attorney',
    jurisdictionKey: 'census:210101',
    districtKey: 'tiger:county:21067',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-lou-mayor',
    title: 'Louisville/Jefferson County metro government Mayor',
    jurisdictionKey: 'census:210100',
    districtKey: 'tiger:place:2148006',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-lou-council-5',
    title: 'Louisville/Jefferson County metro government Council Member, District 5',
    jurisdictionKey: 'census:210100',
    districtKey: 'parent_fallback:census:210100:district-5',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-sb-3',
    title: 'Kenton County School District Board of Education Member, Division 3',
    jurisdictionKey: 'census:210200',
    districtKey: 'parent_fallback:census:210200:division-3',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-kenton-swcd',
    title: 'Kenton County Soil and Water Conservation District Board of Supervisors',
    jurisdictionKey: 'census:210300',
    districtKey: 'census:210300',
    officeTypeId: 'soil-water-conservation-board',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'ky-st-matthews-city-mayor',
    title: 'St. Matthews city Mayor',
    jurisdictionKey: 'census:210401',
    districtKey: 'census:210401',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-st-matthews-city-city-legislative-body',
    title: 'St. Matthews city City Legislative Body',
    jurisdictionKey: 'census:210401',
    districtKey: 'census:210401',
    officeTypeId: 'city-council',
    seats: 8,
    placeholder: false,
  },
  {
    slug: 'ky-st-regis-park-city-city-legislative-body',
    title: 'St. Regis Park city City Legislative Body',
    jurisdictionKey: 'census:210402',
    districtKey: 'census:210402',
    officeTypeId: 'city-council',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'ky-heritage-creek-city-city-legislative-body',
    title: 'Heritage Creek city City Legislative Body',
    jurisdictionKey: 'census:210403',
    districtKey: 'census:210403',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'ky-hurstbourne-city-city-legislative-body',
    title: 'Hurstbourne city City Legislative Body',
    jurisdictionKey: 'census:210404',
    districtKey: 'census:210404',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ky-covington-city-city-legislative-body',
    title: 'Covington city Board of Commissioners',
    jurisdictionKey: 'census:210405',
    districtKey: 'census:210405',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ky-hopkinsville-city-city-council-001',
    title: 'Hopkinsville city City Council, Ward 1',
    jurisdictionKey: 'census:210406',
    districtKey: 'parent_fallback:census:210406:ward-1',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-hopkinsville-city-city-council-009',
    title: 'Hopkinsville city City Council, Ward 9',
    jurisdictionKey: 'census:210406',
    districtKey: 'parent_fallback:census:210406:ward-9',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-madisonville-city-city-council-004',
    title: 'Madisonville city City Council, Ward 4',
    jurisdictionKey: 'census:210407',
    districtKey: 'parent_fallback:census:210407:ward-4',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ky-somerset-city-city-council-012',
    title: 'Somerset city City Council, Ward 12',
    jurisdictionKey: 'census:210408',
    districtKey: 'parent_fallback:census:210408:ward-12',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  // Kenton County Justices of the Peace (county-row-other) alongside Kenton Commissioners
  ...[1, 2, 3].map((d) => ({
    slug: `ky-kenton-jp-${String(d)}`,
    title: `Kenton County Justice of the Peace, District ${String(d)}`,
    jurisdictionKey: 'census:210001',
    districtKey: `parent_fallback:census:210001:district-${String(d)}`,
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  })),
  // Jefferson County Judge/Executive, staggered Commissioners A/B/C, and Justices 1-3
  {
    slug: 'ky-jefferson-je',
    title: 'Jefferson County Judge/Executive',
    jurisdictionKey: 'census:210100',
    districtKey: 'tiger:county:21111',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  ...(['A', 'B', 'C'] as const).map((letter) => ({
    slug: `ky-jefferson-comm-${letter.toLowerCase()}`,
    title: `Jefferson County Commissioner, District ${letter}`,
    jurisdictionKey: 'census:210100',
    districtKey: `parent_fallback:census:210100:district-${letter.toLowerCase()}`,
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  })),
  ...[1, 2, 3].map((d) => ({
    slug: `ky-jefferson-jp-${String(d)}`,
    title: `Jefferson County Justice of the Peace, District ${String(d)}`,
    jurisdictionKey: 'census:210100',
    districtKey: `parent_fallback:census:210100:district-${String(d)}`,
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  })),
  // Fayette County Judge/Executive, Commissioners 1-3, and Justices 1-3
  {
    slug: 'ky-fayette-je',
    title: 'Fayette County Judge/Executive',
    jurisdictionKey: 'census:210101',
    districtKey: 'tiger:county:21067',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  ...[1, 2, 3].map((d) => ({
    slug: `ky-fayette-comm-${String(d)}`,
    title: `Fayette County Commissioner, District ${String(d)}`,
    jurisdictionKey: 'census:210101',
    districtKey: `parent_fallback:census:210101:district-${String(d)}`,
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  })),
  ...[1, 2, 3].map((d) => ({
    slug: `ky-fayette-jp-${String(d)}`,
    title: `Fayette County Justice of the Peace, District ${String(d)}`,
    jurisdictionKey: 'census:210101',
    districtKey: `parent_fallback:census:210101:district-${String(d)}`,
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  })),
  // Pike County 6 magistrates
  ...[1, 2, 3, 4, 5, 6].map((d) => ({
    slug: `ky-pike-mag-${String(d)}`,
    title: `Pike County Magistrate, District ${String(d)}`,
    jurisdictionKey: 'census:210002',
    districtKey: `parent_fallback:census:210002:district-${String(d)}`,
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  })),
  // Allen, Mercer (+ Burgin Independent), Harlan (+ Harlan Independent), Carter, Metcalfe, Ohio school boards
  ...(
    [
      ['allen', 'Allen County School District', 'census:210201'],
      ['mercer', 'Mercer County School District', 'census:210202'],
      ['harlan', 'Harlan County School District', 'census:210204'],
      ['carter', 'Carter County School District', 'census:210206'],
      ['metcalfe', 'Metcalfe County School District', 'census:210207'],
      ['ohio', 'Ohio County School District', 'census:210208'],
    ] as const
  ).flatMap(([slugPrefix, name, unitKey]) =>
    [1, 2, 3, 4, 5].map((div) => ({
      slug: `ky-${slugPrefix}-sb-${String(div)}`,
      title: `${name} Board of Education Member, Division ${String(div)}`,
      jurisdictionKey: unitKey,
      districtKey: `parent_fallback:${unitKey}:division-${String(div)}`,
      officeTypeId: 'school-board',
      seats: 1,
      placeholder: false,
    })),
  ),
  {
    slug: 'ky-burgin-ind-sb',
    title: 'Burgin Independent School District Board of Education',
    jurisdictionKey: 'census:210203',
    districtKey: 'census:210203',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ky-harlan-ind-sb',
    title: 'Harlan Independent School District Board of Education',
    jurisdictionKey: 'census:210205',
    districtKey: 'census:210205',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'KY',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('KY results contest map', () => {
  it('resolves federal, statewide executive, and legislative contests', () => {
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('ky-us-sen-c3');
    expect(resolveOffice(row('U.S. Representative, District 4'), PARSE)).toBe('ky-cd-4');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('ky-gov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ky-ag');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('ky-sos');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('ky-treas');
    expect(resolveOffice(row('Auditor of Public Accounts'), PARSE)).toBe('ky-aud');
    expect(resolveOffice(row('Commissioner of Agriculture'), PARSE)).toBe('ky-agr');
    expect(resolveOffice(row('State Senator, District 23'), PARSE)).toBe('ky-sen-23');
    expect(resolveOffice(row('State Representative, District 65'), PARSE)).toBe('ky-house-65');
  });

  it('resolves appellate, circuit, district courts, and Commonwealth Attorney contests', () => {
    expect(resolveOffice(row('Supreme Court Justice, 6th Supreme Court District'), PARSE)).toBe(
      'ky-sc-6',
    );
    expect(resolveOffice(row('Court of Appeals Judge, 6th Appellate District'), PARSE)).toBe(
      'ky-coa-6',
    );
    expect(resolveOffice(row('Circuit Judge, 16th Judicial Circuit, Division 2'), PARSE)).toBe(
      'ky-circ-16',
    );
    expect(resolveOffice(row('District Judge, 16th Judicial District, Division 1'), PARSE)).toBe(
      'ky-dist-16',
    );
    expect(resolveOffice(row("Commonwealth's Attorney, 16th Judicial Circuit"), PARSE)).toBe(
      'ky-ca-16',
    );
  });

  it('resolves county officers, consolidated Louisville Metro, school boards, and conservation districts', () => {
    expect(
      resolveOffice(row('County Judge/Executive', { jurisdiction_text: 'Kenton County' }), PARSE),
    ).toBe('ky-kenton-je');
    expect(
      resolveOffice(
        row('County Commissioner, District 2', { jurisdiction_text: 'Kenton County' }),
        PARSE,
      ),
    ).toBe('ky-kenton-comm-2');
    expect(
      resolveOffice(
        row('Property Valuation Administrator', { jurisdiction_text: 'Kenton County' }),
        PARSE,
      ),
    ).toBe('ky-kenton-pva');
    expect(resolveOffice(row('Kenton County Jailer'), PARSE)).toBe('ky-kenton-jailer');
    expect(resolveOffice(row('Jefferson County Clerk'), PARSE)).toBe('ky-jefferson-clerk');
    expect(resolveOffice(row('COUNTY CLERK', { jurisdiction_text: 'Jefferson' }), PARSE)).toBe(
      'ky-jefferson-clerk',
    );
    expect(
      resolveOffice(row('COUNTY ATTORNEY', { jurisdiction_text: 'Jefferson County' }), PARSE),
    ).toBe('ky-jefferson-attorney');
    expect(resolveOffice(row('COUNTY CLERK', { jurisdiction_text: 'Fayette' }), PARSE)).toBe(
      'ky-fayette-clerk',
    );
    expect(
      resolveOffice(row('COUNTY ATTORNEY', { jurisdiction_text: 'Fayette County' }), PARSE),
    ).toBe('ky-fayette-attorney');
    expect(resolveOffice(row('Louisville Mayor'), PARSE)).toBe('ky-lou-mayor');
    expect(resolveOffice(row('Louisville Metro Council, District 5'), PARSE)).toBe(
      'ky-lou-council-5',
    );
    expect(
      resolveOffice(
        row('Board of Education Member, Division 3', { jurisdiction_text: 'Kenton County' }),
        PARSE,
      ),
    ).toBe('ky-kenton-sb-3');
    expect(
      resolveOffice(
        row('Soil and Water Conservation District Supervisor', {
          jurisdiction_text: 'Kenton County',
        }),
        PARSE,
      ),
    ).toBe('ky-kenton-swcd');
    expect(
      resolveOffice(
        row('Soil and Water Conservation District Supervisors', {
          jurisdiction_text: 'Kenton County',
        }),
        PARSE,
      ),
    ).toBe('ky-kenton-swcd');
    expect(
      resolveOffice(
        row('Soil & Water Conservation District Supervisors', {
          jurisdiction_text: 'Kenton County',
        }),
        PARSE,
      ),
    ).toBe('ky-kenton-swcd');
    expect(
      resolveOffice(row('Kenton County Soil and Water Conservation District Supervisors'), PARSE),
    ).toBe('ky-kenton-swcd');
    expect(
      resolveOffice(
        row('Soil Conservation District Supervisors', { jurisdiction_text: 'Kenton' }),
        PARSE,
      ),
    ).toBe('ky-kenton-swcd');
    expect(
      resolveOffice(
        row('Supervisors of Kenton County Soil and Water Conservation District'),
        PARSE,
      ),
    ).toBe('ky-kenton-swcd');
  });

  it('resolves Jefferson County cities, Saint/St. spellings, city commissioners, and warded council seats', () => {
    expect(
      resolveOffice(
        row('SAINT MATTHEWS MAYOR SAINT MATTHEWS', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-st-matthews-city-mayor');
    expect(
      resolveOffice(
        row('SAINT MATTHEWS COUNCILMEMBER SAINT MATTHEWS', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-st-matthews-city-city-legislative-body');
    expect(
      resolveOffice(
        row('SAINT REGIS PARK COUNCILMEMBER SAINT REGIS PARK', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-st-regis-park-city-city-legislative-body');
    expect(
      resolveOffice(
        row('HERITAGE CREEK COUNCILMEMBER HERITAGE CREEK', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-heritage-creek-city-city-legislative-body');
    expect(
      resolveOffice(
        row('HURSTBOURNE COMMISSIONER HURSTBOURNE', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-hurstbourne-city-city-legislative-body');
    expect(
      resolveOffice(
        row('CITY COMMISSIONERS City of Covington', { jurisdiction_text: 'Kenton' }),
        PARSE,
      ),
    ).toBe('ky-covington-city-city-legislative-body');
    expect(
      resolveOffice(
        row('CITY COUNCIL - CITY OF HOPKINSVILLE WARD 9', { jurisdiction_text: 'Christian' }),
        PARSE,
      ),
    ).toBe('ky-hopkinsville-city-city-council-009');
    expect(
      resolveOffice(
        row('MADISONVILLE CITY COUNCIL WARD 4', { jurisdiction_text: 'Hopkins' }),
        PARSE,
      ),
    ).toBe('ky-madisonville-city-city-council-004');
    expect(
      resolveOffice(
        row('CITY COUNCIL - CITY OF SOMERSET - WARD 12', { jurisdiction_text: 'Pulaski' }),
        PARSE,
      ),
    ).toBe('ky-somerset-city-city-council-012');
  });

  it('resolves county constables across numeric, ordinal, compass, and consolidated districts without coroner collisions', () => {
    const kentonKey =
      PARSE.jurisdictions.find((j) => j.kind === 'county' && j.name === 'Kenton County')?.key ??
      'census:210117';
    const jeffersonKey =
      PARSE.jurisdictions.find(
        (j) => j.kind === 'city' && /louisville\/jefferson county metro/iu.test(j.name),
      )?.key ?? 'census:165866';
    const fayetteKey =
      PARSE.jurisdictions.find(
        (j) => j.kind === 'city' && /lexington-fayette urban county/iu.test(j.name),
      )?.key ?? 'census:165831';
    const withConstables: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:210005', kind: 'county', name: 'Barren County', parentKey: null },
        { key: 'census:210059', kind: 'county', name: 'Daviess County', parentKey: null },
        { key: 'census:210149', kind: 'county', name: 'McLean County', parentKey: null },
        { key: 'census:210213', kind: 'county', name: 'Simpson County', parentKey: null },
        ...(PARSE.jurisdictions.some((j) => j.key === jeffersonKey)
          ? []
          : [
              {
                key: jeffersonKey,
                kind: 'city' as const,
                name: 'Louisville/Jefferson County metro government',
                parentKey: null,
              },
            ]),
        ...(PARSE.jurisdictions.some((j) => j.key === fayetteKey)
          ? []
          : [
              {
                key: fayetteKey,
                kind: 'city' as const,
                name: 'Lexington-Fayette urban county',
                parentKey: null,
              },
            ]),
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'ky-barren-county-coroner',
          title: 'Barren County Coroner',
          jurisdictionKey: 'census:210005',
          districtKey: 'tiger:county:21009',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-barren-county-constable-district-1',
          title: 'Barren County Constable, District 1',
          jurisdictionKey: 'census:210005',
          districtKey: 'parent_fallback:census:210005:district-1',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-daviess-county-constable-central-district',
          title: 'Daviess County Constable, Central District',
          jurisdictionKey: 'census:210059',
          districtKey: 'parent_fallback:census:210059:central-district',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-mclean-county-constable-northeast-district',
          title: 'McLean County Constable, Northeast District',
          jurisdictionKey: 'census:210149',
          districtKey: 'parent_fallback:census:210149:northeast-district',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-simpson-county-constable-west-district',
          title: 'Simpson County Constable, West District',
          jurisdictionKey: 'census:210213',
          districtKey: 'parent_fallback:census:210213:west-district',
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-kenton-county-constable-district-2',
          title: 'Kenton County Constable, District 2',
          jurisdictionKey: kentonKey,
          districtKey: `parent_fallback:${kentonKey}:district-2`,
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-jefferson-county-constable-district-1',
          title: 'Jefferson County Constable, District 1',
          jurisdictionKey: jeffersonKey,
          districtKey: `parent_fallback:${jeffersonKey}:district-1`,
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ky-fayette-county-constable-district-3',
          title: 'Fayette County Constable, District 3',
          jurisdictionKey: fayetteKey,
          districtKey: `parent_fallback:${fayetteKey}:district-3`,
          officeTypeId: 'county-row-other',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveOffice(
        row('CONSTABLE 1st Magisterial District', { jurisdiction_text: 'Barren' }),
        withConstables,
      ),
    ).toBe('ky-barren-county-constable-district-1');
    expect(
      resolveOffice(
        row('CONSTABLE District 1', { jurisdiction_text: 'Barren County' }),
        withConstables,
      ),
    ).toBe('ky-barren-county-constable-district-1');
    expect(
      resolveOffice(
        row('CONSTABLE Central Magisterial District', { jurisdiction_text: 'Daviess' }),
        withConstables,
      ),
    ).toBe('ky-daviess-county-constable-central-district');
    expect(
      resolveOffice(
        row('CONSTABLE Northeast Magisterial District', { jurisdiction_text: 'McLean' }),
        withConstables,
      ),
    ).toBe('ky-mclean-county-constable-northeast-district');
    expect(
      resolveOffice(
        row('CONSTABLE West Magisterial District', { jurisdiction_text: 'Simpson' }),
        withConstables,
      ),
    ).toBe('ky-simpson-county-constable-west-district');
    expect(
      resolveOffice(
        row('CONSTABLE, 2nd District 2nd District', { jurisdiction_text: 'Kenton' }),
        withConstables,
      ),
    ).toBe('ky-kenton-county-constable-district-2');
    expect(
      resolveOffice(
        row('CONSTABLE - DISTRICT 1 District A', { jurisdiction_text: 'Jefferson' }),
        withConstables,
      ),
    ).toBe('ky-jefferson-county-constable-district-1');
    expect(
      resolveOffice(row('CONSTABLE District 3', { jurisdiction_text: 'Fayette' }), withConstables),
    ).toBe('ky-fayette-county-constable-district-3');
    // Bare "Constable" with no district never collapses onto coroner or a numbered constable seat.
    expect(
      resolveOffice(row('Constable', { jurisdiction_text: 'Barren' }), withConstables),
    ).toBeNull();
  });

  it('resolves all 14 Kentucky cities whose names end in City or use Ft./Mt. abbreviations for both mayor and council', () => {
    const fourteenSpecs = [
      ['calvert-city', 'Calvert City city', 'Calvert City'],
      ['cave-city', 'Cave City city', 'Cave City'],
      ['central-city', 'Central City city', 'Central City'],
      ['clay-city', 'Clay City city', 'Clay City'],
      ['elkhorn-city', 'Elkhorn City city', 'Elkhorn City'],
      ['junction-city', 'Junction City city', 'Junction City'],
      ['park-city', 'Park City city', 'Park City'],
      ['fort-mitchell', 'Fort Mitchell city', 'Ft. Mitchell'],
      ['fort-thomas', 'Fort Thomas city', 'Ft. Thomas'],
      ['fort-wright', 'Fort Wright city', 'Ft. Wright'],
      ['mount-olivet', 'Mount Olivet city', 'Mt. Olivet'],
      ['mount-sterling', 'Mount Sterling city', 'Mt. Sterling'],
      ['mount-vernon', 'Mount Vernon city', 'Mt. Vernon'],
      ['mount-washington', 'Mount Washington city', 'Mt. Washington'],
    ] as const;

    const jurisdictions: ContestJurisdiction[] = [
      ...JURISDICTIONS,
      ...fourteenSpecs.map(([, name], idx) => ({
        key: `census:219${String(idx).padStart(3, '0')}`,
        kind: 'city' as const,
        name,
        parentKey: null,
      })),
    ];
    const offices: ContestOffice[] = [
      ...OFFICES,
      ...fourteenSpecs.flatMap(([slug, name], idx) => {
        const jKey = `census:219${String(idx).padStart(3, '0')}`;
        return [
          {
            slug: `ky-${slug}-mayor`,
            title: `${name} Mayor`,
            jurisdictionKey: jKey,
            districtKey: jKey,
            officeTypeId: 'mayor',
            seats: 1,
            placeholder: false,
          },
          {
            slug: `ky-${slug}-council`,
            title: `${name} City Legislative Body`,
            jurisdictionKey: jKey,
            districtKey: jKey,
            officeTypeId: 'city-council',
            seats: 6,
            placeholder: false,
          },
        ];
      }),
    ];
    const withFourteen: ParseContext = { ...PARSE, jurisdictions, offices };

    for (const [slug, , ballotName] of fourteenSpecs) {
      expect(resolveOffice(row(`Mayor, ${ballotName}`), withFourteen), `Mayor, ${ballotName}`).toBe(
        `ky-${slug}-mayor`,
      );
      expect(resolveOffice(row(`${ballotName} Mayor`), withFourteen), `${ballotName} Mayor`).toBe(
        `ky-${slug}-mayor`,
      );
      expect(
        resolveOffice(row(`City Council, ${ballotName}`), withFourteen),
        `City Council, ${ballotName}`,
      ).toBe(`ky-${slug}-council`);
      expect(
        resolveOffice(row(`${ballotName} Council`), withFourteen),
        `${ballotName} Council`,
      ).toBe(`ky-${slug}-council`);
      expect(
        resolveOffice(row(`${ballotName} City Council`), withFourteen),
        `${ballotName} City Council`,
      ).toBe(`ky-${slug}-council`);
    }
  });

  it('rejects presidential, unnumbered constables, amendments, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constable'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'TN' })).toBeNull();
  });

  it('guards county-commission seats from Justice of the Peace contests and places JP, Jefferson/Fayette, and Pike seats', () => {
    // Kenton has both Commissioner District 2 (county-commission) and Justice of the Peace District 2 (county-row-other).
    expect(
      resolveOffice(
        row('Justice of the Peace, 2nd Magisterial District', { jurisdiction_text: 'Kenton' }),
        PARSE,
      ),
    ).toBe('ky-kenton-jp-2');
    expect(
      resolveOffice(row('County Commissioner, District 2', { jurisdiction_text: 'Kenton' }), PARSE),
    ).toBe('ky-kenton-comm-2');

    // Even when a commission county has NO JP office in ParseContext, Justice of the Peace MUST
    // NOT land on its County Commissioner seat.
    const kentonCommOnly: ParseContext = {
      ...PARSE,
      offices: PARSE.offices.filter((o) => !o.slug.startsWith('ky-kenton-jp-')),
    };
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE District 2', { jurisdiction_text: 'Kenton County' }),
        kentonCommOnly,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('MAGISTRATE/JUSTICE OF THE PEACE 2nd Magisterial District', {
          jurisdiction_text: 'Kenton County',
        }),
        kentonCommOnly,
      ),
    ).toBeNull();

    // Jefferson County Judge/Executive, staggered Commissioners A/B/C, and Justices 1-3.
    expect(
      resolveOffice(row('COUNTY JUDGE/EXECUTIVE', { jurisdiction_text: 'Jefferson' }), PARSE),
    ).toBe('ky-jefferson-je');
    expect(
      resolveOffice(row('COUNTY COMMISSIONER A', { jurisdiction_text: 'Jefferson' }), PARSE),
    ).toBe('ky-jefferson-comm-a');
    expect(
      resolveOffice(
        row('COUNTY COMMISSIONER DISTRICT B', {
          jurisdiction_text: 'Jefferson',
          election_date: '2024-11-05',
        }),
        PARSE,
      ),
    ).toBe('ky-jefferson-comm-b');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE 3rd District', { jurisdiction_text: 'Jefferson' }),
        PARSE,
      ),
    ).toBe('ky-jefferson-jp-3');

    // Fayette County Judge/Executive, Commissioners 1-3, and Justices 1-3.
    expect(
      resolveOffice(row('COUNTY JUDGE/EXECUTIVE', { jurisdiction_text: 'Fayette' }), PARSE),
    ).toBe('ky-fayette-je');
    expect(
      resolveOffice(row('COUNTY COMMISSIONER District 1', { jurisdiction_text: 'Fayette' }), PARSE),
    ).toBe('ky-fayette-comm-1');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE District 1', { jurisdiction_text: 'Fayette' }),
        PARSE,
      ),
    ).toBe('ky-fayette-jp-1');

    // Pike County 6 magistrates.
    expect(
      resolveOffice(
        row('MAGISTRATE 6th Magisterial District', { jurisdiction_text: 'Pike' }),
        PARSE,
      ),
    ).toBe('ky-pike-mag-6');
    expect(
      resolveOffice(
        row('MAGISTRATE/JUSTICE OF THE PEACE District 1', { jurisdiction_text: 'Pike County' }),
        PARSE,
      ),
    ).toBe('ky-pike-mag-1');
  });

  it('resolves printed Kentucky school board titles across Allen, Mercer, Harlan, Carter, Metcalfe, and Ohio counties', () => {
    // Allen County (5 divisions)
    expect(
      resolveOffice(
        row('MEMBER BOARD of EDUCATION 1st Educational District', { jurisdiction_text: 'Allen' }),
        PARSE,
      ),
    ).toBe('ky-allen-sb-1');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION - 5TH EDUCATIONAL DISTRICT', { jurisdiction_text: 'Allen' }),
        PARSE,
      ),
    ).toBe('ky-allen-sb-5');

    // Mercer County (5 divisions) + Burgin Independent (at-large 5 seats)
    expect(
      resolveOffice(
        row('MEMBER BOARD of EDUCATION 2nd Educational District', { jurisdiction_text: 'Mercer' }),
        PARSE,
      ),
    ).toBe('ky-mercer-sb-2');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION BURGIN INDEPENDENT', { jurisdiction_text: 'Mercer' }),
        PARSE,
      ),
    ).toBe('ky-burgin-ind-sb');

    // Harlan County (5 divisions) vs Harlan Independent (at-large 5 seats — same base name!)
    expect(
      resolveOffice(
        row('MEMBER BOARD of EDUCATION 3rd Educational District', { jurisdiction_text: 'Harlan' }),
        PARSE,
      ),
    ).toBe('ky-harlan-sb-3');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION HARLAN INDEPENDENT', { jurisdiction_text: 'Harlan' }),
        PARSE,
      ),
    ).toBe('ky-harlan-ind-sb');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION HARLAN INDEPENDENT (UNEXPIRED TERM)', {
          jurisdiction_text: 'Harlan',
        }),
        PARSE,
      ),
    ).toBe('ky-harlan-ind-sb');

    // Carter, Metcalfe, and Ohio Counties (5 divisions each)
    expect(
      resolveOffice(
        row('MEMBER BOARD of EDUCATION 4th Educational District', { jurisdiction_text: 'Carter' }),
        PARSE,
      ),
    ).toBe('ky-carter-sb-4');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION - METCALFE COUNTY - 2nd Educational District', {
          jurisdiction_text: 'Metcalfe',
        }),
        PARSE,
      ),
    ).toBe('ky-metcalfe-sb-2');
    expect(
      resolveOffice(
        row('MEMBER BOARD of EDUCATION Division 5', { jurisdiction_text: 'Ohio' }),
        PARSE,
      ),
    ).toBe('ky-ohio-sb-5');
    expect(
      resolveOffice(
        row('MEMBER BOARD OF EDUCATION 2nd Educational District (Unexpired 2 Year Term)', {
          jurisdiction_text: 'Ohio',
        }),
        PARSE,
      ),
    ).toBe('ky-ohio-sb-2');
  });
});
