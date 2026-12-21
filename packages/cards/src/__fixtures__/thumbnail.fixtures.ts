import type { CandidacyView, FieldMeta, OfficeSummary } from '@citizenrun/shared';
import type {
  DeadlineData,
  IssueSpotlightData,
  NationwideStoryData,
  ResultsData,
  SleeperWinData,
} from '../model/card-data.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { DEADLINE_FIXTURES } from './deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from './headline.fixtures.ts';
import { FIXTURE_OFFICE } from './office.fixtures.ts';
import { POSTER_FIXTURES } from './poster.fixtures.ts';

// CARD-tests: the fixtures of the thumbnails. Every place here is invented: place names start
// with "Fixture", and ZZ is no state.

/** The fixed instant every thumbnail fixture is built at: 9 am on November 15, 2026 in the fixtures' zone. */
export const THUMBNAIL_NOW = new Date('2026-11-15T17:00:00.000Z');

const ZONE = 'America/Los_Angeles';

/** A proof at high confidence, with its link. */
const HIGH_PROOF: FieldMeta = {
  sourceUrl: 'https://elections.wrencounty.example/budget-2026',
  quote: null,
  confidence: 'high',
  checkedAt: '2026-11-09T15:00:00Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** The data of a thumbnail: no holder and no result, which a thumbnail never shows. */
function dataFor(office: OfficeSummary): RunAgainstData {
  return {
    office: { ...office, featuredOfficeholder: null, featuredHolderSince: null },
    featuredPerson: null,
    lastResult: null,
  };
}

/** The office thumbnail: one fixture per state of its figure and its last line. */
export const THUMBNAIL_FIXTURES: Readonly<
  Record<'known' | 'noDeadline' | 'estimate', RunAgainstData>
> = {
  // Every value known: the pay, and the day count with its date.
  known: dataFor({
    ...FIXTURE_OFFICE,
    payKind: 'salary',
    payAnnualCents: 5290000,
    votesToWin: 2100,
    votesEstimated: false,
    filingDeadline: { date: '2026-11-27', time: null, timezone: ZONE },
    filingStatus: 'open',
    headlineIssueId: 'property-taxes',
    fieldMeta: { payAnnualCents: HIGH_PROOF },
  }),
  // No deadline and no election on record: the last line is the place.
  noDeadline: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-2',
    slug: 'fixture-city-council-ward-3',
    title: 'City Council, Ward 3',
    officeTypeId: 'city-council',
    level: 'local',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      id: 'fixture-jurisdiction-2',
      name: 'Fixture Alder',
      kind: 'city',
    },
    payKind: 'salary',
    payAnnualCents: 1840000,
    payAmountCents: 1840000,
    votesToWin: 640,
    votesLow: null,
    votesHigh: null,
    votesEstimated: true,
    nextElection: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    headlineIssueId: 'wages-workers',
    issues: [{ issueId: 'wages-workers', relevance: 3 }],
    fieldMeta: { payAnnualCents: HIGH_PROOF },
  }),
  // Pay not known: the estimated votes to win take the figure, after the estimate word.
  estimate: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-3',
    slug: 'fixture-water-district-board',
    title: 'Water District Board',
    officeTypeId: 'water-district-board',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      id: 'fixture-jurisdiction-3',
      name: 'Fixture Pike Landing',
      kind: 'county',
    },
    payKind: null,
    payAnnualCents: null,
    payAmountCents: null,
    payPeriod: null,
    votesToWin: 2100,
    votesEstimated: true,
    filingDeadline: { date: '2026-11-20', time: null, timezone: ZONE },
    filingStatus: 'open',
    headlineIssueId: 'water-land',
    issues: [{ issueId: 'water-land', relevance: 3 }],
    fieldMeta: {},
  }),
};

/**
 * The thumbnails of the other kinds, each from a fixture of the card it stands for: a poster, a
 * deadline, a title page, a filing's statement and a story's statement. Each is built at the
 * fixtures' instant.
 */
export const KIND_THUMBNAIL_FIXTURES: Readonly<{
  poster: { kind: 'sleeper_win'; data: SleeperWinData } | { kind: 'results'; data: ResultsData };
  deadline: DeadlineData;
  titlePage: { kind: 'issue_spotlight'; data: IssueSpotlightData };
  statement: { office: OfficeSummary; candidacy: CandidacyView };
  storyStatement: NationwideStoryData;
}> = {
  // Nobody ran last time, over the district's outline.
  poster: POSTER_FIXTURES.sleeperUncontested,
  // Twelve days left, with the date filing closes.
  deadline: DEADLINE_FIXTURES.twelveDays,
  // Five offices near the viewer that decide one issue.
  titlePage: { kind: 'issue_spotlight', data: HEADLINE_FIXTURES.spotlightTitle },
  // Someone filed for the fixture office.
  statement: {
    office: HEADLINE_FIXTURES.newFiling.office,
    candidacy: HEADLINE_FIXTURES.newFiling.candidacy,
  },
  // Utility regulators on the ballot in eleven states: a statement that runs on under the drawing.
  storyStatement: HEADLINE_FIXTURES.storyWithFacts,
};
