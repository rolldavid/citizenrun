// The court offices South Dakota's courts fixtures run the module on, as data/templates/sd/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function supremeDistrict(n: number): FixtureOffice {
  return {
    templateKey: `supreme-court-district-${String(n)}`,
    officeTypeId: 'state-appellate-judge',
    jurisdictionKind: 'state',
    partisan: false,
    population: null,
    termYears: 8,
    schedule: 'sd_court_supreme_retention',
    trackSet: 'sd_court_retention',
  };
}

/** The Second Supreme Court District's justice, last retained in 2022. */
export const SUPREME_DISTRICT_2: FixtureOffice = supremeDistrict(2);
/** The Third Supreme Court District's justice, last retained in 2022. */
export const SUPREME_DISTRICT_3: FixtureOffice = supremeDistrict(3);
/** The Fifth Supreme Court District's justice, last retained in 2024. */
export const SUPREME_DISTRICT_5: FixtureOffice = supremeDistrict(5);

/**
 * An incumbent justice asking for the retention ballot: the calendar states the deadline for every
 * justice whose retention is due that year, whichever seat it is.
 */
export const INCUMBENT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  termYears: 8,
  schedule: 'sd_court_supreme_retention',
  trackSet: 'sd_court_retention',
};

/** A circuit court judge of the Second Circuit (Lincoln and Minnehaha Counties, SDCL 16-5-1.2). */
export const CIRCUIT_SECOND: FixtureOffice = {
  templateKey: 'circuit-court-2',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  termYears: 8,
  schedule: 'sd_court_circuit',
  trackSet: 'sd_court_circuit',
};
