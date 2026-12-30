import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { kySosParseContext } from '../ky-sos/__fixtures__/zz-parse-context.fixtures.ts';
import {
  KY_OFFICE_RULES,
  kyDistrictNumber,
  kyOfficeParts,
  kyOfficeRule,
  resolveKyOffice,
} from './office-text.ts';

type Case = {
  readonly rule: string;
  readonly office: string;
  readonly district: string | null;
  readonly county: string | null;
  readonly slug: string;
};

/** One case per rule, each row as a list writes its office, placed on the fixture context. */
const CASES: readonly Case[] = [
  {
    rule: 'governor',
    office: 'Governor',
    district: null,
    county: null,
    slug: 'ky-governor-of-kentucky',
  },
  {
    rule: 'secretary-of-state',
    office: 'Secretary of State',
    district: null,
    county: null,
    slug: 'ky-secretary-of-state-of-kentucky',
  },
  {
    rule: 'attorney-general',
    office: 'Attorney General',
    district: null,
    county: null,
    slug: 'ky-attorney-general-of-kentucky',
  },
  {
    rule: 'auditor-of-public-accounts',
    office: 'Auditor of Public Accounts',
    district: null,
    county: null,
    slug: 'ky-auditor-of-public-accounts-of-kentucky',
  },
  {
    rule: 'state-treasurer',
    office: 'State Treasurer',
    district: null,
    county: null,
    slug: 'ky-state-treasurer-of-kentucky',
  },
  {
    rule: 'commissioner-of-agriculture',
    office: 'Commissioner of Agriculture',
    district: null,
    county: null,
    slug: 'ky-commissioner-of-agriculture-of-kentucky',
  },
  {
    rule: 'commonwealths-attorney',
    office: "Commonwealth's Attorney (unexpired term)",
    district: 'District 18',
    county: null,
    slug: 'ky-kentucky-commonwealth-s-attorney-eighteenth-judicial-circuit',
  },
  {
    rule: 'county-judge-executive',
    office: 'COUNTY JUDGE / EXECUTIVE - WARREN COUNTY JUDGE EXECUTIVE',
    district: null,
    county: 'WARREN',
    slug: 'ky-warren-county-judge-executive',
  },
  {
    rule: 'county-clerk',
    office: 'COUNTY CLERK',
    district: null,
    county: 'ADAIR',
    slug: 'ky-adair-county-clerk',
  },
  {
    rule: 'county-attorney',
    office: 'COUNTY ATTORNEY - COUNTY ATTORNEY',
    district: null,
    county: 'KENTON',
    slug: 'ky-kenton-county-attorney',
  },
  {
    rule: 'sheriff',
    office: 'SHERIFF',
    district: null,
    county: 'JEFFERSON',
    slug: 'ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff',
  },
  {
    rule: 'jailer',
    office: 'JAILER',
    district: null,
    county: 'LAUREL',
    slug: 'ky-laurel-county-jailer',
  },
  {
    rule: 'coroner',
    office: 'CORONER',
    district: null,
    county: 'PIKE',
    slug: 'ky-pike-county-coroner',
  },
  {
    rule: 'property-valuation-administrator',
    office: 'PROPERTY VALUATION ADMINISTRATOR - ROBERTSON COUNTY PVA',
    district: null,
    county: 'ROBERTSON',
    slug: 'ky-robertson-county-property-valuation-administrator',
  },
  {
    rule: 'surveyor',
    office: 'SURVEYOR',
    district: null,
    county: 'KENTON',
    slug: 'ky-kenton-county-surveyor',
  },
  {
    rule: 'circuit-court-clerk',
    office: 'CIRCUIT COURT CLERK - MCCRACKEN CIRCUIT COURT CLERK UNEXPIRED (unexpired term)',
    district: null,
    county: 'MCCRACKEN',
    slug: 'ky-mccracken-county-circuit-court-clerk',
  },
  {
    rule: 'magistrate',
    office: 'MAGISTRATE / JUSTICE OF THE PEACE',
    district: 'District 4',
    county: 'ADAIR',
    slug: 'ky-adair-county-magistrate',
  },
  {
    rule: 'county-commissioner',
    office: 'COUNTY COMMISSIONER - COUNTY COMMISSIONER 2ND DISTRICT',
    district: 'District 2',
    county: 'MCCRACKEN',
    slug: 'ky-mccracken-county-commissioner-district-2',
  },
  {
    rule: 'mayor',
    office: 'MAYOR - JEFFERSONTOWN',
    district: null,
    county: 'JEFFERSON',
    slug: 'ky-jeffersontown-city-mayor',
  },
  {
    rule: 'city-legislative-body',
    office: 'CITY LEGISLATIVE BODY - URBAN COUNTY COUNCIL',
    district: 'District 5',
    county: 'FAYETTE',
    slug: 'ky-lexington-fayette-urban-county-council-member-district-5',
  },
  {
    rule: 'school-board-member',
    office: 'SCHOOL BOARD MEMBER',
    district: 'District 2',
    county: 'BOYLE',
    slug: 'ky-boyle-county-school-district-board-of-education-member-division-2',
  },
  {
    rule: 'soil-and-water-supervisor',
    office: 'SOIL AND WATER CONSERVATION DISTRICT SUPERVISOR',
    district: null,
    county: 'JEFFERSON',
    slug: 'ky-jefferson-county-soil-conservation-district-board-of-supervisors',
  },
];

function place(office: string, district: string | null, county: string | null): string | null {
  return resolveKyOffice(
    fixtureFilingRow({ office_text: office, district_text: district, jurisdiction_text: county }),
    kySosParseContext,
    county,
  );
}

describe('KY_OFFICE_RULES', () => {
  it('has one case below for every rule, in the rules order', () => {
    expect(CASES.map((c) => c.rule)).toEqual(KY_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`office text: ${c.rule}`, () => {
      expect(kyOfficeRule(c.office)?.id).toBe(c.rule);
      expect(place(c.office, c.district, c.county)).toBe(c.slug);
    });
  }

  it('reads the category before the description and without the unexpired mark', () => {
    expect(kyOfficeParts('SCHOOL BOARD MEMBER - JCPS - 5 (unexpired term)')).toEqual({
      category: 'school board member',
      description: 'jcps - 5',
    });
    expect(kyDistrictNumber('District 07')).toBe('7');
    expect(kyDistrictNumber('Division 2')).toBeNull();
  });

  it('places a city office on the independent district or city its description names', () => {
    expect(place('SCHOOL BOARD MEMBER - DANVILLE INDEPENDENT', null, 'BOYLE')).toBe(
      'ky-danville-independent-school-district-board-of-education',
    );
    expect(place('SCHOOL BOARD MEMBER - ANCHORAGE', null, 'JEFFERSON')).toBe(
      'ky-anchorage-independent-school-district-board-of-education',
    );
    expect(place('CITY LEGISLATIVE BODY - KINGSLEY', null, 'JEFFERSON')).toBe(
      'ky-kingsley-city-city-legislative-body',
    );
    expect(place('CITY LEGISLATIVE BODY - URBAN COUNTY COUNCIL AT LARGE', null, 'FAYETTE')).toBe(
      'ky-lexington-fayette-urban-county-council-member-at-large',
    );
  });

  it('keeps a null hint for a constable, whom no rule reads', () => {
    expect(kyOfficeRule('CONSTABLE - CONSTABLE DISTRICT 6')).toBeUndefined();
    expect(place('CONSTABLE - CONSTABLE DISTRICT 6', 'District 6', 'LAUREL')).toBeNull();
  });

  it('keeps a null hint for a city the context does not hold, never the county seat government', () => {
    expect(place('CITY LEGISLATIVE BODY - LYNDON', null, 'JEFFERSON')).toBeNull();
    expect(place('MAYOR', null, 'JEFFERSON')).toBeNull();
  });

  it('two offices match gives null', () => {
    // Kenton County's three commissioners: no district names none of them.
    expect(place('COUNTY COMMISSIONER', null, 'KENTON')).toBeNull();
    // Lexington's council: no district and no at-large word names none of its seats.
    expect(place('CITY LEGISLATIVE BODY - URBAN COUNTY COUNCIL', null, 'FAYETTE')).toBeNull();
  });

  it('resolves all 15 OS-SE-03 truncated/abbreviated KY independent keys plus Fort Thomas, Dawson Springs, and Russell without county fallback', () => {
    const reviewSpecs = [
      {
        key: 'census:105569',
        name: 'Bellevue Indep School District',
        slug: 'ky-bellevue-indep-school-district',
        county: 'CAMPBELL',
        desc: 'BELLEVUE INDEP',
      },
      {
        key: 'census:210387',
        name: 'Campbellsville Independent School',
        slug: 'ky-campbellsville-independent-school',
        county: 'TAYLOR',
        desc: 'CAMPBELLSVILLE IND.',
      },
      {
        key: 'census:105563',
        name: 'Caverna Indep School District',
        slug: 'ky-caverna-indep-school-district',
        county: 'BARREN',
        desc: 'CAVERNA INDEPENDENT',
      },
      {
        key: 'census:188267',
        name: 'Dayton Indep School District',
        slug: 'ky-dayton-indep-school-district',
        county: 'CAMPBELL',
        desc: 'DAYTON IND',
      },
      {
        key: 'census:203220',
        name: 'Fulton Indep School District',
        slug: 'ky-fulton-indep-school-district',
        county: 'FULTON',
        desc: 'FULTON INDEPENDENT',
      },
      {
        key: 'census:179662',
        name: 'Harlan Indep School District',
        slug: 'ky-harlan-indep-school-district',
        county: 'HARLAN',
        desc: 'HARLAN IND SCHOOL',
      },
      {
        key: 'census:210368',
        name: 'Jackson Indep School District',
        slug: 'ky-jackson-indep-school-district',
        county: 'BREATHITT',
        desc: 'JACKSON INDEP',
      },
      {
        key: 'census:179658',
        name: 'Mayfield Indep School District',
        slug: 'ky-mayfield-indep-school-district',
        county: 'GRAVES',
        desc: 'MAYFIELD INDEPENDENT',
      },
      {
        key: 'census:179650',
        name: 'Murray Indep School District',
        slug: 'ky-murray-indep-school-district',
        county: 'CALLOWAY',
        desc: 'MURRAY IND',
      },
      {
        key: 'census:179651',
        name: 'Newport Indep School District',
        slug: 'ky-newport-indep-school-district',
        county: 'CAMPBELL',
        desc: 'NEWPORT INDEP.',
      },
      {
        key: 'census:105576',
        name: 'Russellville Independent School D',
        slug: 'ky-russellville-independent-school-d',
        county: 'LOGAN',
        desc: 'RUSSELLVILLE IND',
      },
      {
        key: 'census:210385',
        name: 'Science Hill Independent School D',
        slug: 'ky-science-hill-independent-school-d',
        county: 'PULASKI',
        desc: 'SCIENCE HILL INDEP',
      },
      {
        key: 'census:105567',
        name: 'Walton-Verona Independent School D',
        slug: 'ky-walton-verona-independent-school-d',
        county: 'BOONE',
        desc: 'WALTON-VERONA IND',
      },
      {
        key: 'census:203221',
        name: 'Williamstown Independent School D',
        slug: 'ky-williamstown-independent-school-d',
        county: 'GRANT',
        desc: 'WILLIAMSTOWN INDEPENDENT',
      },
      {
        key: 'census:179647',
        name: 'Fort Thomas Independent School District',
        slug: 'ky-fort-thomas-independent-school-district',
        county: 'CAMPBELL',
        desc: 'FT. THOMAS IND',
      },
      {
        key: 'census:105566',
        name: 'Dawson Springs Independent School District',
        slug: 'ky-dawson-springs-independent-school-district',
        county: 'HOPKINS',
        desc: 'DAWSON SPRINGS INDEP',
      },
      {
        key: 'census:179659-russell-ind',
        name: 'Russell Independent School District',
        slug: 'ky-russell-independent-school-district',
        county: 'GREENUP',
        desc: 'RUSSELL INDEPENDENT',
      },
    ] as const;

    const jurisdictions = [
      ...kySosParseContext.jurisdictions,
      ...reviewSpecs.map((s) => ({
        key: s.key,
        kind: 'school_district' as const,
        name: s.name,
        parentKey: null,
      })),
      {
        key: 'census:179660',
        kind: 'school_district' as const,
        name: 'Raceland Indep School District',
        parentKey: null,
      },
      {
        key: 'census:999001',
        kind: 'school_district' as const,
        name: 'Campbell County School District',
        parentKey: null,
      },
      {
        key: 'census:999002',
        kind: 'school_district' as const,
        name: 'Greenup County School District',
        parentKey: null,
      },
      {
        key: 'census:999003',
        kind: 'school_district' as const,
        name: 'Russell County School District',
        parentKey: null,
      },
      {
        key: 'census:999004',
        kind: 'school_district' as const,
        name: 'Harlan County School District',
        parentKey: null,
      },
    ];

    const offices = [
      ...kySosParseContext.offices,
      ...reviewSpecs.map((s) => ({
        slug: s.slug,
        title: `${s.name} Board of Education`,
        jurisdictionKey: s.key,
        districtKey: `tiger:unsd:${s.key}`,
        officeTypeId: 'school-board',
        seats: 5,
        placeholder: false,
      })),
      {
        slug: 'ky-raceland-indep-school-district',
        title: 'Raceland Indep School District Board of Education',
        jurisdictionKey: 'census:179660',
        districtKey: 'tiger:unsd:census:179660',
        officeTypeId: 'school-board',
        seats: 5,
        placeholder: false,
      },
      {
        slug: 'ky-campbell-county-school-district-board-of-education-member-division-2',
        title: 'Campbell County School District Board of Education Member, Division 2',
        jurisdictionKey: 'census:999001',
        districtKey: 'parent_fallback:census:999001:division-2',
        officeTypeId: 'school-board',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-greenup-county-school-district-board-of-education-member-division-3',
        title: 'Greenup County School District Board of Education Member, Division 3',
        jurisdictionKey: 'census:999002',
        districtKey: 'parent_fallback:census:999002:division-3',
        officeTypeId: 'school-board',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-russell-county-school-district-board-of-education-member-division-1',
        title: 'Russell County School District Board of Education Member, Division 1',
        jurisdictionKey: 'census:999003',
        districtKey: 'parent_fallback:census:999003:division-1',
        officeTypeId: 'school-board',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ky-harlan-county-school-district-board-of-education-member-division-4',
        title: 'Harlan County School District Board of Education Member, Division 4',
        jurisdictionKey: 'census:999004',
        districtKey: 'parent_fallback:census:999004:division-4',
        officeTypeId: 'school-board',
        seats: 1,
        placeholder: false,
      },
    ];

    const extendedContext = { ...kySosParseContext, jurisdictions, offices };
    const placeExt = (office: string, district: string | null, county: string | null) =>
      resolveKyOffice(
        fixtureFilingRow({
          office_text: office,
          district_text: district,
          jurisdiction_text: county,
        }),
        extendedContext,
        county,
      );

    // Every abbreviated / truncated independent district resolves cleanly (regular + unexpired).
    for (const spec of reviewSpecs) {
      expect(placeExt(`SCHOOL BOARD MEMBER - ${spec.desc}`, null, spec.county)).toBe(spec.slug);
      expect(
        placeExt(`SCHOOL BOARD MEMBER - ${spec.desc} (unexpired term)`, null, spec.county),
      ).toBe(spec.slug);
    }

    // County division filings still resolve to the county board division (not independent).
    expect(placeExt('SCHOOL BOARD MEMBER - HARLAN COUNTY', 'District 4', 'HARLAN')).toBe(
      'ky-harlan-county-school-district-board-of-education-member-division-4',
    );
    expect(placeExt('SCHOOL BOARD MEMBER', 'District 1', 'RUSSELL')).toBe(
      'ky-russell-county-school-district-board-of-education-member-division-1',
    );

    // Ambiguous bare Raceland is held (returns null, NEVER falls back to Greenup County Division 3).
    expect(placeExt('SCHOOL BOARD MEMBER - RACELAND', 'District 3', 'GREENUP')).toBeNull();
    // Explicit Raceland-Worthington resolves to the independent key when confirmed.
    expect(
      placeExt('SCHOOL BOARD MEMBER - RACELAND-WORTHINGTON INDEPENDENT', null, 'GREENUP'),
    ).toBe('ky-raceland-indep-school-district');

    // Unknown explicit independent qualifier NEVER falls back to the county even with a division number!
    expect(
      placeExt('SCHOOL BOARD MEMBER - UNKNOWNVILLE INDEPENDENT', 'District 2', 'CAMPBELL'),
    ).toBeNull();
    expect(
      placeExt(
        'SCHOOL BOARD MEMBER - UNKNOWNVILLE IND. (unexpired term)',
        'District 2',
        'CAMPBELL',
      ),
    ).toBeNull();
  });
});
