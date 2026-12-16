// The school board and superintendent offices that the schools family's fixtures run the rules on,
// with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function schoolOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  schedule: string,
  partisan: boolean,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'school_district',
    schedule,
    trackSet: schedule,
    termYears: 4,
    staggerGroup,
    countyGeoid,
    partisan,
    payAnnualCents: null,
    population: null,
  };
}

/** Miami-Dade's residence area 1 (2020, 2024) and area 2 (2022, 2026). */
export const MIAMI_DADE_DISTRICT_1 = schoolOffice(
  'miami-dade-school-board-district-1',
  'school-board',
  '12086',
  'fl_school_board',
  false,
  null,
);
export const MIAMI_DADE_DISTRICT_2 = schoolOffice(
  'miami-dade-school-board-district-2',
  'school-board',
  '12086',
  'fl_school_board',
  false,
  null,
);

/** A board elected in parts at every even year's elections (Orange County). */
export const ORANGE_BOARD = schoolOffice(
  'orange-school-board',
  'school-board',
  '12095',
  'fl_school_board',
  false,
  null,
);

/** Liberty County's elected superintendent (2020, 2024). */
export const LIBERTY_SUPERINTENDENT = schoolOffice(
  'superintendent-of-schools-b',
  'school-superintendent',
  '12077',
  'fl_school_superintendent',
  true,
  'A',
);

/** One office of each partisan office type the fixtures exercise. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [LIBERTY_SUPERINTENDENT];
