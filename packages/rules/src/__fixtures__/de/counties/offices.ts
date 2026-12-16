// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Kent County is 10001, New Castle County 10003 and Sussex County 10005.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const MIDTERM = 'de_county_midterm_year';
const PRESIDENTIAL = 'de_county_presidential_year';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  countyGeoid: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'de_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const NCC_EXECUTIVE = countyOffice(
  'new-castle-county-executive',
  'county-executive',
  PRESIDENTIAL,
  '10003',
);
export const NCC_COUNCIL_PRESIDENT = countyOffice(
  'new-castle-county-council-president',
  'county-commission',
  PRESIDENTIAL,
  '10003',
);
export const NCC_COUNCIL_1 = countyOffice(
  'new-castle-county-council-district-1',
  'county-commission',
  MIDTERM,
  '10003',
);
export const NCC_COUNCIL_7 = countyOffice(
  'new-castle-county-council-district-7',
  'county-commission',
  PRESIDENTIAL,
  '10003',
);
export const NCC_SHERIFF = countyOffice('new-castle-county-sheriff', 'sheriff', MIDTERM, '10003');
export const NCC_RECORDER = countyOffice(
  'new-castle-county-recorder-of-deeds',
  'county-row-other',
  MIDTERM,
  '10003',
);
export const NCC_CLERK_OF_THE_PEACE = countyOffice(
  'new-castle-county-clerk-of-the-peace',
  'county-row-other',
  PRESIDENTIAL,
  '10003',
);
export const KENT_AT_LARGE = countyOffice(
  'kent-county-levy-court-at-large',
  'county-commission',
  MIDTERM,
  '10001',
);
export const KENT_DISTRICT_1 = countyOffice(
  'kent-county-levy-court-district-1',
  'county-commission',
  PRESIDENTIAL,
  '10001',
);
export const KENT_REGISTER_OF_WILLS = countyOffice(
  'kent-county-register-of-wills',
  'county-row-other',
  PRESIDENTIAL,
  '10001',
);
export const SUSSEX_DISTRICT_1 = countyOffice(
  'sussex-county-council-district-1',
  'county-commission',
  PRESIDENTIAL,
  '10005',
);
export const SUSSEX_DISTRICT_4 = countyOffice(
  'sussex-county-council-district-4',
  'county-commission',
  MIDTERM,
  '10005',
);
export const SUSSEX_SHERIFF = countyOffice('sussex-county-sheriff', 'sheriff', MIDTERM, '10005');

/** The offices the fixtures run in the midterm years (2022, 2026). */
export const MIDTERM_OFFICES: readonly FixtureOffice[] = [
  NCC_COUNCIL_1,
  NCC_SHERIFF,
  NCC_RECORDER,
  KENT_AT_LARGE,
  SUSSEX_DISTRICT_4,
  SUSSEX_SHERIFF,
];

/** The offices the fixtures run in the presidential year (2024). */
export const PRESIDENTIAL_OFFICES: readonly FixtureOffice[] = [
  NCC_EXECUTIVE,
  NCC_COUNCIL_PRESIDENT,
  NCC_COUNCIL_7,
  NCC_CLERK_OF_THE_PEACE,
  KENT_DISTRICT_1,
  KENT_REGISTER_OF_WILLS,
  SUSSEX_DISTRICT_1,
];

/** Every county office type of the fragment, each elected on a partisan ballot. */
export const COUNTY_OFFICE_TYPES: readonly string[] = [
  'county-executive',
  'county-commission',
  'sheriff',
  'county-row-other',
];
