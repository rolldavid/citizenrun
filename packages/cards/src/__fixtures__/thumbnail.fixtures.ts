import type { FieldMeta, OfficeSummary } from '@citizenrun/shared';
import type { RunAgainstData } from '../model/run-against.ts';
import { FIXTURE_OFFICE } from './office.fixtures.ts';

// CARD-tests: the fixtures of the office thumbnail. Every place here is invented: place names start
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
