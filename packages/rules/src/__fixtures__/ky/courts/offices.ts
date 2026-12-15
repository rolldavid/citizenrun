// The court offices Kentucky's courts fixtures run the part on, as data/templates/ky/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: false,
    population: null,
    schedule,
    trackSet: 'ky_court_judicial',
  };
}

/** The circuit judges of the First Judicial Circuit, elected with every circuit judge in 2022. */
export const CIRCUIT_FIRST = office('circuit-judge-circuit-1', 'trial-judge', 'ky_court_circuit');

/** The justice of the Fifth Supreme Court District, elected in 1976 and every eighth year after. */
export const SUPREME_FIFTH = office(
  'supreme-court-justice-district-5',
  'state-appellate-judge',
  'ky_court_supreme',
);

/** The justice of the Third Supreme Court District, elected in 1978 and every eighth year after. */
export const SUPREME_THIRD = office(
  'supreme-court-justice-district-3',
  'state-appellate-judge',
  'ky_court_supreme',
);

/** The district judge of the First Judicial District, elected with every district judge in 2026. */
export const DISTRICT_FIRST = office(
  'district-judge-district-1',
  'trial-judge',
  'ky_court_district',
);
