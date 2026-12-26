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

/** Nothing on record of what an office pays. */
const NO_PAY = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payPeriod: null,
  fieldMeta: {},
} as const;

/** The office thumbnail: one fixture per state of its picture, its date and its figure, over the five levels. */
export const THUMBNAIL_FIXTURES: Readonly<
  Record<
    | 'known'
    | 'noDeadline'
    | 'estimate'
    | 'farDeadline'
    | 'unpaid'
    | 'nothingKnown'
    | 'largeFigure'
    | 'openDrawing'
    | 'openDistrict',
    RunAgainstData
  >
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
  // No deadline and no election on record: no date over the picture.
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
  // Five days left, on the coral pill. Pay not known: the estimated votes to win take the figure.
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
  // Filing closes in years: the month and the year. The type is lent its drawing, so the district stands.
  farDeadline: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-4',
    slug: 'fixture-state-house-41',
    title: 'State House, District 41',
    officeTypeId: 'state-house',
    level: 'state',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      id: 'fixture-jurisdiction-4',
      name: 'Fixture State',
      kind: 'state',
    },
    ...NO_PAY,
    votesToWin: 548,
    votesEstimated: true,
    filingDeadline: { date: '2029-08-27', time: null, timezone: ZONE },
    filingStatus: 'not_open_yet',
    headlineIssueId: 'wages-workers',
    issues: [{ issueId: 'wages-workers', relevance: 3 }],
    outline: POSTER_FIXTURES.sleeperUncontested.data.office.outline,
  }),
  // An unpaid seat under a title and a place that are both too long for their lines.
  unpaid: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-5',
    slug: 'fixture-soil-water-board',
    title: 'Fixture Regional Soil and Water Conservation District Board Supervisor, Seat 12',
    officeTypeId: 'soil-water-conservation-board',
    level: 'special',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      id: 'fixture-jurisdiction-5',
      name: 'Fixture Riverbend Soil and Water Conservation District',
      kind: 'county',
    },
    ...NO_PAY,
    payKind: 'none',
    filingDeadline: { date: '2027-10-26', time: null, timezone: ZONE },
    filingStatus: 'not_open_yet',
    headlineIssueId: 'water-land',
    issues: [{ issueId: 'water-land', relevance: 3 }],
  }),
  // No issue, no date and no figure: the picture, the title and the place alone.
  nothingKnown: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-6',
    slug: 'fixture-school-board-seat-4',
    title: 'School Board, Seat 4',
    officeTypeId: 'school-board',
    level: 'local',
    ...NO_PAY,
    votesToWin: null,
    votesEstimated: null,
    nextElection: null,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    headlineIssueId: null,
    issues: [],
  }),
  // The largest figure an office has: compact, because it does not fit its line in full.
  largeFigure: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-7',
    slug: 'fixture-us-senate',
    title: 'US Senate',
    officeTypeId: 'us-senate',
    level: 'federal',
    jurisdiction: {
      ...FIXTURE_OFFICE.jurisdiction,
      id: 'fixture-jurisdiction-7',
      name: 'Fixture State',
      kind: 'state',
    },
    ...NO_PAY,
    votesToWin: 1248300,
    votesEstimated: true,
    filingDeadline: { date: '2027-03-12', time: null, timezone: ZONE },
    filingStatus: 'not_open_yet',
    headlineIssueId: 'healthcare',
    issues: [{ issueId: 'healthcare', relevance: 3 }],
  }),
  // A seat known to be open, with the longest of the three reasons, under a drawing.
  openDrawing: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-8',
    slug: 'fixture-city-council-ward-5',
    title: 'City Council, Ward 5',
    officeTypeId: 'city-council',
    level: 'local',
    payKind: 'salary',
    payAnnualCents: 1840000,
    filingDeadline: { date: '2026-11-27', time: null, timezone: ZONE },
    filingStatus: 'open',
    headlineIssueId: 'property-taxes',
    openSeat: 'not_running',
    fieldMeta: { payAnnualCents: HIGH_PROOF },
  }),
  // And under the shape of its district.
  openDistrict: dataFor({
    ...FIXTURE_OFFICE,
    id: 'fixture-office-9',
    slug: 'fixture-state-house-42',
    title: 'State House, District 42',
    officeTypeId: 'state-house',
    level: 'state',
    ...NO_PAY,
    votesToWin: 548,
    votesEstimated: true,
    filingDeadline: null,
    filingStatus: 'dates_not_known',
    headlineIssueId: 'wages-workers',
    issues: [{ issueId: 'wages-workers', relevance: 3 }],
    outline: POSTER_FIXTURES.sleeperUncontested.data.office.outline,
    openSeat: 'vacant',
  }),
};

type CandidateData = { office: OfficeSummary; candidacy: CandidacyView };

/** The filing fixture's candidacy under another name, status and photo. */
function candidateOf(
  office: OfficeSummary,
  name: string,
  status: CandidacyView['status'],
  photoUrl: string | null,
): CandidateData {
  const { candidacy } = HEADLINE_FIXTURES.newFiling;
  const { photo } = candidacy.person;
  return {
    office,
    candidacy: {
      ...candidacy,
      status,
      person: {
        ...candidacy.person,
        name,
        photo:
          photoUrl === null
            ? null
            : {
                kind: 'image',
                width: 480,
                height: 600,
                blurhash: null,
                thumb: null,
                poster: null,
                durationMs: null,
                ...photo,
                key: 'fixture-photo',
                url: photoUrl,
              },
      },
    },
  };
}

/** The address of a photo; a test that draws it puts the fixture photo's bytes in its place. */
const FIXTURE_PHOTO = 'https://media.fixture.test/photo.jpg';

/** The candidate thumbnail: a photo, initials in its place, and a status that is no filing. */
export const CANDIDATE_THUMBNAIL_FIXTURES: Readonly<
  Record<'candidatePhoto' | 'candidateInitials' | 'candidateLongName', CandidateData>
> = {
  candidatePhoto: candidateOf(
    THUMBNAIL_FIXTURES.noDeadline.office,
    'Fixture Dana Okafor',
    'filed',
    FIXTURE_PHOTO,
  ),
  candidateInitials: candidateOf(
    THUMBNAIL_FIXTURES.noDeadline.office,
    'Fixture Luis Marrero',
    'on_ballot',
    null,
  ),
  candidateLongName: candidateOf(
    THUMBNAIL_FIXTURES.unpaid.office,
    'Fixture Maria Alejandra de la Cruz Villanueva-Hernandez Junior',
    'committee_registered',
    null,
  ),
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
