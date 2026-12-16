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
});
