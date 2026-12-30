// Clerk-calendar precedence, multi-track Massachusetts & Maine local election deadlines,
// Natick two-table register parsing, document-body edition ordering, Wrentham/Norton/Truro
// field guards, and pre-discovery board-omission checks (CR-53).
//
// Core invariants:
// 1. For each municipality and office track, the clerk's explicit published calendar takes
//    precedence over Part 9 derived estimates (preserving estimates as discovery prompts only).
// 2. Times are in America/New_York; missing times remain null (never invented).
// 3. Exclusive deadlines (South Bristol, ME "before January 8") NEVER become inclusive;
//    month-only dates (`2027-03`, `2030-03`) NEVER fabricate a calendar day.
// 4. Natick's three election tracks (townwide, town_meeting_incumbent, town_meeting_new) stay
//    strictly independent; Planning Board Associate Member (`natick-planning-board-associate`)
//    is NEVER collapsed into the 5-member Planning Board.
// 5. Never mark `certified` simply because a Certified cell is nonempty: check withdrawal wording
//    BEFORE parsing a date, and quarantine impossible retrograde dates (e.g., `2026-01-06` after
//    `2026-12-02` pull) and out-of-range years (`3/30/3036`, `3/16/2016`).
// 6. Order clerk report editions by internal printed report date + SHA-256 digest, NEVER by
//    URL suffix, DocumentCenter ID, or download timestamp.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';

export const CLERK_CALENDAR_TIMEZONE = 'America/New_York';

export type ClerkTrackKind =
  'townwide' | 'town_meeting_incumbent' | 'town_meeting_new' | 'caucus' | 'regional_school';

export type ClerkCalendarEventKind =
  | 'election'
  | 'preliminary_election'
  | 'papers_available'
  | 'last_obtain'
  | 'submit_papers'
  | 'incumbent_notice_of_intent'
  | 'registrars_file_certified'
  | 'withdraw_or_object'
  | 'caucus'
  | 'annual_meeting'
  | 'term_through';

export type ClerkCalendarDatePrecision =
  'exact_datetime' | 'exact_date' | 'strictly_before_date' | 'month_only';

export type ClerkCalendarEvent = {
  readonly state: 'MA' | 'ME';
  readonly town: string;
  readonly censusKey: string;
  readonly track: ClerkTrackKind;
  readonly event: ClerkCalendarEventKind;
  readonly dateLocal: string;
  readonly precision: ClerkCalendarDatePrecision;
  readonly timezone: 'America/New_York';
  readonly part9Estimate: string | null;
  readonly daysVsPart9: number | null;
  readonly weekdayConflict: string | null;
  readonly sourceUrl: string;
  readonly note?: string;
};

/**
 * Verified 2027 clerk-published calendar events across the 7 Massachusetts communities with
 * 11 explicit differences from Part 9 projections, plus South Bristol, Maine's exclusive deadline
 * and Natick's three distinct tracks (CR-53).
 */
export const MA_ME_2027_CLERK_CALENDARS: readonly ClerkCalendarEvent[] = Object.freeze([
  // --- Natick, MA (3 tracks: townwide, town_meeting_incumbent, town_meeting_new) ---
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'election',
    dateLocal: '2027-03-30',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-03-30',
    daysVsPart9: 0,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'papers_available',
    dateLocal: '2026-11-30',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-01-05T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-02-09',
    daysVsPart9: -35,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
    note: '25-signature townwide route; 35 days earlier than Part 9 projection',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'registrars_file_certified',
    dateLocal: '2027-01-19T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'withdraw_or_object',
    dateLocal: '2027-01-21T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-02-25',
    daysVsPart9: -35,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'townwide',
    event: 'preliminary_election',
    dateLocal: '2027-02-23',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
    note: 'Conditional townwide preliminary election',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'town_meeting_incumbent',
    event: 'incumbent_notice_of_intent',
    dateLocal: '2027-01-26T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
    note: 'Returning Town Meeting member written notice of intent',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'town_meeting_incumbent',
    event: 'withdraw_or_object',
    dateLocal: '2027-02-25T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'town_meeting_new',
    event: 'submit_papers',
    dateLocal: '2027-02-09T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
    note: '10 precinct signatures for new Town Meeting candidate',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'town_meeting_new',
    event: 'registrars_file_certified',
    dateLocal: '2027-02-23T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  {
    state: 'MA',
    town: 'Natick',
    censusKey: 'census:166526',
    track: 'town_meeting_new',
    event: 'withdraw_or_object',
    dateLocal: '2027-02-25T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://natickma.gov/DocumentCenter/View/17967/Political-Calendar-2027',
  },
  // --- Orange, MA ---
  {
    state: 'MA',
    town: 'Orange',
    censusKey: 'census:166497',
    track: 'townwide',
    event: 'last_obtain',
    dateLocal: '2027-01-07T16:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl:
      'https://townoforange.org/AlertCenter.aspx?AID=Nomination-Papers-for-March-Annual-Town--148',
  },
  {
    state: 'MA',
    town: 'Orange',
    censusKey: 'census:166497',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-01-12T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-01-11',
    daysVsPart9: 1,
    weekdayConflict: null,
    sourceUrl:
      'https://townoforange.org/AlertCenter.aspx?AID=Nomination-Papers-for-March-Annual-Town--148',
    note: 'Specific dated alert overrides generic undecided paragraph',
  },
  // --- Bedford, MA ---
  {
    state: 'MA',
    town: 'Bedford',
    censusKey: 'census:183905',
    track: 'townwide',
    event: 'papers_available',
    dateLocal: '2027-01-04',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://www.bedfordma.gov/1051/Elections-How-to-Run-for-Town-Office',
  },
  {
    state: 'MA',
    town: 'Bedford',
    censusKey: 'census:183905',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-01-22T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-01-23',
    daysVsPart9: -1,
    weekdayConflict: null,
    sourceUrl: 'https://www.bedfordma.gov/1051/Elections-How-to-Run-for-Town-Office',
  },
  {
    state: 'MA',
    town: 'Bedford',
    censusKey: 'census:183905',
    track: 'townwide',
    event: 'withdraw_or_object',
    dateLocal: '2027-02-09T16:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-02-08',
    daysVsPart9: 1,
    weekdayConflict: null,
    sourceUrl: 'https://www.bedfordma.gov/1051/Elections-How-to-Run-for-Town-Office',
  },
  {
    state: 'MA',
    town: 'Bedford',
    censusKey: 'census:183905',
    track: 'caucus',
    event: 'caucus',
    dateLocal: '2027-01-12',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://www.bedfordma.gov/1051/Elections-How-to-Run-for-Town-Office',
    note: 'Independent caucus track; up to 2 nominees per opening requiring acceptance; time TBD',
  },
  // --- Wrentham, MA ---
  {
    state: 'MA',
    town: 'Wrentham',
    censusKey: 'census:166552',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-02-12',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-02-15',
    daysVsPart9: -3,
    weekdayConflict: null,
    sourceUrl: 'https://www.wrentham.gov/CivicAlerts.aspx?AID=594',
  },
  // --- Norton, MA ---
  {
    state: 'MA',
    town: 'Norton',
    censusKey: 'census:166485',
    track: 'townwide',
    event: 'papers_available',
    dateLocal: '2027-01-04',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: 'Packet prints "Tuesday, January 4, 2027" but 2027-01-04 is Monday',
    sourceUrl:
      'https://nortonma.gov/DocumentCenter/View/2491/2027-Annual-Town-Election-Candidate-Packet-',
  },
  {
    state: 'MA',
    town: 'Norton',
    censusKey: 'census:166485',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-02-19T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-02-20',
    daysVsPart9: -1,
    weekdayConflict: null,
    sourceUrl:
      'https://nortonma.gov/DocumentCenter/View/2491/2027-Annual-Town-Election-Candidate-Packet-',
  },
  {
    state: 'MA',
    town: 'Norton',
    censusKey: 'census:166485',
    track: 'townwide',
    event: 'withdraw_or_object',
    dateLocal: '2027-03-09T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-03-08',
    daysVsPart9: 1,
    weekdayConflict: null,
    sourceUrl:
      'https://nortonma.gov/DocumentCenter/View/2491/2027-Annual-Town-Election-Candidate-Packet-',
  },
  // --- Carver, MA ---
  {
    state: 'MA',
    town: 'Carver',
    censusKey: 'census:128150',
    track: 'townwide',
    event: 'last_obtain',
    dateLocal: '2027-03-03T17:00',
    precision: 'exact_datetime',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://www.carverma.gov/CivicAlerts.aspx?AID=41',
  },
  {
    state: 'MA',
    town: 'Carver',
    censusKey: 'census:128150',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-03-05',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-03-06',
    daysVsPart9: -1,
    weekdayConflict: null,
    sourceUrl: 'https://www.carverma.gov/CivicAlerts.aspx?AID=41',
  },
  {
    state: 'MA',
    town: 'Carver',
    censusKey: 'census:128150',
    track: 'townwide',
    event: 'withdraw_or_object',
    dateLocal: '2027-03-23',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-03-22',
    daysVsPart9: 1,
    weekdayConflict: null,
    sourceUrl: 'https://www.carverma.gov/CivicAlerts.aspx?AID=41',
  },
  // --- Chatham, MA ---
  {
    state: 'MA',
    town: 'Chatham',
    censusKey: 'census:106024',
    track: 'townwide',
    event: 'election',
    dateLocal: '2027-05-06',
    precision: 'exact_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: '2027-05-13',
    daysVsPart9: -7,
    weekdayConflict: null,
    sourceUrl: 'https://www.chatham-ma.gov/CivicAlerts.aspx?AID=577',
    note: 'Election moved 1 week earlier; reacquire filing dates',
  },
  // --- South Bristol, ME (exclusive deadline before Jan 8; month-only March terms) ---
  {
    state: 'ME',
    town: 'South Bristol',
    censusKey: 'census:128019',
    track: 'townwide',
    event: 'submit_papers',
    dateLocal: '2027-01-08',
    precision: 'strictly_before_date',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://sbristolme.gov/2026/11/12/nominations-papers-coming-soon/',
    note: 'Strictly BEFORE January 8, 2027 (never inclusive of Jan 8)',
  },
  {
    state: 'ME',
    town: 'South Bristol',
    censusKey: 'census:128019',
    track: 'townwide',
    event: 'annual_meeting',
    dateLocal: '2027-03',
    precision: 'month_only',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://sbristolme.gov/2026/11/12/nominations-papers-coming-soon/',
    note: 'Swearing-in month only; never invent a calendar day in March',
  },
  {
    state: 'ME',
    town: 'South Bristol',
    censusKey: 'census:128019',
    track: 'townwide',
    event: 'term_through',
    dateLocal: '2030-03',
    precision: 'month_only',
    timezone: CLERK_CALENDAR_TIMEZONE,
    part9Estimate: null,
    daysVsPart9: null,
    weekdayConflict: null,
    sourceUrl: 'https://sbristolme.gov/2026/11/12/nominations-papers-coming-soon/',
  },
]);

/**
 * Resolves the authoritative deadline for `(state, town, track, event)`, preferring the clerk's
 * explicit published event over any derived Part 9 forecast.
 */
export function resolveClerkTrackDeadline(input: {
  readonly state: 'MA' | 'ME';
  readonly town: string;
  readonly track: ClerkTrackKind;
  readonly event: ClerkCalendarEventKind;
  readonly fallbackDerivedDate?: string | null;
}): {
  readonly source: 'clerk_published' | 'derived_forecast' | 'unknown';
  readonly dateLocal: string | null;
  readonly precision: ClerkCalendarDatePrecision | null;
  readonly exclusive: boolean;
  readonly weekdayConflict: string | null;
  readonly supersededEstimate: string | null;
} {
  const normTown = input.town.trim().toLowerCase();
  const match = MA_ME_2027_CLERK_CALENDARS.find(
    (e) =>
      e.state === input.state &&
      e.town.toLowerCase() === normTown &&
      e.track === input.track &&
      e.event === input.event,
  );
  if (match !== undefined) {
    return {
      source: 'clerk_published',
      dateLocal: match.dateLocal,
      precision: match.precision,
      exclusive: match.precision === 'strictly_before_date',
      weekdayConflict: match.weekdayConflict,
      supersededEstimate: match.part9Estimate,
    };
  }
  if (input.fallbackDerivedDate !== undefined && input.fallbackDerivedDate !== null) {
    return {
      source: 'derived_forecast',
      dateLocal: input.fallbackDerivedDate,
      precision: 'exact_date',
      exclusive: false,
      weekdayConflict: null,
      supersededEstimate: null,
    };
  }
  return {
    source: 'unknown',
    dateLocal: null,
    precision: null,
    exclusive: false,
    weekdayConflict: null,
    supersededEstimate: null,
  };
}

/** Checks whether a submission date satisfies an exclusive (`strictly_before_date`) or inclusive deadline. */
export function isBeforeClerkDeadline(
  submissionDateIso: string,
  deadline: { readonly dateLocal: string; readonly exclusive: boolean },
): boolean {
  const cutoffDate = deadline.dateLocal.slice(0, 10);
  return deadline.exclusive ? submissionDateIso < cutoffDate : submissionDateIso <= cutoffDate;
}

/** Detects printed weekday-vs-calendar mismatches such as Norton's `"Tuesday, January 4, 2027"`. */
export function detectPrintedWeekdayConflict(
  printedWeekday: string,
  isoDate: string,
): string | null {
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const expectedIdx = weekdays.indexOf(printedWeekday.trim().toLowerCase());
  if (expectedIdx < 0) return null;
  const dt = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  const actualIdx = dt.getUTCDay();
  if (actualIdx === expectedIdx) return null;
  return `printed "${printedWeekday}" conflicts with calendar ${weekdays[actualIdx] ?? 'unknown'} for ${isoDate}`;
}

// --- Natick Two-Table Register & Quarantine Guards -------------------------------------------

export type NatickRegisterStatus =
  'pulled' | 'certified' | 'withdrawn' | 'hold_impossible_date' | 'hold_bad_year';

export type NatickRegisterRow = {
  readonly office: string;
  readonly officeKey: string;
  readonly seatsUp: number | null;
  readonly termYears: number | null;
  readonly candidateName: string;
  readonly drawnDate: string | null;
  readonly status: NatickRegisterStatus;
  readonly printedActionDate: string | null;
  readonly quarantineReason: string | null;
};

function clean(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/gu, ' ').trim();
}

function parseClerkMdyOrIso(raw: string): {
  readonly iso: string | null;
  readonly year: number | null;
} {
  const s = clean(raw);
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso !== null) {
    return { iso: iso[0], year: Number(iso[1]) };
  }
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u.exec(s);
  if (mdy !== null) {
    const rawYear = Number(mdy[3]);
    const year = mdy[3]?.length === 2 ? 2000 + rawYear : rawYear;
    const m = String(Number(mdy[1])).padStart(2, '0');
    const d = String(Number(mdy[2])).padStart(2, '0');
    return { iso: `${String(year)}-${m}-${d}`, year };
  }
  return { iso: null, year: null };
}

function canonicalNatickOfficeKey(office: string): string {
  const lower = clean(office).toLowerCase();
  if (lower.includes('planning') && lower.includes('associat')) {
    return 'natick-planning-board-associate';
  }
  if (lower.includes('planning')) {
    return 'natick-planning-board';
  }
  return `natick-${lower.replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')}`;
}

/**
 * Parses Natick's two-table election register (or Truro-style tracking rows):
 * - Keeps `Planning Board Associate Member` (`natick-planning-board-associate`) strictly separate
 *   from `Planning Board` even when the same candidate pulls papers for both;
 * - Checks withdrawal wording BEFORE parsing a certified date (`Withdrawn 12/14/2026` -> `withdrawn`);
 * - Quarantines impossible retrograde certification dates (`printedActionDate < drawnDate`, e.g.,
 *   `2026-01-06` after `2026-12-02` pull) while keeping the pull evidence;
 * - Quarantines out-of-range year tokens (e.g., Truro `3/30/3036`, `3/16/2016`).
 */
export function parseNatickRegisterRows(input: {
  readonly electionYear: number;
  readonly openings: readonly {
    readonly office: string;
    readonly seatsUp: number;
    readonly termYears: number;
  }[];
  readonly rows: readonly {
    readonly office: string;
    readonly candidateName: string;
    readonly drawnCell: string;
    readonly certifiedOrActionCell: string;
  }[];
}): readonly NatickRegisterRow[] {
  const openingsByKey = new Map(input.openings.map((o) => [canonicalNatickOfficeKey(o.office), o]));
  const out: NatickRegisterRow[] = [];

  for (const row of input.rows) {
    const name = clean(row.candidateName);
    if (name === '' || looksPersonal(name)) continue;

    const officeKey = canonicalNatickOfficeKey(row.office);
    const opening = openingsByKey.get(officeKey);
    const drawn = parseClerkMdyOrIso(row.drawnCell);
    const actionRaw = clean(row.certifiedOrActionCell);
    const action = parseClerkMdyOrIso(actionRaw);

    // Check anomalous year tokens first (e.g., Truro 3036 or 2016 in a 2026/2027 cycle).
    const minValidYear = input.electionYear - 1;
    const maxValidYear = input.electionYear;
    if (
      (drawn.year !== null && (drawn.year < minValidYear || drawn.year > maxValidYear)) ||
      (action.year !== null && (action.year < minValidYear || action.year > maxValidYear))
    ) {
      out.push({
        office: clean(row.office),
        officeKey,
        seatsUp: opening?.seatsUp ?? null,
        termYears: opening?.termYears ?? null,
        candidateName: name,
        drawnDate:
          drawn.year !== null && drawn.year >= minValidYear && drawn.year <= maxValidYear
            ? drawn.iso
            : null,
        status: 'hold_bad_year',
        printedActionDate: action.iso ?? (actionRaw !== '' ? actionRaw : null),
        quarantineReason: `anomalous_year_outside_${String(minValidYear)}_${String(maxValidYear)}`,
      });
      continue;
    }

    // Match withdrawal language BEFORE treating a nonempty Certified cell as certification!
    if (/\bwithdraw(?:n|al)?\b/iu.test(actionRaw)) {
      out.push({
        office: clean(row.office),
        officeKey,
        seatsUp: opening?.seatsUp ?? null,
        termYears: opening?.termYears ?? null,
        candidateName: name,
        drawnDate: drawn.iso,
        status: 'withdrawn',
        printedActionDate: action.iso,
        quarantineReason: null,
      });
      continue;
    }

    if (action.iso !== null) {
      if (drawn.iso !== null && action.iso < drawn.iso) {
        out.push({
          office: clean(row.office),
          officeKey,
          seatsUp: opening?.seatsUp ?? null,
          termYears: opening?.termYears ?? null,
          candidateName: name,
          drawnDate: drawn.iso,
          status: 'hold_impossible_date',
          printedActionDate: action.iso,
          quarantineReason: `certification_date_${action.iso}_precedes_drawn_date_${drawn.iso}`,
        });
        continue;
      }
      out.push({
        office: clean(row.office),
        officeKey,
        seatsUp: opening?.seatsUp ?? null,
        termYears: opening?.termYears ?? null,
        candidateName: name,
        drawnDate: drawn.iso,
        status: 'certified',
        printedActionDate: action.iso,
        quarantineReason: null,
      });
      continue;
    }

    out.push({
      office: clean(row.office),
      officeKey,
      seatsUp: opening?.seatsUp ?? null,
      termYears: opening?.termYears ?? null,
      candidateName: name,
      drawnDate: drawn.iso,
      status: 'pulled',
      printedActionDate: null,
      quarantineReason: null,
    });
  }

  return out;
}

/**
 * Normalizes the observed `Assocate` typo scoped ONLY to the Natick 2026 return and reconciles
 * return labels against the certified register without inferring filings/wins for results-only rows.
 */
export function reconcileNatick2026ReturnRow(input: {
  readonly returnContestLabel: string;
  readonly candidateName: string;
  readonly electionYear: number;
  readonly certifiedRegisterKeys: ReadonlySet<string>;
}): {
  readonly canonicalContest: string;
  readonly matchStatus: 'matched_certified_register' | 'results_only';
  readonly infersFilingOrWin: false;
} {
  const corrected =
    input.electionYear === 2026
      ? clean(input.returnContestLabel).replace(/\bAssocate\b/gu, 'Associate')
      : clean(input.returnContestLabel);
  const key = `${canonicalNatickOfficeKey(corrected)}|${clean(input.candidateName).toLowerCase()}`;
  return {
    canonicalContest: corrected,
    matchStatus: input.certifiedRegisterKeys.has(key)
      ? 'matched_certified_register'
      : 'results_only',
    infersFilingOrWin: false,
  };
}

// --- Document-Body Edition Ordering (Immune to Swapped URL Suffixes) -------------------------

export type ClerkReportEditionInput = {
  readonly sourceId: string;
  readonly url: string;
  readonly anchorText: string;
  readonly internalReportDateIso: string;
  readonly bodyText: string;
};

export type OrderedClerkReportEdition = {
  readonly sourceId: string;
  readonly url: string;
  readonly anchorText: string;
  readonly internalReportDateIso: string;
  readonly sha256: string;
  readonly duplicateOfSourceId: string | null;
  readonly urlSuffixConflict: boolean;
};

/**
 * Orders clerk report editions strictly by `internalReportDateIso` (never by URL suffix,
 * DocumentCenter ID, or download timestamp) and deduplicates identical bodies by SHA-256
 * (catching Natick sources 67/68/69 swapped suffixes and sources 63/76 identical SHA-256).
 */
export function orderClerkReportEditions(
  editions: readonly ClerkReportEditionInput[],
): readonly OrderedClerkReportEdition[] {
  const withHash = editions.map((ed) => {
    const sha256 = createHash('sha256').update(ed.bodyText, 'utf8').digest('hex');
    const urlRepMatch = /Report[-_\s]*(\d+)/iu.exec(ed.url);
    const anchorRepMatch = /Report\s*#?\s*(\d+)/iu.exec(ed.anchorText);
    const urlSuffixConflict =
      urlRepMatch?.[1] !== undefined &&
      anchorRepMatch?.[1] !== undefined &&
      urlRepMatch[1] !== anchorRepMatch[1];
    return { ...ed, sha256, urlSuffixConflict };
  });

  withHash.sort(
    (a, b) =>
      a.internalReportDateIso.localeCompare(b.internalReportDateIso) ||
      a.sourceId.localeCompare(b.sourceId),
  );

  const seenHash = new Map<string, string>();
  return withHash.map((ed) => {
    const existing = seenHash.get(ed.sha256) ?? null;
    if (existing === null) {
      seenHash.set(ed.sha256, ed.sourceId);
    }
    return {
      sourceId: ed.sourceId,
      url: ed.url,
      anchorText: ed.anchorText,
      internalReportDateIso: ed.internalReportDateIso,
      sha256: ed.sha256,
      duplicateOfSourceId: existing,
      urlSuffixConflict: ed.urlSuffixConflict,
    };
  });
}

// --- Wrentham Continuation Lines & Norton Incumbent Table Semantics --------------------------

export type WrenthamCandidateEntry = {
  readonly office: string;
  readonly candidateName: string;
  readonly reelectionClaim: boolean;
  readonly appointedInferred: false;
  readonly drawnDate: string | null;
  readonly returnedDate: string | null;
};

/**
 * Parses Wrentham-style candidate rows where continuation lines leave the office cell empty and
 * a printed `*` indicates a candidate's reelection claim (NEVER an appointment).
 */
export function parseWrenthamCandidateRows(
  rows: readonly {
    readonly officeCell: string;
    readonly nameCell: string;
    readonly drawnCell?: string;
    readonly returnedCell?: string;
  }[],
): readonly WrenthamCandidateEntry[] {
  const out: WrenthamCandidateEntry[] = [];
  let currentOffice = '';
  for (const r of rows) {
    const officeText = clean(r.officeCell);
    if (officeText !== '') currentOffice = officeText;
    if (currentOffice === '') continue;

    const rawName = clean(r.nameCell);
    if (rawName === '') continue;
    const reelectionClaim = /\*/u.test(rawName);
    const cleanedName = clean(rawName.replace(/\*/gu, ''));
    if (cleanedName === '' || looksPersonal(cleanedName)) continue;

    out.push({
      office: currentOffice,
      candidateName: cleanedName,
      reelectionClaim,
      appointedInferred: false,
      drawnDate: r.drawnCell !== undefined ? parseClerkMdyOrIso(r.drawnCell).iso : null,
      returnedDate: r.returnedCell !== undefined ? parseClerkMdyOrIso(r.returnedCell).iso : null,
    });
  }
  return out;
}

export type NortonCurrentHolderEntry = {
  readonly office: string;
  readonly termYears: number | null;
  readonly holderName: string;
  readonly appointedIncumbent: boolean;
  readonly electionWinnerInferred: false;
  readonly candidateFor2027Inferred: false;
};

/**
 * Parses Norton packet current-holder listings where `*` signifies an appointed incumbent (NEVER
 * an election winner) and no person in the current-holder column is treated as a 2027 candidate.
 */
export function parseNortonIncumbentRows(
  rows: readonly {
    readonly office: string;
    readonly termYears: number | null;
    readonly holderCell: string;
  }[],
): readonly NortonCurrentHolderEntry[] {
  const out: NortonCurrentHolderEntry[] = [];
  for (const r of rows) {
    const raw = clean(r.holderCell);
    if (raw === '') continue;
    const appointedIncumbent = /\*/u.test(raw);
    const name = clean(raw.replace(/\*/gu, ''));
    if (name === '' || looksPersonal(name)) continue;
    out.push({
      office: clean(r.office),
      termYears: r.termYears,
      holderName: name,
      appointedIncumbent,
      electionWinnerInferred: false,
      candidateFor2027Inferred: false,
    });
  }
  return out;
}

// --- Pre-Discovery Board Omission Diff Check -------------------------------------------------

export type ClerkNoticeOfficeItem = {
  readonly municipality: string;
  readonly censusKey: string;
  readonly officeTitle: string;
  readonly templateKey: string;
  readonly openingsThisYear: number;
  readonly termYears: number;
  readonly isRegionalSchool?: boolean;
  readonly signatureRequirement?: number | null;
};

export type BoardOmissionDiff = {
  readonly missingFromTemplates: readonly ClerkNoticeOfficeItem[];
  readonly regionalSchoolSeparateBucket: readonly ClerkNoticeOfficeItem[];
  readonly reviewOnlyCustomBodies: readonly ClerkNoticeOfficeItem[];
};

const CUSTOM_TRUSTEE_REVIEW_RE = /\btrustee\s+of\s+bemis\b/iu;

/**
 * Compares offices listed on a town clerk's 2027 election call against currently enabled
 * templates/board-size rules BEFORE site-index crawling so missing boards (Carver Board of
 * Assessors & Board of Health, Canton Board of Assessors) are surfaced instead of skipped,
 * custom bodies (Lincoln Trustee of Bemis) stay separate from Commissioners of Trust Funds, and
 * regional school contests (50-signature cross-town bucket) stay separate from local town races.
 */
export function diffClerkNoticeAgainstTemplates(input: {
  readonly noticeOffices: readonly ClerkNoticeOfficeItem[];
  readonly enabledTemplateKeysByUnit: ReadonlyMap<string, ReadonlySet<string>>;
}): BoardOmissionDiff {
  const missingFromTemplates: ClerkNoticeOfficeItem[] = [];
  const regionalSchoolSeparateBucket: ClerkNoticeOfficeItem[] = [];
  const reviewOnlyCustomBodies: ClerkNoticeOfficeItem[] = [];

  for (const item of input.noticeOffices) {
    if (item.isRegionalSchool === true) {
      regionalSchoolSeparateBucket.push(item);
      continue;
    }
    if (CUSTOM_TRUSTEE_REVIEW_RE.test(item.officeTitle)) {
      reviewOnlyCustomBodies.push(item);
      continue;
    }
    const enabled = input.enabledTemplateKeysByUnit.get(item.censusKey);
    if (enabled === undefined || !enabled.has(item.templateKey)) {
      missingFromTemplates.push(item);
    }
  }

  return {
    missingFromTemplates,
    regionalSchoolSeparateBucket,
    reviewOnlyCustomBodies,
  };
}
