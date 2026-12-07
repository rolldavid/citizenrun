// The court offices Missouri's courts fixtures run the part on, as data/templates/mo/courts.yaml
// writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The judge of the First Circuit (Clark, Schuyler and Scotland counties): 1980 and every six years. */
export const CIRCUIT_1_JUDGE: FixtureOffice = {
  templateKey: 'circuit-1-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
  schedule: 'mo_court_circuit',
  trackSet: 'mo_court_partisan',
};

/** The judge of the Second Circuit (Adair, Knox and Lewis counties): 1982 and every six years. */
export const CIRCUIT_2_JUDGE: FixtureOffice = {
  ...CIRCUIT_1_JUDGE,
  templateKey: 'circuit-2-judge',
};

/** The judge of the Thirty-sixth Circuit (Butler, Carter and Ripley counties): 1984 and every six years. */
export const CIRCUIT_36_JUDGE: FixtureOffice = {
  ...CIRCUIT_1_JUDGE,
  templateKey: 'circuit-36-judge',
};

/** The associate circuit judge of a county of thirty thousand or fewer people: the 1978 cycle. */
export const ASSOCIATE_JUDGE: FixtureOffice = {
  templateKey: 'associate-circuit-judge-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: true,
  population: null,
  schedule: 'mo_court_associate',
  trackSet: 'mo_court_partisan',
};

/** The St. Charles County associate circuit judge position added in fiscal year 2015: 2016 and every four years. */
export const ST_CHARLES_ASSOCIATE_2015: FixtureOffice = {
  ...ASSOCIATE_JUDGE,
  templateKey: 'associate-circuit-judge-st-charles-2015',
};

/** A judge of the Supreme Court: retention by the voters of the state. */
export const SUPREME_COURT_JUDGE: FixtureOffice = {
  templateKey: 'supreme-court-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'mo_court_retention',
  trackSet: 'mo_court_retention',
};
