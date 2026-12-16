// The county offices on ks_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Saline County (20169) and Sedgwick County (20173), the counties whose sheets are fixtured. */
const SALINE = '20169';
const SEDGWICK = '20173';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ks_county_partisan',
    trackSet: 'ks_county_partisan',
    termYears: 4,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** A commissioner of the default three-district board: by district, so no stagger group. */
export const SALINE_COMMISSIONER = countyOffice('county-commissioners', 'county-commission', SALINE, null);
export const SEDGWICK_COMMISSIONER = countyOffice(
  'county-commissioners',
  'county-commission',
  SEDGWICK,
  null,
);
export const SALINE_CLERK = countyOffice('county-clerk', 'county-clerk', SALINE, 'A');
export const SALINE_TREASURER = countyOffice('county-treasurer', 'county-treasurer', SALINE, 'A');
export const SALINE_REGISTER = countyOffice('register-of-deeds', 'county-row-other', SALINE, 'A');
export const SALINE_ATTORNEY = countyOffice('county-attorney', 'district-attorney', SALINE, 'A');
export const SALINE_SHERIFF = countyOffice('sheriff', 'sheriff', SALINE, 'A');

/** The county officers elected in 2024 (25-101(a)(10)), one of each office type. */
export const SALINE_2024_OFFICERS: readonly FixtureOffice[] = [
  SALINE_COMMISSIONER,
  SALINE_CLERK,
  SALINE_TREASURER,
  SALINE_REGISTER,
  SALINE_ATTORNEY,
  SALINE_SHERIFF,
];
