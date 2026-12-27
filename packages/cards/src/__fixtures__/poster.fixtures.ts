import type { OfficeSummary, ResultView } from '@citizenrun/shared';
import type { ResultsData, SleeperWinData } from '../model/card-data.ts';
import { FIXTURE_FIVE_DAYS, FIXTURE_OFFICE, FIXTURE_RESULT } from './office.fixtures.ts';

// CARD-tests: the fixtures of the two posters. Every place, person and result here is invented:
// place names start with "Fixture", ZZ is no state, and every link is on a reserved test host.

/** An invented district's outline: a seven-cornered shape on the 1,000-unit box an outline is drawn in. */
const FIXTURE_OUTLINE: NonNullable<OfficeSummary['outline']> = {
  svg: 'M150 90 L610 0 L1000 250 L900 700 L540 1000 L170 870 L0 430 Z',
  bbox: [0, 0, 1000, 1000],
};

/** The fixture office as a poster shows it: data centers as its lead issue, with its district's outline. */
const POSTER_OFFICE: OfficeSummary = {
  ...FIXTURE_OFFICE,
  headlineIssueId: 'data-centers-ai',
  issues: [
    { issueId: 'data-centers-ai', relevance: 3 },
    { issueId: 'property-taxes', relevance: 2 },
  ],
  outline: FIXTURE_OUTLINE,
};

const CANDIDATE = { name: 'Fixture Candidate', party: null, votes: 1108, winner: false };

/** The fixture office's November 2026 result: contested, certified, three candidates. */
const RESULTS_RESULT: ResultView = {
  id: 'fixture-result-3',
  electionDate: '2026-11-03',
  kind: 'general',
  party: null,
  seat: null,
  turnoutClass: 'midterm_general',
  totalVotes: 9800,
  turnoutPct: 23,
  winnerVotes: 4502,
  marginVotes: 312,
  contested: true,
  candidates: [
    { ...CANDIDATE, votes: 4502, winner: true },
    { ...CANDIDATE, votes: 4190 },
    CANDIDATE,
  ],
  certified: true,
  sourceUrl: 'https://elections.fixture.test/results-2026',
  checkedAt: '2026-11-09T15:00:00Z',
  retention: null,
};

function sleeper(
  overrides: {
    sleeper?: SleeperWinData['sleeper'];
    office?: Partial<OfficeSummary>;
    result?: Partial<ResultView>;
  } = {},
): { kind: 'sleeper_win'; data: SleeperWinData } {
  return {
    kind: 'sleeper_win',
    data: {
      office: { ...POSTER_OFFICE, ...overrides.office },
      sleeper: overrides.sleeper ?? 'uncontested',
      result: { ...FIXTURE_RESULT, ...overrides.result },
    },
  };
}

function results(result: Partial<ResultView> = {}): { kind: 'results'; data: ResultsData } {
  return { kind: 'results', data: { office: POSTER_OFFICE, result: { ...RESULTS_RESULT, ...result } } };
}

/** The poster: one fixture per state of the two cards that use it. */
export const POSTER_FIXTURES: Readonly<
  Record<
    | 'sleeperUncontested'
    | 'sleeperClose'
    | 'results'
    | 'resultsUnofficial'
    | 'longOfficeAndDistrict'
    | 'noOutline'
    | 'fiveDays',
    { kind: 'sleeper_win'; data: SleeperWinData } | { kind: 'results'; data: ResultsData }
  >
> = {
  // Nobody ran in 2023: the statement on two lines, the district at its largest.
  sleeperUncontested: sleeper(),
  // Won by 61 of 4,210 votes.
  sleeperClose: sleeper({
    sleeper: 'close',
    result: {
      id: 'fixture-result-4',
      totalVotes: 4210,
      winnerVotes: 2135,
      marginVotes: 61,
      contested: true,
    },
  }),
  // A certified result: no second sentence, turnout and candidates in the tiles.
  results: results(),
  // The same before it is certified: the second sentence says so, and so does the source line.
  resultsUnofficial: results({ certified: false }),
  // A title that takes two lines in the column at its smallest size, and a district name of two lines.
  longOfficeAndDistrict: sleeper({
    office: {
      title: 'Fixture Water District Board Member',
      officeTypeId: 'water-district-board',
      district: {
        ...POSTER_OFFICE.district,
        name: 'Fixture Alder Water District, Zone 4',
        level: 'special',
      },
    },
  }),
  // No outline for the district: the office's drawing stands in its place on a white plate.
  noOutline: sleeper({ office: { outline: null } }),
  // Five days to file: the flag on the poster's days tile.
  fiveDays: sleeper({
    office: { filingDeadline: { date: FIXTURE_FIVE_DAYS, time: null, timezone: 'America/Los_Angeles' } },
  }),
};
