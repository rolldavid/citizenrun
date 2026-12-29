// Fixture builders for the route, tenure and candidacy tests. Every value is invented for a test and
// every source address is on the reserved `.example` domain; none describes a real office or person.
import {
  ElectionViewSchema,
  FieldMetaSchema,
  FilingTrackSchema,
  OfficeDetailSchema,
} from '@citizenrun/shared';
import type { ElectionView, FieldMeta, FilingTrack, OfficeDetail } from '@citizenrun/shared';
import type { RouteExtras, RouteOffice } from '../evaluate.ts';

const CHECKED_AT = '2027-03-01T12:00:00.000Z';
const SOURCE = 'https://elections.example/candidate-guide';

/** A proof block with a source and a quote at high confidence. */
export function makeMeta(overrides: Partial<FieldMeta> = {}): FieldMeta {
  return FieldMetaSchema.parse({
    sourceUrl: SOURCE,
    quote: 'Fixture quote.',
    confidence: 'high',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: '2027-03-01',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
    ...overrides,
  });
}

/** A scraped independent track with every date, a fee and where to file, each with its proof. */
export function makeTrack(overrides: Partial<FilingTrack> = {}): FilingTrack {
  return FilingTrackSchema.parse({
    id: '00000000-0000-4000-8000-000000000101',
    track: 'independent',
    opensOn: '2027-05-01',
    openingBasis: null,
    closesOn: '2027-06-01',
    closesTime: null,
    timezone: 'America/New_York',
    petitionOpens: null,
    petitionDue: null,
    feeCents: 5000,
    signatures: null,
    whereToFile: 'County clerk, fixture office',
    basis: 'scraped',
    sourceUrl: SOURCE,
    quote: 'Fixture quote.',
    ruleCitation: null,
    confidence: 'high',
    checkedAt: CHECKED_AT,
    fieldMeta: {
      opensOn: makeMeta(),
      closesOn: makeMeta(),
      feeCents: makeMeta(),
      whereToFile: makeMeta(),
    },
    ...overrides,
  });
}

/** A general election with a sourced date and the tracks given. */
export function makeElection(overrides: Partial<ElectionView> = {}): ElectionView {
  return ElectionViewSchema.parse({
    id: '00000000-0000-4000-8000-000000000201',
    officeId: '00000000-0000-4000-8000-000000000301',
    electionDate: '2027-11-02',
    electionDateMeta: makeMeta(),
    kind: 'general',
    party: null,
    turnoutClass: 'odd_year_general',
    filingOpens: '2027-05-01',
    filingDeadline: { date: '2027-06-01', time: null, timezone: 'America/New_York' },
    petitionDue: null,
    deadlineBasis: 'scraped',
    deadlineConflict: null,
    filingStatus: 'not_open_yet',
    tracks: [makeTrack()],
    candidatesCount: 0,
    ...overrides,
  });
}

/** The office values a route reads: one seat, a sourced qualification and no office-level filing values. */
export function makeOffice(overrides: Partial<RouteOffice> = {}): RouteOffice {
  return {
    seats: 1,
    placeholder: false,
    eligibility: [
      { kind: 'min_age', value: '18', quote: 'Fixture quote.', sourceUrl: SOURCE, confidence: 'high' },
    ],
    whereToFile: null,
    fieldMeta: {},
    ...overrides,
  };
}

/** What a route reads beyond the office page: a declaration form for every line, no stated method. */
export function makeExtras(overrides: Partial<RouteExtras> = {}): RouteExtras {
  return {
    ballotLine: 'independent',
    forms: [{ kind: 'declaration', sourceUrl: SOURCE, ballotLine: null, status: 'link_only' }],
    method: null,
    steps: [],
    financeReports: [],
    ...overrides,
  };
}

type Holder = OfficeDetail['officeholders'][number];

const HOLDERS = OfficeDetailSchema.shape.officeholders.element;

/** A holder with sourced dates and both pointers present. */
export function makeHolder(overrides: Partial<Holder> = {}): Holder {
  return HOLDERS.parse({
    person: {
      id: '00000000-0000-4000-8000-000000000401',
      slug: 'fixture-holder',
      name: 'Fixture Holder',
      party: null,
      partyLabel: { kind: 'unknown', key: null, name: null, lines: [], sourceUrl: null, asOf: null, stale: false, conflict: false },
      photo: null,
      photoCredit: null,
      claimed: false,
      rosterOnly: false,
      retiredAt: null,
      viewer: { following: false },
    },
    partyLabel: { kind: 'nonpartisan', key: null, name: null, lines: [], sourceUrl: null, asOf: null, stale: false, conflict: false },
    seatLabel: null,
    since: '2024-01-01',
    until: null,
    termEnd: '2028-01-01',
    termEndedOn: null,
    fieldMeta: { since: makeMeta(), termEnd: makeMeta() },
    nameProof: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    leaving: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    roles: [],
    recordPointer: { countedVotes: 12, issuesCounted: null },
    fundingPointer: { cycle: 2026 },
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
    ...overrides,
  });
}
