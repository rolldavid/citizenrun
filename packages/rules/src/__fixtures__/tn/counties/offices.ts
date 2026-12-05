// The county offices on tn_county_partisan and tn_county_commission the counties family's fixtures
// run the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'tn_county_partisan',
    trackSet: 'tn_county_partisan',
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

function commission(countyGeoid: string): FixtureOffice {
  return {
    ...countyOffice('county-commission-placeholder', 'county-commission', countyGeoid),
    schedule: 'tn_county_commission',
    staggerGroup: null,
  };
}

/** Jefferson County (47089), whose election commission's 2022 schedule the 2022 fixtures reproduce. */
export const JEFFERSON_MAYOR = countyOffice('county-mayor', 'county-executive', '47089');

/**
 * The district attorney general of the 4th Judicial District (Cocke, Grainger, Jefferson and Sevier
 * counties), a statewide entry of the courts fragment on the district's county union that files on
 * the county primary like a county officer; Jefferson County's 2022 schedule lists the office.
 */
export const JEFFERSON_DISTRICT_ATTORNEY: FixtureOffice = {
  templateKey: 'district-attorney-general-4',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  schedule: 'tn_county_partisan',
  trackSet: 'tn_county_partisan',
  termYears: 8,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** Greene County (47059), whose election commission's key dates the 2024 and 2026 fixtures reproduce. */
export const GREENE_MAYOR = countyOffice('county-mayor', 'county-executive', '47059');
export const GREENE_COMMISSION = commission('47059');

/** One office of each county office type of the fragment, in Greene County. */
export const GREENE_OFFICES: readonly FixtureOffice[] = [
  GREENE_MAYOR,
  GREENE_COMMISSION,
  countyOffice('sheriff', 'sheriff', '47059'),
  countyOffice('trustee', 'county-treasurer', '47059'),
  countyOffice('county-clerk', 'county-clerk', '47059'),
  countyOffice('assessor-of-property', 'county-assessor', '47059'),
  countyOffice('register-of-deeds', 'county-row-other', '47059'),
];
