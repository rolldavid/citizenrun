// The court offices Wyoming's courts fixtures run the part on, as data/templates/wy/courts.yaml
// writes them, and the cases every fixture year builds for them: the three courts whose judges'
// declarations of intent the Secretary of State's calendars date.
import type { FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type FixtureContest = RulesFixture['contests'][number];
type FixtureCase = RulesFixture['cases'][number];

/** A justice of the Supreme Court, retained by the electorate of the whole state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wy_court_retention',
  trackSet: 'wy_court_retention',
};

/** A judge of the district court of the first judicial district, retained by its electorate. */
export const DISTRICT_COURT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wy_court_retention',
  trackSet: 'wy_court_retention',
};

/** A judge of the circuit court of the first judicial district, retained by its electorate. */
export const CIRCUIT_COURT_JUDGE: FixtureOffice = {
  templateKey: 'circuit-court-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wy_court_retention',
  trackSet: 'wy_court_retention',
};

export const COURT_OFFICES: readonly FixtureOffice[] = [
  SUPREME_COURT_JUSTICE,
  DISTRICT_COURT_JUDGE,
  CIRCUIT_COURT_JUDGE,
];

/**
 * One year's published dates: the general election and the declaration window's last day, with
 * its first day only where the calendar follows W.S. 22-2-110(a) (the 2026 calendar; D-962).
 */
export type RetentionYear = {
  readonly year: number;
  readonly general: string;
  readonly opens: string | null;
  readonly closes: string;
};

/** The retention contest of each court office on the year's general election. */
export function retentionContests(dates: RetentionYear, quote: string): FixtureContest[] {
  return COURT_OFFICES.map((office) => ({
    id: `wy-${String(dates.year)}-${office.templateKey}-retention-contests`,
    office,
    year: dates.year,
    expect: [{ date: dates.general, kind: 'retention', party: null }],
    quote,
  }));
}

/** The sitting judge's declaration of intent. */
export function declarationCases(dates: RetentionYear, quote: string): FixtureCase[] {
  const expected: FixtureTrackExpect =
    dates.opens === null
      ? { track: 'incumbent', closesOn: dates.closes }
      : { track: 'incumbent', opensOn: dates.opens, closesOn: dates.closes };
  return COURT_OFFICES.map((office) => ({
    id: `wy-${String(dates.year)}-${office.templateKey}-declaration`,
    office,
    contest: { date: dates.general, kind: 'retention', party: null },
    expect: [expected],
    quote,
  }));
}
