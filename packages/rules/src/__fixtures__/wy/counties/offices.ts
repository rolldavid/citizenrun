// The fixture offices of Wyoming's counties family, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'wy_county_partisan',
    termYears: 4,
    staggerGroup,
    // Laramie County.
    countyGeoid: '56021',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

const officer = (templateKey: string, officeTypeId: string): FixtureOffice =>
  countyOffice(templateKey, officeTypeId, 'wy_county_officers', null);

/** A three-member board's two seats of 1978 and every fourth year (W.S. 18-3-501(a)). */
export const COMMISSION_A = countyOffice(
  'county-commissioners',
  'county-commission',
  'wy_county_commission',
  'A',
);
/** A three-member board's one seat of 1980 and every fourth year (W.S. 18-3-501(a)). */
export const COMMISSION_B = countyOffice(
  'county-commissioners',
  'county-commission',
  'wy_county_commission',
  'B',
);
/** A five-member board, elected in part at every general election (18-3-501(b), 22-2-105). */
export const COMMISSION_FIVE = countyOffice(
  'sheridan-county-commissioners',
  'county-commission',
  'wy_county_commission',
  null,
);

/** The officers of 22-2-105(a)(ii), elected in 1974 and every fourth year. */
export const CLERK = officer('county-clerk', 'county-clerk');
export const TREASURER = officer('county-treasurer', 'county-treasurer');
export const ASSESSOR = officer('county-assessor', 'county-assessor');
export const SHERIFF = officer('sheriff', 'sheriff');
export const CORONER = officer('coroner', 'county-row-other');
export const CLERK_OF_COURT = officer('clerk-of-district-court', 'county-row-other');
export const PROSECUTOR = officer('county-and-prosecuting-attorney', 'district-attorney');
export const DISTRICT_ATTORNEY = officer('district-attorney', 'district-attorney');

/** The offices elected in 2022 and 2026: the board's group A and every officer. */
export const OFFICERS_YEAR: readonly FixtureOffice[] = [
  COMMISSION_A,
  COMMISSION_FIVE,
  CLERK,
  TREASURER,
  ASSESSOR,
  SHERIFF,
  CORONER,
  CLERK_OF_COURT,
  PROSECUTOR,
  DISTRICT_ATTORNEY,
];

/** The offices elected in 2024: the board's group B and the five-member boards. */
export const PRESIDENTIAL_YEAR: readonly FixtureOffice[] = [COMMISSION_B, COMMISSION_FIVE];

/** A case's name: the template key, with the stagger group where the office has one. */
export function caseName(office: FixtureOffice): string {
  const group = office.staggerGroup ?? null;
  return group === null ? office.templateKey : `${office.templateKey}-${group.toLowerCase()}`;
}
