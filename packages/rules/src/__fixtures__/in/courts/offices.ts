// The court offices Indiana's courts fixtures run the part on, as data/templates/in/courts.yaml
// writes them. A seat whose election year no calendar names takes, for a contest fixture, the
// fixture cycle of the year the calendar describes (D-942).
import type { RulesFixture } from '../../../types.ts';
import { fixtureDerivedCycle } from '../../../testing/derived-cycle.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The judge of the Adams Circuit Court: nominated at the party primary. */
export const CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'adams-circuit-court',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
  schedule: 'in_court_partisan',
  trackSet: 'in_court_partisan',
};

/** A judge of the Allen Superior Court: elected without party designation. */
export const ALLEN_SUPERIOR_JUDGE: FixtureOffice = {
  templateKey: 'allen-superior-court',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'in_court_nonpartisan',
  trackSet: 'in_court_nonpartisan',
};

/** The judge of the Center Township small claims court of Marion County. */
export const SMALL_CLAIMS_JUDGE: FixtureOffice = {
  templateKey: 'marion-center-township-small-claims-court',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
  schedule: 'in_court_small_claims',
  trackSet: 'in_court_partisan',
};

/** A justice of the Supreme Court: retention by the voters of the state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'in_court_appellate',
  trackSet: 'in_court_retention',
};

/** A judge of the Court of Appeals' Fourth District: retention by the voters of the state. */
export const APPEALS_FOURTH_DISTRICT_JUDGE: FixtureOffice = {
  templateKey: 'court-of-appeals-judge-district-4',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'in_court_appellate',
  trackSet: 'in_court_retention',
};

/** The judge of the Lake Superior Court, Civil Division 1: retention by the voters of the county. */
export const LAKE_SUPERIOR_JUDGE: FixtureOffice = {
  templateKey: 'lake-superior-court-civil-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'in_court_local_retention',
  trackSet: 'in_court_retention',
};

/** The office with the fixture cycle that elects it in `year`, every sixth year. */
export function inYear(office: FixtureOffice, year: number): FixtureOffice {
  return { ...office, derivedCycle: fixtureDerivedCycle(year, 6) };
}
