import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice, resolveOfficeWithSeat } from './il.ts';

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

  it('handles IL county ballot heading prefixes/suffixes, word orders, school abbreviations, special districts, and namesake county disambiguation', () => {
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:170119', kind: 'county', name: 'Madison County', parentKey: null },
        { key: 'census:170163', kind: 'county', name: 'St. Clair County', parentKey: null },
        { key: 'census:170167', kind: 'county', name: 'Sangamon County', parentKey: null },
        { key: 'census:170110', kind: 'city', name: 'Ottawa city', parentKey: null },
        { key: 'census:170111', kind: 'city', name: 'Chatham village', parentKey: null },
        { key: 'census:170112', kind: 'city', name: 'Joliet city', parentKey: null },
        { key: 'census:170113', kind: 'city', name: 'Collinsville city', parentKey: null },
        {
          key: 'census:170210',
          kind: 'township',
          name: 'Ball township',
          parentKey: 'census:170167',
        },
        {
          key: 'census:170211',
          kind: 'township',
          name: 'Washington township',
          parentKey: 'census:170119',
        },
        {
          key: 'census:170212',
          kind: 'township',
          name: 'Washington township',
          parentKey: 'census:170163',
        },
        {
          key: 'census:170310',
          kind: 'school_district',
          name: 'Collinsville Community Unit School District 10',
          parentKey: null,
        },
        {
          key: 'census:170311',
          kind: 'school_district',
          name: 'Ball Chatham Community Unit School District 5',
          parentKey: null,
        },
        {
          key: 'census:170312',
          kind: 'school_district',
          name: 'Ottawa Elementary School District 141',
          parentKey: null,
        },
        {
          key: 'census:170313',
          kind: 'school_district',
          name: 'Southwestern Illinois Community College District 522',
          parentKey: null,
        },
        {
          key: 'census:170410',
          kind: 'special_district',
          name: 'Collinsville Area Recreation Park District',
          parentKey: null,
        },
        {
          key: 'census:170411',
          kind: 'special_district',
          name: 'Mississippi Valley Public Library District',
          parentKey: null,
        },
        {
          key: 'census:170412',
          kind: 'special_district',
          name: 'Troy Fire Protection District',
          parentKey: 'census:170119',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'il-ottawa-mayor',
          title: 'Ottawa city Mayor',
          jurisdictionKey: 'census:170110',
          districtKey: 'tiger:place:1756926',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-ottawa-clerk',
          title: 'Ottawa city Clerk',
          jurisdictionKey: 'census:170110',
          districtKey: 'tiger:place:1756926',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-ottawa-ward-1',
          title: 'Ottawa city Alderperson, Ward 1',
          jurisdictionKey: 'census:170110',
          districtKey: 'parent_fallback:census:170110:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-chatham-pres',
          title: 'Chatham village President',
          jurisdictionKey: 'census:170111',
          districtKey: 'tiger:place:1712684',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-chatham-trustees',
          title: 'Chatham village Board of Trustees',
          jurisdictionKey: 'census:170111',
          districtKey: 'tiger:place:1712684',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'il-joliet-council',
          title: 'Joliet city Council',
          jurisdictionKey: 'census:170112',
          districtKey: 'tiger:place:1738570',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'il-collinsville-ward-2',
          title: 'Collinsville city Alderperson, Ward 2',
          jurisdictionKey: 'census:170113',
          districtKey: 'parent_fallback:census:170113:ward-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-ball-twp-sup',
          title: 'Ball township Supervisor',
          jurisdictionKey: 'census:170210',
          districtKey: 'tiger:cousub:1716703493',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-ball-twp-hwy',
          title: 'Ball township Highway Commissioner',
          jurisdictionKey: 'census:170210',
          districtKey: 'tiger:cousub:1716703493',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-ball-twp-assessor',
          title: 'Ball township Assessor',
          jurisdictionKey: 'census:170210',
          districtKey: 'tiger:cousub:1716703493',
          officeTypeId: 'county-assessor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-wash-madison-sup',
          title: 'Washington township Supervisor',
          jurisdictionKey: 'census:170211',
          districtKey: 'tiger:cousub:1711979033',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-wash-stclair-sup',
          title: 'Washington township Supervisor',
          jurisdictionKey: 'census:170212',
          districtKey: 'tiger:cousub:1716379033',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-collinsville-cusd-10',
          title: 'Collinsville Community Unit School District 10 Board of Education',
          jurisdictionKey: 'census:170310',
          districtKey: 'tiger:unsd:1710740',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-ball-chatham-cusd-5',
          title: 'Ball Chatham Community Unit School District 5 Board of Education',
          jurisdictionKey: 'census:170311',
          districtKey: 'tiger:unsd:1705130',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-ottawa-esd-141',
          title: 'Ottawa Elementary School District 141 Board of Education',
          jurisdictionKey: 'census:170312',
          districtKey: 'tiger:elsd:1729940',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-swic-522',
          title: 'Southwestern Illinois Community College District 522 Board of Trustees',
          jurisdictionKey: 'census:170313',
          districtKey: 'parent_fallback:census:170313:all',
          officeTypeId: 'community-college-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-collinsville-park',
          title: 'Collinsville Area Recreation Park District Board of Commissioners',
          jurisdictionKey: 'census:170410',
          districtKey: 'parent_fallback:census:170410:all',
          officeTypeId: 'special-district-other',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'il-mv-library',
          title: 'Mississippi Valley Public Library District Board of Trustees',
          jurisdictionKey: 'census:170411',
          districtKey: 'parent_fallback:census:170411:all',
          officeTypeId: 'special-district-other',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-troy-fire',
          title: 'Troy Fire Protection District Board of Trustees',
          jurisdictionKey: 'census:170412',
          districtKey: 'parent_fallback:census:170412:all',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    // Repair 1: leading FOR, Vote For N, and IL short/full term phrasing
    expect(
      resolveOffice(row('FOR City of Ottawa Mayor (Vote For 1) - 4-Yr Term'), localParse),
    ).toBe('il-ottawa-mayor');
    expect(
      resolveOffice(
        row(
          'FOR LIBRARY TRUSTEES FOR MISSISSIPPI VALLEY PUBLIC LIBRARY DISTRICT TO SERVE A FULL 6-YEAR TERM',
        ),
        localParse,
      ),
    ).toBe('il-mv-library');

    // Repair 2: City/Village/Town-of-X word order, plural trustees, at-large, ordinal wards, and township roles
    expect(resolveOffice(row('City of Ottawa Mayor'), localParse)).toBe('il-ottawa-mayor');
    expect(resolveOffice(row('City of Ottawa Clerk'), localParse)).toBe('il-ottawa-clerk');
    expect(resolveOffice(row('City of Ottawa Alderperson, 1st Ward'), localParse)).toBe(
      'il-ottawa-ward-1',
    );
    expect(resolveOffice(row('Village of Chatham President'), localParse)).toBe('il-chatham-pres');
    expect(resolveOffice(row('Village of Chatham Trustees (Vote For 3)'), localParse)).toBe(
      'il-chatham-trustees',
    );
    expect(resolveOffice(row('City of Joliet Council At-Large'), localParse)).toBe(
      'il-joliet-council',
    );
    expect(resolveOffice(row('Alderman Ward 2 City of Collinsville'), localParse)).toBe(
      'il-collinsville-ward-2',
    );
    expect(resolveOffice(row('FOR Supervisor of Ball Township'), localParse)).toBe(
      'il-ball-twp-sup',
    );
    expect(resolveOffice(row('Ball Township Road District Highway Commissioner'), localParse)).toBe(
      'il-ball-twp-hwy',
    );
    expect(resolveOffice(row('Township Assessor - Ball Township'), localParse)).toBe(
      'il-ball-twp-assessor',
    );

    // Repair 3: School district abbreviations (CUSD, ESD, CCD) and special districts (park, library, fire)
    expect(
      resolveOffice(row('Collinsville CUSD #10 Board of Education (Vote For 4)'), localParse),
    ).toBe('il-collinsville-cusd-10');
    expect(
      resolveOffice(
        row('Member of the Board of Education Collinsville CUSD 10 - 2Yr Unexpired Term'),
        localParse,
      ),
    ).toBe('il-collinsville-cusd-10');
    expect(resolveOffice(row('Ball-Chatham CUSD 5 Board of Education'), localParse)).toBe(
      'il-ball-chatham-cusd-5',
    );
    expect(resolveOffice(row('Ottawa ESD 141 Board'), localParse)).toBe('il-ottawa-esd-141');
    expect(resolveOffice(row('Southwestern Illinois CCD 522 Board of Trustees'), localParse)).toBe(
      'il-swic-522',
    );
    expect(
      resolveOffice(row('Collinsville Area Recreation Park District Commissioners'), localParse),
    ).toBe('il-collinsville-park');
    expect(
      resolveOffice(row('Troy FPD Trustees', { jurisdiction_text: 'Madison County' }), localParse),
    ).toBe('il-troy-fire');

    // Repair 4: Namesake county disambiguation & cross-county mismatch refusal
    expect(resolveOffice(row('Washington Township Supervisor'), localParse)).toBeNull();
    expect(
      resolveOffice(
        row('Washington Township Supervisor', { jurisdiction_text: 'Madison County' }),
        localParse,
      ),
    ).toBe('il-wash-madison-sup');
    expect(
      resolveOffice(
        row('Washington Township Supervisor', { jurisdiction_text: 'St. Clair County' }),
        localParse,
      ),
    ).toBe('il-wash-stclair-sup');
    // Refuse a unit whose parent county is Madison when the file comes from Sangamon County.
    expect(
      resolveOffice(row('Troy FPD Trustees', { jurisdiction_text: 'Sangamon County' }), localParse),
    ).toBeNull();
  });

  it('resolves live Clarity and Kane County Illinois municipal, township, school, and special-district title formats', () => {
    const ilLocalParse: ParseContext = {
      state: 'IL',
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
      tracks: [],
      jurisdictions: [
        { key: 'state:IL', kind: 'state', name: 'Illinois', parentKey: null },
        { key: 'census:170043', kind: 'county', name: 'DuPage County', parentKey: null },
        { key: 'census:170089', kind: 'county', name: 'Kane County', parentKey: null },
        { key: 'census:170111', kind: 'county', name: 'McHenry County', parentKey: null },
        { key: 'census:170201', kind: 'county', name: 'Winnebago County', parentKey: null },
        { key: 'census:170091', kind: 'county', name: 'Kankakee County', parentKey: null },
        { key: 'census:171001', kind: 'city', name: 'Addison village', parentKey: 'census:170043' },
        { key: 'census:171002', kind: 'city', name: 'Batavia city', parentKey: 'census:170089' },
        { key: 'census:171003', kind: 'city', name: 'Algonquin village', parentKey: null },
        { key: 'census:171004', kind: 'city', name: 'Loves Park city', parentKey: 'census:170201' },
        { key: 'census:171005', kind: 'city', name: 'Lombard village', parentKey: 'census:170043' },
        { key: 'census:171006', kind: 'city', name: 'Kankakee city', parentKey: 'census:170091' },
        { key: 'census:171007', kind: 'city', name: 'Harvard city', parentKey: 'census:170111' },
        {
          key: 'census:171008',
          kind: 'city',
          name: 'South Beloit city',
          parentKey: 'census:170201',
        },
        {
          key: 'census:171009',
          kind: 'city',
          name: 'Crystal Lake city',
          parentKey: 'census:170111',
        },
        {
          key: 'census:172001',
          kind: 'township',
          name: 'Aurora township',
          parentKey: 'census:170089',
        },
        {
          key: 'census:173001',
          kind: 'school_district',
          name: 'Wauconda Community Unit School District 118',
          parentKey: null,
        },
        {
          key: 'census:173002',
          kind: 'school_district',
          name: 'Central Community Unit School District 4',
          parentKey: 'census:170091',
        },
        {
          key: 'census:173003',
          kind: 'school_district',
          name: 'Durand Community Unit School District 322',
          parentKey: 'census:170201',
        },
        {
          key: 'census:174001',
          kind: 'special_district',
          name: 'Crystal Lake Park District',
          parentKey: 'census:170111',
        },
        {
          key: 'census:174002',
          kind: 'special_district',
          name: 'Elburn and Countryside Fire Protection District',
          parentKey: 'census:170089',
        },
        {
          key: 'census:174003',
          kind: 'special_district',
          name: 'Seward Park District',
          parentKey: 'census:170201',
        },
        {
          key: 'census:174004',
          kind: 'special_district',
          name: 'Addison Public Library District',
          parentKey: 'census:170043',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'il-addison-mayor',
          title: 'Addison village President',
          jurisdictionKey: 'census:171001',
          districtKey: 'tiger:place:1700243',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-addison-trustees',
          title: 'Addison village Board of Trustees',
          jurisdictionKey: 'census:171001',
          districtKey: 'tiger:place:1700243',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'il-batavia-mayor',
          title: 'Batavia city Mayor',
          jurisdictionKey: 'census:171002',
          districtKey: 'tiger:place:1704078',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-batavia-ward-6',
          title: 'Batavia city Alderperson, Ward 6',
          jurisdictionKey: 'census:171002',
          districtKey: 'parent_fallback:census:171002:ward-6',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-algonquin-pres',
          title: 'Algonquin village President',
          jurisdictionKey: 'census:171003',
          districtKey: 'tiger:place:1700685',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-algonquin-trustees',
          title: 'Algonquin village Board of Trustees',
          jurisdictionKey: 'census:171003',
          districtKey: 'tiger:place:1700685',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'il-loves-park-ward-1',
          title: 'Loves Park city Alderperson, Ward 1',
          jurisdictionKey: 'census:171004',
          districtKey: 'parent_fallback:census:171004:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-lombard-dist-2',
          title: 'Lombard village Board of Trustees, District 2',
          jurisdictionKey: 'census:171005',
          districtKey: 'parent_fallback:census:171005:district-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-kankakee-ward-4',
          title: 'Kankakee city Alderperson, Ward 4',
          jurisdictionKey: 'census:171006',
          districtKey: 'parent_fallback:census:171006:ward-4',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-harvard-mayor',
          title: 'Harvard city Mayor',
          jurisdictionKey: 'census:171007',
          districtKey: 'tiger:place:1733331',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-harvard-ward-1',
          title: 'Harvard city Alderperson, Ward 1',
          jurisdictionKey: 'census:171007',
          districtKey: 'parent_fallback:census:171007:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-south-beloit-mayor',
          title: 'South Beloit city Mayor',
          jurisdictionKey: 'census:171008',
          districtKey: 'tiger:place:1770629',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-crystal-lake-council',
          title: 'Crystal Lake city Council',
          jurisdictionKey: 'census:171009',
          districtKey: 'tiger:place:1717887',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'il-aurora-twp-trustees',
          title: 'Aurora township Board of Trustees',
          jurisdictionKey: 'census:172001',
          districtKey: 'tiger:cousub:1708903025',
          officeTypeId: 'township-board',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'il-dupage-regional-school',
          title: 'Regional Board of School Trustees of DuPage County',
          jurisdictionKey: 'census:170043',
          districtKey: 'tiger:county:17043',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-wauconda-118',
          title: 'Wauconda Community Unit School District 118 Board of Education',
          jurisdictionKey: 'census:173001',
          districtKey: 'tiger:unsd:1740860',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-central-cusd-4',
          title: 'Central Community Unit School District 4 Board of Education',
          jurisdictionKey: 'census:173002',
          districtKey: 'tiger:unsd:1709330',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-durand-322',
          title: 'Durand Community Unit School District 322 Board of Education',
          jurisdictionKey: 'census:173003',
          districtKey: 'tiger:unsd:1712840',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-crystal-lake-park',
          title: 'Crystal Lake Park District Board of Commissioners',
          jurisdictionKey: 'census:174001',
          districtKey: 'parent_fallback:census:174001:board',
          officeTypeId: 'special-district-other',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'il-elburn-fire',
          title: 'Elburn and Countryside Fire Protection District Board of Trustees',
          jurisdictionKey: 'census:174002',
          districtKey: 'parent_fallback:census:174002:board',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'il-seward-park',
          title: 'Seward Park District Board of Commissioners',
          jurisdictionKey: 'census:174003',
          districtKey: 'parent_fallback:census:174003:board',
          officeTypeId: 'special-district-other',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'il-addison-library',
          title: 'Addison Public Library District Board of Trustees',
          jurisdictionKey: 'census:174004',
          districtKey: 'parent_fallback:census:174004:board',
          officeTypeId: 'special-district-other',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [],
      officeholders: [],
    };

    // DuPage Clarity formats
    expect(resolveOffice(row('Village of Addison Mayor'), ilLocalParse)).toBe('il-addison-mayor');
    expect(resolveOffice(row('Village of Addison Village Trustee'), ilLocalParse)).toBe(
      'il-addison-trustees',
    );
    expect(resolveOffice(row('Village Of Lombard District 2 Village Trustee'), ilLocalParse)).toBe(
      'il-lombard-dist-2',
    );
    expect(resolveOffice(row('DuPage Regional School Board Trustee'), ilLocalParse)).toBe(
      'il-dupage-regional-school',
    );
    expect(resolveOffice(row('Village of Addison Library Trustee'), ilLocalParse)).toBe(
      'il-addison-library',
    );

    // Kane HTML formats
    expect(resolveOffice(row('CITY OF BATAVIA FOR MAYOR'), ilLocalParse)).toBe('il-batavia-mayor');
    expect(
      resolveOffice(row('CITY OF BATAVIA, WARD 6 FOR ALDERPERSON, WARD 6'), ilLocalParse),
    ).toBe('il-batavia-ward-6');
    expect(
      resolveOffice(row('VILLAGE OF ALGONQUIN FOR TRUSTEE TO SERVE A 4-YEAR TERM'), ilLocalParse),
    ).toBe('il-algonquin-trustees');
    expect(resolveOffice(row('AURORA TOWNSHIP FOR TRUSTEE'), ilLocalParse)).toBe(
      'il-aurora-twp-trustees',
    );
    expect(
      resolveOffice(
        row(
          'ELBURN & COUNTRYSIDE FIRE PROTECTION DISTRICT FOR FIRE TRUSTEES TO SERVE A FULL 6-YEAR TERM',
        ),
        ilLocalParse,
      ),
    ).toBe('il-elburn-fire');

    // McHenry Clarity formats (including OF OF / FOR OF typos)
    expect(resolveOffice(row('FOR  PRESIDENT OF THE VILLAGE OF ALGONQUIN'), ilLocalParse)).toBe(
      'il-algonquin-pres',
    );
    expect(resolveOffice(row('FOR  MAYOR OF OF THE CITY OF HARVARD'), ilLocalParse)).toBe(
      'il-harvard-mayor',
    );
    expect(
      resolveOffice(row('FOR  ALDERPERSON FOR WARD 1 OF THE CITY OF HARVARD'), ilLocalParse),
    ).toBe('il-harvard-ward-1');
    expect(resolveOffice(row('FOR ALDERMAN WARD 1  -  CITY OF HARVARD WARD 1'), ilLocalParse)).toBe(
      'il-harvard-ward-1',
    );
    expect(
      resolveOffice(row('FOR  COUNCIL MEMBER FOR OF THE CITY OF CRYSTAL LAKE'), ilLocalParse),
    ).toBe('il-crystal-lake-council');
    expect(
      resolveOffice(
        row(
          'FOR  MEMBER OF THE BOARD OF EDUCATION FOR WAUCONDA COMMUNITY UNIT SCHOOL DISTRICT #118 -  4-YEAR FULL TERM',
        ),
        ilLocalParse,
      ),
    ).toBe('il-wauconda-118');
    expect(
      resolveOffice(row('FOR  COMMISSIONER FOR CRYSTAL LAKE PARK DISTRICT'), ilLocalParse),
    ).toBe('il-crystal-lake-park');

    // Winnebago 2025 word wards & 2023 compact formats
    expect(resolveOffice(row('ALDERPERSON CITY OF LOVES PARK WARD ONE'), ilLocalParse)).toBe(
      'il-loves-park-ward-1',
    );
    expect(resolveOffice(row('C LOVES PRK WARD 1 ALD'), ilLocalParse)).toBe('il-loves-park-ward-1');
    expect(resolveOffice(row('C SO BELOIT MAYOR'), ilLocalParse)).toBe('il-south-beloit-mayor');
    expect(
      resolveOffice(
        row('PARK COMMISSIONER TO SERVE AN UNEXPIRED 4-YEAR TERM SEWARD PARK'),
        ilLocalParse,
      ),
    ).toBe('il-seward-park');

    // Kankakee formats
    expect(resolveOffice(row('KANKAKEE CITY WARD 4 ALDERPERSON-4YR TERM'), ilLocalParse)).toBe(
      'il-kankakee-ward-4',
    );
    expect(resolveOffice(row('CENTRAL CUSD NO. 4 BOARD MEMBER'), ilLocalParse)).toBe(
      'il-central-cusd-4',
    );

    // Multi-county Regional Board of School Trustees stays unmatched
    expect(
      resolveOffice(
        row(
          'MEMBERS OF THE REGIONAL BOARD OF SCHOOL TRUSTEES - FULL TERM BOONE and WINNEBAGO COUNTY',
        ),
        ilLocalParse,
      ),
    ).toBeNull();
  });

  it('cleans April 2025 percent-sum & clerk certificate titles and disambiguates staggered two-seat wards by vote day', () => {
    const aprilParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:170570', kind: 'county', name: 'Fulton County', parentKey: null },
        { key: 'census:170571', kind: 'city', name: 'Canton city', parentKey: 'census:170570' },
        { key: 'census:171630', kind: 'county', name: 'St. Clair County', parentKey: null },
        {
          key: 'census:171631',
          kind: 'city',
          name: 'Belleville city',
          parentKey: 'census:171630',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'il-canton-mayor',
          title: 'Canton city Mayor',
          jurisdictionKey: 'census:170571',
          districtKey: 'census:170571',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-belleville-ward-1-seat-a',
          title: 'Belleville city Alderperson, Ward 1',
          jurisdictionKey: 'census:171631',
          districtKey: 'parent_fallback:census:171631:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'il-belleville-ward-1-seat-b',
          title: 'Belleville city Alderperson, Ward 1',
          jurisdictionKey: 'census:171631',
          districtKey: 'parent_fallback:census:171631:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'e-belleville-w1-a-2027',
          officeSlug: 'il-belleville-ward-1-seat-a',
          date: '2027-04-06',
          kind: 'general',
          party: null,
        },
        {
          key: 'e-belleville-w1-b-2029',
          officeSlug: 'il-belleville-ward-1-seat-b',
          date: '2029-04-03',
          kind: 'general',
          party: null,
        },
      ],
    };

    expect(
      resolveOffice(
        row('5530 of 24471 = 22.60% CITY OF CANTON FOR MAYOR', {
          jurisdiction_text: 'Fulton County',
          election_date: '2025-04-01',
        }),
        aprilParse,
      ),
    ).toBe('il-canton-mayor');

    // Clerk certificate text embedded before the title is stripped cleanly.
    expect(
      resolveOffice(
        row(
          'I, Jordan Fixtureclerk, County Clerk, do hereby certify these official results. CITY OF CANTON FOR MAYOR',
          {
            jurisdiction_text: 'Fulton County',
            election_date: '2025-04-01',
          },
        ),
        aprilParse,
      ),
    ).toBe('il-canton-mayor');

    // Two staggered 4-year seats of Ward 1: 2029 - 4 = 2025 (seat B), 2027 - 4 = 2023 (seat A).
    expect(
      resolveOfficeWithSeat(
        row('CITY OF BELLEVILLE FOR ALDERMAN WARD 1', {
          jurisdiction_text: 'St. Clair County',
          election_date: '2025-04-01',
        }),
        aprilParse,
      ),
    ).toEqual({ officeSlug: 'il-belleville-ward-1-seat-b', seatLabel: null });

    expect(
      resolveOfficeWithSeat(
        row('CITY OF BELLEVILLE WARD 1 ALDERMAN', {
          jurisdiction_text: 'St. Clair County',
          election_date: '2023-04-04',
        }),
        aprilParse,
      ),
    ).toEqual({ officeSlug: 'il-belleville-ward-1-seat-a', seatLabel: null });
  });
});
