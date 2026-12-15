// The court offices Oregon's courts fixtures run the module on, as data/templates/or/courts.yaml
// writes them, and the Secretary of State's calendars the fixtures reproduce.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * The Elections Division's calendar, which the Secretary of State publishes at one address and
 * replaces each year; a past year's calendar is read from its Wayback Machine copy (D-955).
 */
export const CALENDAR_URL = 'https://sos.oregon.gov/elections/Documents/current-elections-calendar.pdf';

/** The justices of the Supreme Court, part of whom are elected at every even-year election. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 6,
  schedule: 'or_court_judicial',
  trackSet: 'or_court_judicial',
};

/** The circuit judges of the fourth judicial district (Multnomah County). */
export const CIRCUIT_JUDGE_4: FixtureOffice = {
  templateKey: 'circuit-judge-4',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 6,
  schedule: 'or_court_judicial',
  trackSet: 'or_court_judicial',
};
