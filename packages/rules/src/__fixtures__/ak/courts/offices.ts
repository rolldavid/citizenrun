// The court offices Alaska's courts fixtures run the part on, as data/templates/ak/courts.yaml
// writes them, and the cases every fixture year builds for them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type FixtureContest = RulesFixture['contests'][number];
type FixtureCase = RulesFixture['cases'][number];

/** A justice of the Supreme Court, retained by the voters of every judicial district. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ak_court_retention',
  trackSet: 'ak_court_retention',
};

/** A judge of the Court of Appeals, retained by the voters of every judicial district. */
export const COURT_OF_APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ak_court_retention',
  trackSet: 'ak_court_retention',
};

export const COURT_OFFICES: readonly FixtureOffice[] = [
  SUPREME_COURT_JUSTICE,
  COURT_OF_APPEALS_JUDGE,
];

/** One year's published dates: the general election, the declaration's last day, the withdrawal's. */
export type RetentionYear = {
  readonly year: number;
  readonly general: string;
  readonly closes: string;
  readonly withdrawal: string;
};

/** The retention contest of each court office on the year's general election. */
export function retentionContests(dates: RetentionYear, quote: string): FixtureContest[] {
  return COURT_OFFICES.map((office) => ({
    id: `ak-${String(dates.year)}-${office.templateKey}-retention-contests`,
    office,
    year: dates.year,
    expect: [{ date: dates.general, kind: 'retention', party: null }],
    quote,
  }));
}

/** The sitting judge's declaration for retention, with its withdrawal deadline. */
export function declarationCases(dates: RetentionYear, quote: string): FixtureCase[] {
  return COURT_OFFICES.map((office) => ({
    id: `ak-${String(dates.year)}-${office.templateKey}-declaration-closes`,
    office,
    contest: { date: dates.general, kind: 'retention', party: null },
    expect: [
      { track: 'incumbent', closesOn: dates.closes, withdrawalDeadline: dates.withdrawal },
    ],
    quote,
  }));
}
