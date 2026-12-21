// The school board offices the schools family's fixtures run the rules on, with every OfficeRef key
// the part reads: the general-law five-member board and the seven-member boards of the four New
// Castle County districts, both on the May election and the notice of candidacy.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'school-board',
    jurisdictionKind: 'school_district',
    schedule: 'de_school_board',
    trackSet: 'de_school_board',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const SCHOOL_BOARD = office('school-board');
export const NEW_CASTLE_BOARD = office('new-castle-reorganized-school-board');

/** The offices each calendar's cases run on. */
export const SCHOOL_OFFICES: readonly FixtureOffice[] = [SCHOOL_BOARD, NEW_CASTLE_BOARD];
