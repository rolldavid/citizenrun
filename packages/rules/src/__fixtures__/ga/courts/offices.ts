// The court offices Georgia's courts fixtures run the part on, as data/templates/ga/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the Supreme Court, elected statewide on the nonpartisan ballot. */
export const SUPREME: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ga_court_nonpartisan',
  trackSet: 'ga_court_nonpartisan',
};

/** A judge of the superior court of the Atlanta Judicial Circuit (Fulton County). */
export const SUPERIOR_ATLANTA: FixtureOffice = {
  templateKey: 'superior-court-judge-atlanta',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ga_court_nonpartisan',
  trackSet: 'ga_court_nonpartisan',
};

/** A judge of the State Court of Fulton County, an office of the county. */
export const STATE_COURT_FULTON: FixtureOffice = {
  templateKey: 'state-court-judge-fulton',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '13121',
  partisan: false,
  population: null,
  schedule: 'ga_court_nonpartisan',
  trackSet: 'ga_court_nonpartisan',
};
