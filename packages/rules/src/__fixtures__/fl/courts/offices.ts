// The court offices Florida's courts fixtures run the part on, as data/templates/fl/courts.yaml
// writes them, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const COURT = {
  partisan: false,
  termYears: 6,
  staggerGroup: null,
  payAnnualCents: null,
  population: null,
} as const;

/** A justice of the Supreme Court: retention by the voters of the state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  ...COURT,
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  schedule: 'fl_court_retention',
  trackSet: 'fl_court_retention',
};

/** A judge of the District Court of Appeal, First District: retention by the district's voters. */
export const FIRST_DISTRICT_JUDGE: FixtureOffice = {
  ...SUPREME_COURT_JUSTICE,
  templateKey: 'district-court-of-appeal-judge-district-1',
};

/** A circuit judge of the Second Judicial Circuit, which qualifies with the Division of Elections. */
export const SECOND_CIRCUIT_JUDGE: FixtureOffice = {
  ...COURT,
  templateKey: 'circuit-judge-circuit-2',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  schedule: 'fl_court_trial',
  trackSet: 'fl_court_circuit',
};

/** A circuit judge of the Eleventh Judicial Circuit, Miami-Dade County alone. */
export const ELEVENTH_CIRCUIT_JUDGE: FixtureOffice = {
  ...SECOND_CIRCUIT_JUDGE,
  templateKey: 'circuit-judge-circuit-11',
};

/** A county court judge of Leon County (12073), who qualifies with the supervisor of elections. */
export const LEON_COUNTY_JUDGE: FixtureOffice = {
  ...COURT,
  templateKey: 'county-court-judge-leon',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '12073',
  schedule: 'fl_court_trial',
  trackSet: 'fl_court_county',
};

/** A county court judge of Duval County, on its county union of the state's own row. */
export const DUVAL_COUNTY_JUDGE: FixtureOffice = {
  ...LEON_COUNTY_JUDGE,
  templateKey: 'county-court-judge-duval',
  jurisdictionKind: 'state',
  countyGeoid: null,
};
