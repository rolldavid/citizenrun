import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './il.ts';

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
    source_url: 'https://www.elections.il.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:IL', kind: 'state', name: 'Illinois', parentKey: null },
  { key: 'census:170001', kind: 'county', name: 'Cook County', parentKey: null },
  { key: 'census:170002', kind: 'county', name: 'Perry County', parentKey: null },
  { key: 'census:162120', kind: 'county', name: 'Bond County', parentKey: null },
  { key: 'census:170100', kind: 'city', name: 'Chicago city', parentKey: null },
  { key: 'census:170101', kind: 'city', name: 'Oak Park village', parentKey: null },
  { key: 'census:170200', kind: 'township', name: 'Evanston township', parentKey: null },
  {
    key: 'census:170300',
    kind: 'school_district',
    name: 'Springfield District 186',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'il-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cd-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:cd:1707',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-gov',
    title: 'Governor of Illinois',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-ag',
    title: 'Attorney General of Illinois',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-sos',
    title: 'Illinois Secretary of State',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-comp',
    title: 'Illinois Comptroller',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-treas',
    title: 'Illinois Treasurer',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:state:17',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-sen-12',
    title: 'State Senator, District 12',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:sldu:17012',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-house-25',
    title: 'State Representative, District 25',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:sldl:17025',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-sc-1',
    title: 'Illinois Supreme Court Justice, First District',
    jurisdictionKey: 'state:IL',
    districtKey: 'county_union:IL:il-judicial-district-1',
    officeTypeId: 'state-appellate-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'il-sc-1-ret',
    title: 'Illinois Supreme Court Justice, First District (retention)',
    jurisdictionKey: 'state:IL',
    districtKey: 'county_union:IL:il-judicial-district-1',
    officeTypeId: 'state-appellate-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'il-app-2',
    title: 'Illinois Appellate Court Justice, Second District',
    jurisdictionKey: 'state:IL',
    districtKey: 'county_union:IL:il-judicial-district-2',
    officeTypeId: 'state-appellate-judge',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'il-cook-circ',
    title: 'Judge of the Circuit Court of Cook County',
    jurisdictionKey: 'state:IL',
    districtKey: 'tiger:county:17031',
    officeTypeId: 'trial-judge',
    seats: 94,
    placeholder: false,
  },
  {
    slug: 'il-circ-23-ret',
    title: 'Judge of the Circuit Court, Twenty-third Circuit (retention)',
    jurisdictionKey: 'state:IL',
    districtKey: 'county_union:IL:il-circuit-23',
    officeTypeId: 'trial-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'il-perry-res-24',
    title: 'Perry County Resident Circuit Judge, Twenty-fourth Circuit',
    jurisdictionKey: 'census:170002',
    districtKey: 'tiger:county:17145',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-pres',
    title: 'President of the Cook County Board of Commissioners',
    jurisdictionKey: 'census:170001',
    districtKey: 'tiger:county:17031',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-bor-2',
    title: 'Cook County Board of Review, District 2',
    jurisdictionKey: 'census:170001',
    districtKey: 'parent_fallback:census:170001:district-2',
    officeTypeId: 'board-of-review',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-comm-4',
    title: 'Cook County Board of Commissioners, District 4',
    jurisdictionKey: 'census:170001',
    districtKey: 'parent_fallback:census:170001:district-4',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-sa',
    title: "Cook County State's Attorney",
    jurisdictionKey: 'census:170001',
    districtKey: 'tiger:county:17031',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-cc',
    title: 'Cook County Clerk of the Circuit Court',
    jurisdictionKey: 'census:170001',
    districtKey: 'tiger:county:17031',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-cook-assessor',
    title: 'Cook County Assessor',
    jurisdictionKey: 'census:170001',
    districtKey: 'tiger:county:17031',
    officeTypeId: 'county-assessor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-bond-clerk',
    title: 'Bond County Clerk',
    jurisdictionKey: 'census:162120',
    districtKey: 'tiger:county:17005',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-bond-treasurer',
    title: 'Bond County Treasurer',
    jurisdictionKey: 'census:162120',
    districtKey: 'tiger:county:17005',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-bond-sheriff',
    title: 'Bond County Sheriff',
    jurisdictionKey: 'census:162120',
    districtKey: 'tiger:county:17005',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-bond-board-2',
    title: 'Bond County Board, District 2',
    jurisdictionKey: 'census:162120',
    districtKey: 'parent_fallback:census:162120:district-2',
    officeTypeId: 'county-commission',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'il-perry-commissioner',
    title: 'Perry County Board',
    jurisdictionKey: 'census:170002',
    districtKey: 'tiger:county:17145',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'il-chi-mayor',
    title: 'Chicago city Mayor',
    jurisdictionKey: 'census:170100',
    districtKey: 'tiger:place:1714000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-chi-clerk',
    title: 'Chicago city Clerk',
    jurisdictionKey: 'census:170100',
    districtKey: 'tiger:place:1714000',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-chi-ward-10',
    title: 'Chicago city Alderperson, Ward 10',
    jurisdictionKey: 'census:170100',
    districtKey: 'parent_fallback:census:170100:ward-10',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-oakpark-pres',
    title: 'Oak Park village President',
    jurisdictionKey: 'census:170101',
    districtKey: 'tiger:place:1754885',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-evanston-sup',
    title: 'Evanston township Supervisor',
    jurisdictionKey: 'census:170200',
    districtKey: 'tiger:cousub:1703124582',
    officeTypeId: 'township-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'il-sd-186',
    title: 'Springfield District 186 Board of Education',
    jurisdictionKey: 'census:170300',
    districtKey: 'tiger:unsd:1737080',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'IL',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('IL results contest map', () => {
  it('resolves federal, statewide, and legislative contests', () => {
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('il-us-sen-c3');
    expect(resolveOffice(row('7th Congressional District'), PARSE)).toBe('il-cd-7');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('il-gov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('il-ag');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('il-sos');
    expect(resolveOffice(row('Comptroller'), PARSE)).toBe('il-comp');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('il-treas');
    expect(resolveOffice(row('State Senator, District 12'), PARSE)).toBe('il-sen-12');
    expect(resolveOffice(row('Representative in the General Assembly, District 25'), PARSE)).toBe(
      'il-house-25',
    );
  });

  it('resolves Supreme, Appellate, and Circuit courts including retention and resident seats', () => {
    expect(resolveOffice(row('Supreme Court Justice, 1st Judicial District'), PARSE)).toBe(
      'il-sc-1',
    );
    expect(resolveOffice(row('Supreme Court Justice, First District (Retention)'), PARSE)).toBe(
      'il-sc-1-ret',
    );
    expect(resolveOffice(row('Appellate Court Justice, 2nd District'), PARSE)).toBe('il-app-2');
    expect(resolveOffice(row('Judge of the Circuit Court of Cook County'), PARSE)).toBe(
      'il-cook-circ',
    );
    expect(resolveOffice(row('Judge of the Circuit Court, 23rd Circuit (Retention)'), PARSE)).toBe(
      'il-circ-23-ret',
    );
    expect(resolveOffice(row('Perry County Resident Circuit Judge, 24th Circuit'), PARSE)).toBe(
      'il-perry-res-24',
    );
  });

  it('resolves Cook County, county row, municipal, township, and school contests', () => {
    expect(resolveOffice(row('President of the Cook County Board of Commissioners'), PARSE)).toBe(
      'il-cook-pres',
    );
    expect(resolveOffice(row('Cook County Board of Review, District 2'), PARSE)).toBe(
      'il-cook-bor-2',
    );
    expect(resolveOffice(row('Cook County Board of Commissioners, District 4'), PARSE)).toBe(
      'il-cook-comm-4',
    );
    expect(
      resolveOffice(row("State's Attorney", { jurisdiction_text: 'Cook County' }), PARSE),
    ).toBe('il-cook-sa');
    expect(resolveOffice(row('Circuit Clerk', { jurisdiction_text: 'Cook County' }), PARSE)).toBe(
      'il-cook-cc',
    );
    expect(resolveOffice(row('Cook County Assessor'), PARSE)).toBe('il-cook-assessor');
    expect(
      resolveOffice(
        row('FOR COUNTY CLERK AND RECORDER', { jurisdiction_text: 'Bond County' }),
        PARSE,
      ),
    ).toBe('il-bond-clerk');
    expect(
      resolveOffice(
        row('COUNTY TREASURER AND COLLECTOR', { jurisdiction_text: 'Bond County' }),
        PARSE,
      ),
    ).toBe('il-bond-treasurer');
    expect(resolveOffice(row('SHERIFF', { jurisdiction_text: 'Bond County' }), PARSE)).toBe(
      'il-bond-sheriff',
    );
    expect(
      resolveOffice(
        row('COUNTY BOARD MEMBER, DISTRICT 2', { jurisdiction_text: 'Bond County' }),
        PARSE,
      ),
    ).toBe('il-bond-board-2');
    expect(
      resolveOffice(row('COUNTY COMMISSIONER', { jurisdiction_text: 'Perry County' }), PARSE),
    ).toBe('il-perry-commissioner');
    // Bare "Treasurer" resolves to Illinois State Treasurer, never County Treasurer.
    expect(
      resolveOffice(row('Treasurer', { jurisdiction_text: 'Bond County' }), {
        ...PARSE,
        offices: OFFICES.filter((o) => o.slug !== 'il-treas'),
      }),
    ).toBeNull();
    expect(resolveOffice(row('City Mayor City of Chicago'), PARSE)).toBe('il-chi-mayor');
    expect(resolveOffice(row('City Clerk City of Chicago'), PARSE)).toBe('il-chi-clerk');
    expect(resolveOffice(row('Chicago Alderperson, Ward 10'), PARSE)).toBe('il-chi-ward-10');
    expect(resolveOffice(row('Village President Village of Oak Park'), PARSE)).toBe(
      'il-oakpark-pres',
    );
    expect(resolveOffice(row('Evanston Township Supervisor'), PARSE)).toBe('il-evanston-sup');
    expect(resolveOffice(row('Springfield District 186 Board of Education'), PARSE)).toBe(
      'il-sd-186',
    );
  });

  it('rejects presidential, referenda, committeepersons, and wrong state', () => {
    expect(
      resolveOffice(row('President and Vice President of the United States'), PARSE),
    ).toBeNull();
    expect(resolveOffice(row('Advisory Question of Public Policy'), PARSE)).toBeNull();
    expect(resolveOffice(row('Democratic Precinct Committeeperson'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'IN' })).toBeNull();
  });
});
