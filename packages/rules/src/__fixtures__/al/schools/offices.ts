// The Alabama school offices the family's fixtures run the rules on, with every OfficeRef key the
// part reads: Cullman County's board members of districts one and two (01043; elected on the cycles
// of Code of Ala. 1975, § 45-22-100.01(b)), the Cullman County and Bibb County (01007)
// superintendents of education, and State Board of Education members of an odd and two even
// districts.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'school_district',
    schedule: 'al_school_partisan',
    trackSet: 'al_school_county',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

const CULLMAN = '01043';
const BIBB = '01007';

/** Cullman County's board member of district one (West Point): elected in 2024 and every four years. */
export const CULLMAN_BOARD_1 = countyOffice(
  'cullman-county-board-of-education-district-1',
  'school-board',
  CULLMAN,
  4,
);
/** Cullman County's board member of district two (Fairview): elected in 2022, 2026 and every four years. */
export const CULLMAN_BOARD_2 = countyOffice(
  'cullman-county-board-of-education-district-2',
  'school-board',
  CULLMAN,
  4,
);
/** The Cullman County superintendent: elected in 2024 for four years by its local amendment. */
export const CULLMAN_SUPERINTENDENT = countyOffice(
  'cullman-county-superintendent-of-education',
  'school-superintendent',
  CULLMAN,
  4,
);
/** The Bibb County superintendent: on the ballots of 2022 and 2026. */
export const BIBB_SUPERINTENDENT = countyOffice(
  'bibb-county-superintendent-of-education',
  'school-superintendent',
  BIBB,
  null,
);

/** The State Board of Education's member of district `n`: a statewide entry filed with the state. */
export function stateBoard(n: number): FixtureOffice {
  return {
    templateKey: `state-board-of-education-district-${String(n)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'state',
    schedule: 'al_school_partisan',
    trackSet: 'al_school_state',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}
