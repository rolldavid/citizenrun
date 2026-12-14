import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { KY_OFFICE_RULES } from '../ky-common/office-text.ts';
import { kySosParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { resolveOffice } from './contest-map.ts';

/** A county list row: its office text, district and County cell, on the 2026 cycle. */
function row(office: string, district: string | null, county: string) {
  return fixtureFilingRow({
    office_text: office,
    district_text: district,
    jurisdiction_text: county,
    filed_on: '2025-11-05',
    election_date: '2026-05-19',
  });
}

/** One case per rule the county list's offices meet, each as the list writes it. */
const CASES: readonly {
  rule: string;
  office: string;
  district: string | null;
  county: string;
  slug: string;
}[] = [
  {
    rule: 'county-judge-executive',
    office: 'COUNTY JUDGE / EXECUTIVE - ROBERTSON COUNTY JUDGE EXECUTIVE',
    district: null,
    county: 'ROBERTSON',
    slug: 'ky-robertson-county-judge-executive',
  },
  {
    rule: 'county-clerk',
    office: 'COUNTY CLERK',
    district: null,
    county: 'WARREN',
    slug: 'ky-warren-county-clerk',
  },
  {
    rule: 'county-attorney',
    office: 'COUNTY ATTORNEY',
    district: null,
    county: 'FAYETTE',
    slug: 'ky-lexington-fayette-urban-county-fayette-county-attorney',
  },
  {
    rule: 'sheriff',
    office: 'SHERIFF - WARREN COUNTY SHERIFF',
    district: null,
    county: 'WARREN',
    slug: 'ky-warren-county-sheriff',
  },
  {
    rule: 'jailer',
    office: 'JAILER',
    district: null,
    county: 'ADAIR',
    slug: 'ky-adair-county-jailer',
  },
  {
    rule: 'coroner',
    office: 'CORONER',
    district: null,
    county: 'KENTON',
    slug: 'ky-kenton-county-coroner',
  },
  {
    rule: 'property-valuation-administrator',
    office: 'PROPERTY VALUATION ADMINISTRATOR - PVA',
    district: null,
    county: 'PIKE',
    slug: 'ky-pike-county-property-valuation-administrator',
  },
  {
    rule: 'surveyor',
    office: 'SURVEYOR',
    district: null,
    county: 'LAUREL',
    slug: 'ky-laurel-county-surveyor',
  },
  {
    rule: 'circuit-court-clerk',
    office: 'CIRCUIT COURT CLERK - JOHNSON COUNTY UNEXPIRED TERM (unexpired term)',
    district: null,
    county: 'Warren',
    slug: 'ky-warren-county-circuit-court-clerk',
  },
  {
    rule: 'magistrate',
    office: 'MAGISTRATE / JUSTICE OF THE PEACE - MAGISTRATE DISTRICT 2',
    district: 'District 2',
    county: 'WARREN',
    slug: 'ky-warren-county-magistrate',
  },
  {
    rule: 'county-commissioner',
    office: 'COUNTY COMMISSIONER - COUNTY COMMISSIONER 3RD DISTRICT',
    district: 'District 3',
    county: 'PIKE',
    slug: 'ky-pike-county-commissioner-district-3',
  },
  {
    rule: 'mayor',
    office: 'MAYOR',
    district: null,
    county: 'FAYETTE',
    slug: 'ky-lexington-fayette-urban-county-mayor',
  },
  {
    rule: 'city-legislative-body',
    office: 'CITY LEGISLATIVE BODY - JEFFERSONTOWN',
    district: null,
    county: 'JEFFERSON',
    slug: 'ky-jeffersontown-city-city-legislative-body',
  },
  {
    rule: 'school-board-member',
    office: 'SCHOOL BOARD MEMBER - JCPS',
    district: 'District 4',
    county: 'JEFFERSON',
    slug: 'ky-jefferson-county-school-district-board-of-education-member-division-4',
  },
  {
    rule: 'soil-and-water-supervisor',
    office: 'SOIL AND WATER CONSERVATION DISTRICT SUPERVISOR',
    district: null,
    county: 'HENDERSON',
    slug: 'ky-henderson-county-conservation-district-board-of-supervisors',
  },
];

const LOCAL_PLACES = new Set(['county', 'city', 'school', 'conservation']);

describe('the county clerk filings contest map', () => {
  it('has a case for every rule of a county, city, school or district office', () => {
    expect(CASES.map((c) => c.rule)).toEqual(
      KY_OFFICE_RULES.filter((rule) => LOCAL_PLACES.has(rule.place)).map((rule) => rule.id),
    );
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.district, c.county), kySosParseContext)).toBe(c.slug);
    });
  }

  it('contest map: magistrate', () => {
    // A member of the fiscal court: the county's magistrates' county-commission office, whatever
    // the precincts the description names.
    const slug = resolveOffice(
      row('MAGISTRATE / JUSTICE OF THE PEACE - EAST COLUMBIA/OZARK', 'District 2', 'ADAIR'),
      kySosParseContext,
    );
    expect(slug).toBe('ky-adair-county-magistrate');
    const office = kySosParseContext.offices.find((o) => o.slug === slug);
    expect(office?.officeTypeId).toBe('county-commission');
  });

  it('two offices match gives null', () => {
    expect(
      resolveOffice(row('COUNTY COMMISSIONER', null, 'MCCRACKEN'), kySosParseContext),
    ).toBeNull();
    expect(resolveOffice(row('SCHOOL BOARD MEMBER', null, 'BOYLE'), kySosParseContext)).toBeNull();
  });

  it('a row with no county is not placed on a county office', () => {
    expect(
      resolveOffice(
        fixtureFilingRow({ office_text: 'SHERIFF', jurisdiction_text: null }),
        kySosParseContext,
      ),
    ).toBeNull();
  });
});
