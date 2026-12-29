import type { ElectionView, FilingTrack, OfficeSummary } from '@citizenrun/shared';
import type { DeadlineData } from '../model/card-data.ts';
import { FIXTURE_FIVE_DAYS, FIXTURE_OFFICE } from './office.fixtures.ts';

// CARD-tests: the fixtures of the Deadline canvas. Every place and filing rule here is invented:
// place names start with "Fixture", ZZ is no state, and every link is on a reserved test host.

const ZONE = 'America/Los_Angeles';
const CHECKED_AT = '2026-11-09T15:00:00Z';

/** The track whose closing date is the election's deadline: 25 signatures and a $50 fee, at high confidence. */
const TRACK: FilingTrack = {
  id: 'fixture-track-1',
  track: 'nonpartisan',
  opensOn: '2026-10-01',
  openingBasis: null,
  closesOn: '2026-11-27',
  closesTime: null,
  timezone: ZONE,
  petitionOpens: null,
  petitionDue: null,
  feeCents: 5000,
  signatures: 25,
  whereToFile: null,
  basis: 'scraped',
  sourceUrl: 'https://elections.fixture.test/calendar',
  quote: null,
  ruleCitation: null,
  confidence: 'high',
  checkedAt: CHECKED_AT,
  fieldMeta: {},
};

/** The fixture office's next election, whose filing closes twelve days after the fixtures' instant. */
const ELECTION: ElectionView = {
  id: 'fixture-election-1',
  officeId: FIXTURE_OFFICE.id,
  electionDate: '2027-04-06',
  electionDateMeta: null,
  kind: 'general',
  party: null,
  turnoutClass: 'spring_local',
  filingOpens: '2026-10-01',
  filingDeadline: { date: '2026-11-27', time: null, timezone: ZONE },
  petitionDue: null,
  deadlineBasis: 'scraped',
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [TRACK],
  candidatesCount: 0,
};

/** A deadline card whose election closes on `date`, with its headline track closing the same day. */
function closing(
  date: string,
  overrides: {
    time?: string;
    timezone?: string;
    track?: Partial<FilingTrack>;
    office?: Partial<OfficeSummary>;
    election?: Partial<ElectionView>;
    trigger?: DeadlineData['trigger'];
  } = {},
): DeadlineData {
  const timezone = overrides.timezone ?? ZONE;
  const time = overrides.time ?? null;
  return {
    office: { ...FIXTURE_OFFICE, ...overrides.office },
    election: {
      ...ELECTION,
      filingDeadline: { date, time, timezone },
      tracks: [{ ...TRACK, closesOn: date, closesTime: time, timezone, ...overrides.track }],
      ...overrides.election,
    },
    trigger: overrides.trigger ?? 'closing',
    pinned: false,
  };
}

/** The Deadline canvas: one fixture per state of the card. */
export const DEADLINE_FIXTURES: Readonly<
  Record<
    | 'twelveDays'
    | 'fiveDaysFeeUnknown'
    | 'fiveDaysOpeningUnknown'
    | 'closingTime'
    | 'twoLineOffice'
    | 'hundredDays',
    DeadlineData
  >
> = {
  // Twelve days, no closing hour: the arc covers twelve thirtieths of the ring.
  twelveDays: closing('2026-11-27'),
  // Five days and no fee on record: the caption on its coral pill, the fee as not known yet.
  fiveDaysFeeUnknown: closing(FIXTURE_FIVE_DAYS, {
    track: { feeCents: null },
    office: { filingFeeCents: null },
  }),
  // Five days to a closing date whose opening is not known: neutral words, and no pill.
  fiveDaysOpeningUnknown: closing(FIXTURE_FIVE_DAYS, {
    election: { filingOpens: null, filingStatus: 'opens_not_known' },
    track: { opensOn: null },
  }),
  // A sourced closing hour in the office's own zone, which is never converted.
  closingTime: closing('2026-11-27', {
    time: '17:00',
    timezone: 'America/Chicago',
    office: {
      jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, timezone: 'America/Chicago' },
    },
  }),
  // A title that takes both of the office's lines.
  twoLineOffice: closing('2026-11-27', {
    office: {
      title: 'Fixture Regional Water and Sanitation District Board Member',
      officeTypeId: 'water-district-board',
    },
  }),
  // A hundred days out, on a card made when filing opened: the count at its smallest step, the ring full.
  hundredDays: closing('2027-02-23', { trigger: 'opened' }),
};
