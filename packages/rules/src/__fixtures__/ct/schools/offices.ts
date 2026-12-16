// The board of education offices the schools family's fixtures run the rules on, with every
// OfficeRef key the part reads: a town's board on the municipal schedule, and Hartford's elected
// members on their charter's cycle.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function board(templateKey: string, schedule: string, termYears: number | null): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'school-board',
    jurisdictionKind: 'school_district',
    schedule,
    trackSet: 'ct_school_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** A town's board of education (the placeholder entry of data/templates/ct/schools.yaml). */
export const TOWN_BOARD = board('town-board-of-education', 'ct_school_municipal', null);
/** Hartford's four elected members (Hartford Charter ch. IX, § 1). */
export const HARTFORD_BOARD = board('hartford-board-of-education', 'ct_school_hartford', null);

/** A fixture case id part for an office: its template key. */
export const caseKey = (o: FixtureOffice): string => o.templateKey;
