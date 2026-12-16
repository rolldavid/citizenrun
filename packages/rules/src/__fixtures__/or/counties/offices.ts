// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  trackSet: string,
  partisan: boolean,
  countyGeoid: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet,
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan,
    payAnnualCents: null,
    population: null,
  };
}

const MARION = '41047';
const HARNEY = '41025';

/** Marion County's board of commissioners: part of it is elected at each general election. */
export const COMMISSION = countyOffice(
  'board-of-commissioners',
  'county-commission',
  'or_county_commission',
  'or_county_partisan',
  true,
  MARION,
);
/** Harney County's county court commissioners. */
export const COURT_COMMISSIONERS = countyOffice(
  'county-court-commissioners',
  'county-commission',
  'or_county_commission',
  'or_county_partisan',
  true,
  HARNEY,
);
/** Nominated without a primary when no more than two file (ORS 249.091). */
export const SHERIFF = countyOffice(
  'sheriff',
  'sheriff',
  'or_county_cycle',
  'or_county_nonpartisan',
  false,
  MARION,
);
export const ASSESSOR = countyOffice(
  'county-assessor',
  'county-assessor',
  'or_county_cycle',
  'or_county_nonpartisan',
  false,
  MARION,
);
/** Marion County's district attorney: on the 2022 primary ballot. */
export const DA_MARION = countyOffice(
  'district-attorney',
  'district-attorney',
  'or_county_da',
  'or_county_nonpartisan',
  false,
  MARION,
);
/** Harney County's district attorney: on the 2024 primary ballot. */
export const DA_HARNEY = countyOffice(
  'district-attorney',
  'district-attorney',
  'or_county_da',
  'or_county_nonpartisan',
  false,
  HARNEY,
);
