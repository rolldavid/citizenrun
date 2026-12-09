// The offices on nm_county_partisan the counties family's fixtures run the rules on, with every
// OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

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
    trackSet: 'nm_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Santa Fe County (35049): a five-member board elected by district. */
const SANTA_FE = '35049';
/** Bernalillo County (35001). */
const BERNALILLO = '35001';
/** McKinley County (35031), the eleventh judicial district's second division. */
const MCKINLEY = '35031';

export const SANTA_FE_COMMISSION = countyOffice(
  'county-commission-santa-fe',
  'county-commission',
  'nm_county_commission',
  SANTA_FE,
);
export const SANTA_FE_CLERK = countyOffice('county-clerk', 'county-clerk', 'nm_county_row', SANTA_FE);
export const SANTA_FE_TREASURER = countyOffice(
  'county-treasurer',
  'county-treasurer',
  'nm_county_row',
  SANTA_FE,
);
export const SANTA_FE_ASSESSOR = countyOffice(
  'county-assessor',
  'county-assessor',
  'nm_county_row',
  SANTA_FE,
);
export const SANTA_FE_SHERIFF = countyOffice('sheriff', 'sheriff', 'nm_county_row', SANTA_FE);
export const BERNALILLO_SHERIFF = countyOffice('sheriff', 'sheriff', 'nm_county_row', BERNALILLO);
export const BERNALILLO_CLERK = countyOffice(
  'county-clerk',
  'county-clerk',
  'nm_county_row',
  BERNALILLO,
);

/** The first judicial district's attorney, anchored on Santa Fe County. */
export const FIRST_DISTRICT_ATTORNEY = countyOffice(
  'district-attorney-1',
  'district-attorney',
  'nm_county_district_attorney',
  SANTA_FE,
);
export const MCKINLEY_DISTRICT_ATTORNEY = countyOffice(
  'district-attorney-11-2',
  'district-attorney',
  'nm_county_district_attorney',
  MCKINLEY,
);

/** One office of each county office type of the fragment, in Santa Fe County. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  SANTA_FE_COMMISSION,
  SANTA_FE_CLERK,
  SANTA_FE_TREASURER,
  SANTA_FE_ASSESSOR,
  SANTA_FE_SHERIFF,
];
