// The judicial offices the courts family's fixtures run the rules on, each a statewide entry of
// data/templates/ar/courts.yaml (on the state, or on a court's county union), with every OfficeRef
// key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function judge(
  templateKey: string,
  officeTypeId: 'state-appellate-judge' | 'trial-judge',
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'ar_court_judicial',
    trackSet: 'ar_court_judicial',
    termYears,
    staggerGroup: 'A',
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** The Chief Justice (Position 1), elected statewide for eight years. */
export const CHIEF_JUSTICE = judge('supreme-court-chief-justice', 'state-appellate-judge', 8);

/** Associate Justices, Positions 3 and 7, elected statewide for eight years. */
export const JUSTICE_POSITION_3 = judge(
  'supreme-court-justice-position-3',
  'state-appellate-judge',
  8,
);
export const JUSTICE_POSITION_7 = judge(
  'supreme-court-justice-position-7',
  'state-appellate-judge',
  8,
);

/** A judge of the Court of Appeals, District 2, elected for eight years on the district's union. */
export const COURT_OF_APPEALS_DISTRICT_2 = judge(
  'court-of-appeals-district-2',
  'state-appellate-judge',
  8,
);

/** A circuit judge of the Sixth Judicial Circuit (Perry and Pulaski), elected for six years. */
export const CIRCUIT_JUDGE_SIXTH = judge('circuit-judge-district-6', 'trial-judge', 6);

/** A state district judge of District 19 (Craighead), elected for four years. */
export const DISTRICT_JUDGE_19 = judge('state-district-judge-district-19', 'trial-judge', 4);
