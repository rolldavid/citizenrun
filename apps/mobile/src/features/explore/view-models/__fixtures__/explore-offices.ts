// SCR-explore: invented offices for Explore's fixtures and tests. Every office is a "Fixture" office
// of the state ZZ with example.test proofs; nothing here is a real place, office or person. Dates are
// counted from FIXTURE_EXPLORE_NOW. Each office type draws one of the six drawn glyphs (D-410).
import type { FieldMeta, OfficeSummary } from '@citizenrun/shared';

import {
  fixtureOfficeSummary,
  officeSummaryPayUpTo,
  officeSummaryPresident,
} from '@/lib/view-models/__fixtures__/civic';

/** The clock the offices' dates are counted from. */
export const FIXTURE_EXPLORE_NOW = new Date('2026-11-15T17:00:00.000Z');

const CHECKED_AT = '2026-11-09T12:00:00.000Z';
const TIMEZONE = 'America/New_York';

function proof(path: string, quote: string): FieldMeta {
  return {
    sourceUrl: `https://example.test/${path}`,
    quote,
    confidence: 'medium',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`;
}

function jurisdiction(
  n: number,
  name: string,
  kind: OfficeSummary['jurisdiction']['kind'],
): OfficeSummary['jurisdiction'] {
  return {
    id: id(n),
    name,
    kind,
    state: 'ZZ',
    website: `https://example.test/${String(n)}`,
    timezone: TIMEZONE,
  };
}

function district(
  n: number,
  tileId: number,
  name: string,
  level: OfficeSummary['district']['level'],
): OfficeSummary['district'] {
  return { id: id(n), tileId, name, level, geometryQuality: 'exact' };
}

const FIXTURE_COUNTY = jurisdiction(410, 'Fixture County', 'county');
const FIXTURE_CITY = jurisdiction(411, 'Fixture City', 'city');

/** The reference card's office: $52,900 a year, about 2,100 votes to win, filing open 12 more days. */
const TREASURER: OfficeSummary = fixtureOfficeSummary({
  id: id(401),
  slug: 'zz-fixture-county-county-treasurer',
  title: 'Fixture County Treasurer',
  officeTypeId: 'county-treasurer',
  level: 'county',
  jurisdiction: FIXTURE_COUNTY,
  district: district(421, 4001, 'Fixture County', 'county'),
  // A 20 km square in the units of its own box.
  outline: {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [-8_910_000, 4_225_000, -8_890_000, 4_245_000],
  },
  payAnnualCents: 5_290_000,
  payKind: 'salary',
  payAmountCents: 5_290_000,
  payPeriod: 'year',
  impact: 72,
  ease: 64,
  easeConfidence: 'medium',
  opportunity: 68,
  votesToWin: 2_100,
  votesLow: 1_900,
  votesHigh: 2_300,
  votesEstimated: true,
  filingDeadline: { date: '2026-11-27', time: null, timezone: TIMEZONE },
  filingStatus: 'open',
  headlineIssueId: 'property-taxes',
  issues: [{ issueId: 'property-taxes', relevance: 3 }],
  fieldMeta: {
    payAnnualCents: proof('fixture-county/budget', 'The treasurer is paid $52,900 a year.'),
    filingDeadline: proof('fixture-county/elections', 'Filing closes on November 27.'),
  },
});

/** An open seat whose filing closes in 5 days. */
const COUNCIL_WARD_3: OfficeSummary = fixtureOfficeSummary({
  id: id(402),
  slug: 'zz-fixture-city-city-council-ward-3',
  title: 'Fixture City Council, Ward 3',
  officeTypeId: 'city-council',
  level: 'local',
  jurisdiction: FIXTURE_CITY,
  district: district(422, 4002, 'Fixture City Ward 3', 'local'),
  partisan: false,
  bodySize: 7,
  payAnnualCents: 1_200_000,
  payKind: 'stipend',
  payAmountCents: 100_000,
  payPeriod: 'month',
  hoursPerWeek: 10,
  fitsDayJob: 'yes',
  impact: 58,
  ease: 71,
  easeConfidence: 'medium',
  opportunity: 66,
  votesToWin: 850,
  votesLow: 700,
  votesHigh: 1_000,
  votesEstimated: true,
  filingDeadline: { date: '2026-11-20', time: '17:00', timezone: TIMEZONE },
  filingStatus: 'open',
  headlineIssueId: 'rent-housing',
  issues: [{ issueId: 'rent-housing', relevance: 3 }],
  openSeat: 'not_running',
  lastResult: null,
  electoral: null,
  fieldMeta: {
    payAnnualCents: proof('fixture-city/council', 'Council members are paid $1,000 a month.'),
    filingDeadline: proof('fixture-city/elections', 'Filing closes at 5:00 pm on November 20.'),
  },
});

const SCHOOL_BOARD: OfficeSummary = fixtureOfficeSummary({
  id: id(403),
  slug: 'zz-fixture-schools-school-board-seat-2',
  title: 'Fixture School Board, Seat 2',
  officeTypeId: 'school-board',
  level: 'special',
  jurisdiction: jurisdiction(412, 'Fixture School District', 'school_district'),
  district: district(423, 4003, 'Fixture School District', 'special'),
  partisan: false,
  bodySize: 5,
  payAnnualCents: 0,
  payKind: 'none',
  payAmountCents: null,
  payPeriod: null,
  hoursPerWeek: 8,
  fitsDayJob: 'yes',
  impact: 49,
  ease: 55,
  easeConfidence: 'low',
  opportunity: 52,
  votesToWin: 3_400,
  votesLow: 3_000,
  votesHigh: 3_800,
  votesEstimated: true,
  filingDeadline: { date: '2027-01-08', time: null, timezone: TIMEZONE },
  filingStatus: 'not_open_yet',
  headlineIssueId: 'schools',
  issues: [{ issueId: 'schools', relevance: 3 }],
  fieldMeta: {
    payAnnualCents: proof('fixture-schools/board', 'Board members serve without pay.'),
  },
});

/** Paid by the meeting. */
const WATER_BOARD: OfficeSummary = fixtureOfficeSummary({
  id: id(404),
  slug: 'zz-fixture-water-district-board',
  title: 'Fixture Water District Board',
  officeTypeId: 'water-district-board',
  level: 'special',
  jurisdiction: jurisdiction(413, 'Fixture Water District', 'special_district'),
  district: district(424, 4004, 'Fixture Water District', 'special'),
  partisan: false,
  bodySize: 5,
  payAnnualCents: null,
  payKind: 'per_meeting',
  payAmountCents: 15_000,
  payPeriod: 'meeting',
  hoursPerWeek: 4,
  fitsDayJob: 'yes',
  impact: 31,
  ease: 80,
  easeConfidence: 'medium',
  opportunity: 47,
  votesToWin: 420,
  votesLow: 350,
  votesHigh: 500,
  votesEstimated: true,
  filingDeadline: { date: '2027-02-12', time: null, timezone: TIMEZONE },
  filingStatus: 'not_open_yet',
  headlineIssueId: 'water-land',
  issues: [{ issueId: 'water-land', relevance: 3 }],
  fieldMeta: {
    payAmountCents: proof('fixture-water/board', 'Directors are paid $150 for each meeting.'),
  },
});

/** Drawn with the utility commission's glyph, one of the six drawn (D-410). */
const COUNTY_COMMISSION: OfficeSummary = fixtureOfficeSummary({
  id: id(405),
  slug: 'zz-fixture-county-county-commission-district-1',
  title: 'Fixture County Commission, District 1',
  officeTypeId: 'utility-commission',
  level: 'county',
  jurisdiction: FIXTURE_COUNTY,
  district: district(425, 4005, 'Fixture County Commission District 1', 'county'),
  bodySize: 5,
  payAnnualCents: 2_400_000,
  payKind: 'salary',
  payAmountCents: 2_400_000,
  payPeriod: 'year',
  hoursPerWeek: 15,
  fitsDayJob: 'likely',
  impact: 64,
  ease: 42,
  easeConfidence: 'medium',
  opportunity: 55,
  votesToWin: 5_600,
  votesLow: 5_000,
  votesHigh: 6_200,
  votesEstimated: true,
  filingDeadline: { date: '2027-03-05', time: null, timezone: TIMEZONE },
  filingStatus: 'not_open_yet',
  headlineIssueId: 'property-taxes',
  issues: [{ issueId: 'property-taxes', relevance: 2 }],
  fieldMeta: {
    payAnnualCents: proof('fixture-county/commission', 'Commissioners are paid $24,000 a year.'),
  },
});

/** Unpaid. */
const TOWNSHIP_TRUSTEE: OfficeSummary = fixtureOfficeSummary({
  id: id(406),
  slug: 'zz-fixture-township-trustee',
  title: 'Fixture Township Trustee',
  officeTypeId: 'city-council',
  level: 'local',
  jurisdiction: jurisdiction(414, 'Fixture Township', 'township'),
  district: district(426, 4006, 'Fixture Township', 'local'),
  partisan: false,
  bodySize: 3,
  payAnnualCents: 0,
  payKind: 'none',
  payAmountCents: null,
  payPeriod: null,
  hoursPerWeek: 5,
  fitsDayJob: 'yes',
  impact: 22,
  ease: 77,
  easeConfidence: 'low',
  opportunity: 41,
  votesToWin: 260,
  votesLow: 200,
  votesHigh: 320,
  votesEstimated: true,
  filingDeadline: { date: '2027-02-01', time: null, timezone: TIMEZONE },
  filingStatus: 'not_open_yet',
  headlineIssueId: null,
  issues: [],
  fieldMeta: {
    payAnnualCents: proof('fixture-township/trustees', 'Trustees serve without pay.'),
  },
});

/** No next election known. */
const LIBRARY_BOARD: OfficeSummary = fixtureOfficeSummary({
  id: id(407),
  slug: 'zz-fixture-city-library-board',
  title: 'Fixture Library Board',
  officeTypeId: 'school-board',
  level: 'local',
  jurisdiction: FIXTURE_CITY,
  district: district(427, 4007, 'Fixture City', 'local'),
  partisan: false,
  bodySize: 7,
  payAnnualCents: 0,
  payKind: 'none',
  payAmountCents: null,
  payPeriod: null,
  hoursPerWeek: 3,
  fitsDayJob: 'yes',
  impact: 18,
  ease: null,
  easeConfidence: null,
  opportunity: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'no_election',
  headlineIssueId: null,
  issues: [],
  fieldMeta: {
    payAnnualCents: proof('fixture-city/library', 'Library trustees serve without pay.'),
  },
});

/** Pay, votes to win, the deadline, Impact and Ease not known yet. */
export const FIXTURE_UNKNOWN_OFFICE: OfficeSummary = fixtureOfficeSummary({
  id: id(408),
  slug: 'zz-fixture-county-sheriff',
  title: 'Fixture County Sheriff',
  officeTypeId: 'sheriff',
  level: 'county',
  jurisdiction: FIXTURE_COUNTY,
  district: district(428, 4008, 'Fixture County', 'county'),
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  filingFeeCents: null,
  impact: null,
  ease: null,
  easeConfidence: null,
  opportunity: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  fieldMeta: {},
});

/** Eight invented offices, one of each kind Explore's fixtures draw. */
export const FIXTURE_EXPLORE_OFFICES: readonly OfficeSummary[] = [
  TREASURER,
  COUNCIL_WARD_3,
  SCHOOL_BOARD,
  WATER_BOARD,
  COUNTY_COMMISSION,
  TOWNSHIP_TRUSTEE,
  LIBRARY_BOARD,
  FIXTURE_UNKNOWN_OFFICE,
];

/**
 * The depth cases, one per summary fixture of the shared civic fixtures (D-944): a seat whose pay is
 * known only as its maximum, and the President. Kept apart from the eight above, whose count and
 * kinds Explore's tests fix.
 */
export const FIXTURE_EXPLORE_DEPTH_OFFICES: readonly OfficeSummary[] = [
  {
    ...officeSummaryPayUpTo,
    id: id(409),
    slug: 'zz-fixture-county-county-council-district-2',
    title: 'Fixture County Council, District 2',
    jurisdiction: FIXTURE_COUNTY,
    district: district(429, 4009, 'Fixture County Council District 2', 'county'),
    filingDeadline: { date: '2027-01-15', time: null, timezone: TIMEZONE },
    filingStatus: 'not_open_yet',
    fieldMeta: {
      payMaxCents: proof(
        'fixture-county/code-council-pay',
        'A council member may be paid up to $12,000 a year.',
      ),
    },
  },
  {
    ...officeSummaryPresident,
    id: id(430),
    district: { ...officeSummaryPresident.district, id: id(431), tileId: 4010 },
    fieldMeta: {
      payAnnualCents: proof('fixture-federal/pay', 'The President is paid $400,000 a year.'),
    },
  },
];
