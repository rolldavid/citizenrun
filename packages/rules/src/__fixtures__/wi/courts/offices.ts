// The court offices Wisconsin's courts fixtures run the part on, as data/templates/wi/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the supreme court, voted on statewide. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wi_court_spring',
  trackSet: 'wi_court_spring',
};

/** A judge of the court of appeals for District III (St. Croix County among its counties). */
export const APPEALS_JUDGE_DISTRICT_3: FixtureOffice = {
  templateKey: 'court-of-appeals-judge-district-3',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wi_court_spring',
  trackSet: 'wi_court_spring',
};

/** A judge of the court of appeals for District IV (Clark County among its counties). */
export const APPEALS_JUDGE_DISTRICT_4: FixtureOffice = {
  ...APPEALS_JUDGE_DISTRICT_3,
  templateKey: 'court-of-appeals-judge-district-4',
};

/** A circuit judge of the Clark County circuit. */
export const CLARK_CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'circuit-judge-clark',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wi_court_spring',
  trackSet: 'wi_court_spring',
};

/** A circuit judge of the St. Croix County circuit. */
export const ST_CROIX_CIRCUIT_JUDGE: FixtureOffice = {
  ...CLARK_CIRCUIT_JUDGE,
  templateKey: 'circuit-judge-st-croix',
};

/** A circuit judge of the Milwaukee County circuit, the one county over 750,000. */
export const MILWAUKEE_CIRCUIT_JUDGE: FixtureOffice = {
  ...CLARK_CIRCUIT_JUDGE,
  templateKey: 'circuit-judge-milwaukee',
};
