// The Division of Elections' Election Dates and Activities Calendars that the courts family's
// fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the builder
// of one election year's contests and filing cases for the court offices.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import {
  DUVAL_COUNTY_JUDGE,
  FIRST_DISTRICT_JUDGE,
  LEON_COUNTY_JUDGE,
  SECOND_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

type FixtureSource = RulesFixture['source'];
type FixtureContest = RulesFixture['contests'][number];
type FixtureCase = RulesFixture['cases'][number];

export const CALENDAR_2022: FixtureSource = {
  title:
    'Florida Division of Elections, Election Dates and Activities Calendar 2022-2023 (updated 06/2022)',
  url: 'https://dos.fl.gov/media/705483/final-2022-2023-calendar-20220607.pdf',
  retrievedOn: '2026-12-15',
  sha256: '0bd41b26233c85162ede668db2f474ce5551945190fc4f82b9557891f8bf3f53',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Florida Division of Elections, Election Dates and Activities Calendar 2024-2025 (updated 04/2024)',
  url: 'https://dos.fl.gov/media/708546/2024-25-election-dates-activities-20240822-rev.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'fa854ae5aafdef3abe932d8e80c00a7956b76f511460aa97557d7a9cf887ef0a',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Florida Division of Elections, Election Dates and Activities Calendar, 2026 Election Cycle',
  url: 'https://dos.fl.gov/media/711204/2026-calendar-20260713.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'b270bd8a473ed4d92f267188d4bec9c3ba826184e52ae2507c42a8077949e01f',
};

/** The dates one calendar publishes for the judicial offices of a year. */
export type JudicialYear = {
  readonly year: number;
  readonly primary: string;
  readonly general: string;
  readonly petitionDue: string;
  readonly opensOn: string;
  readonly closesOn: string;
  /** The calendar's words for the primary and general election days. */
  readonly electionDays: string;
  /** The calendar's words for the petition deadline and the qualifying period. */
  readonly qualifying: string;
};

/** The retention question at the general election. */
function retentionContest(id: string, office: FixtureOffice, y: JudicialYear): FixtureContest {
  return {
    id,
    office,
    year: y.year,
    expect: [{ date: y.general, kind: 'retention', party: null }],
    quote: y.electionDays,
  };
}

/** The nonpartisan primary and the general election of a trial court. */
function trialContests(id: string, office: FixtureOffice, y: JudicialYear): FixtureContest {
  const expect: readonly ContestRef[] = [
    { date: y.primary, kind: 'primary', party: null },
    { date: y.general, kind: 'general', party: null },
  ];
  return { id, office, year: y.year, expect, quote: y.electionDays };
}

/**
 * The nonpartisan qualifying case on the primary and the write-in case on the general election,
 * both in the judicial period with its noon close; the petition deadline only where a petition can
 * stand for the fee.
 */
function trialCases(prefix: string, office: FixtureOffice, y: JudicialYear): FixtureCase[] {
  const period = { opensOn: y.opensOn, closesOn: y.closesOn, closesTime: '12:00' } as const;
  return [
    {
      id: `${prefix}-primary`,
      office,
      contest: { date: y.primary, kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', ...period, petitionDue: y.petitionDue }],
      quote: y.qualifying,
    },
    {
      id: `${prefix}-general`,
      office,
      contest: { date: y.general, kind: 'general', party: null },
      expect: [{ track: 'write_in', ...period, petitionDue: null }],
      quote: y.qualifying,
    },
  ];
}

/** One calendar's fixture: the contests of each court office, and the trial judges' filing cases. */
export function judicialFixture(source: FixtureSource, y: JudicialYear): RulesFixture {
  const p = `fl-${String(y.year)}`;
  return {
    state: 'FL',
    source,
    contests: [
      retentionContest(`${p}-supreme-court-justice-contests`, SUPREME_COURT_JUSTICE, y),
      retentionContest(`${p}-first-district-judge-contests`, FIRST_DISTRICT_JUDGE, y),
      trialContests(`${p}-second-circuit-judge-contests`, SECOND_CIRCUIT_JUDGE, y),
      trialContests(`${p}-leon-county-judge-contests`, LEON_COUNTY_JUDGE, y),
      trialContests(`${p}-duval-county-judge-contests`, DUVAL_COUNTY_JUDGE, y),
    ],
    cases: [
      ...trialCases(`${p}-second-circuit-judge`, SECOND_CIRCUIT_JUDGE, y),
      ...trialCases(`${p}-leon-county-judge`, LEON_COUNTY_JUDGE, y),
      ...trialCases(`${p}-duval-county-judge`, DUVAL_COUNTY_JUDGE, y),
    ],
  };
}
