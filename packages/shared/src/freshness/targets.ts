import { daysUntil } from '../time/days-until.ts';

// PIPE-freshness: the field families and how old a value of each may be (D-945).

/** The field families of D-945, each with its own freshness target. */
export const FRESHNESS_FAMILIES = [
  'registrations',
  'votes_congress',
  'votes_state',
  'votes_local',
  'holders',
  'money',
  'official_pages',
  'results',
  'reference',
] as const;

export type FreshnessFamily = (typeof FRESHNESS_FAMILIES)[number];

/** The longest age, in hours, of a value of each family before it is past its target (D-945). */
export const FRESHNESS_TARGET_HOURS = Object.freeze({
  registrations: Object.freeze({ inWindow: 1, otherwise: 24 }),
  votes_congress: 24,
  votes_state: Object.freeze({ inSession: 24, otherwise: 168 }),
  votes_local: 24,
  holders: 24,
  money: 24,
  official_pages: 24,
  results: Object.freeze({ uncertifiedRecent: 24 }),
  reference: 9600,
});

/**
 * How much older, in hours, a check time stored in the app's database may be than the last check
 * (D-1119): a load leaves a row whose check times are all that moved until its stored check lags
 * by this much at most. The rows that are always stored with their last check are the exception:
 * results, and those a reader marks `lastChecked`.
 */
export const STORED_CHECK_LAG_HOURS = 96;

/** Days ahead of today a filing track that closes, and its election, are always given their last check times. */
export const NEAR_DEADLINE_DAYS = 30;

/** The zone whose day is "today" for a near deadline: the last United States zone to change date, as in a load. */
const NEAR_DEADLINE_ZONE = 'Pacific/Pago_Pago';

/**
 * True for a filing track that is open, or that closes within NEAR_DEADLINE_DAYS: a load always
 * stores its last check, and that of its election (D-1119). A track with no closing day on file is
 * open once it has opened. A load looks one day further ahead, so a track that is near here was near
 * in every load of the last 24 hours.
 */
export function isNearDeadline(
  track: { readonly opensOn: string | null; readonly closesOn: string | null },
  now: Date,
): boolean {
  const daysTo = (date: string): number => daysUntil(date, NEAR_DEADLINE_ZONE, now);
  if (track.closesOn !== null) {
    const closesIn = daysTo(track.closesOn);
    if (closesIn < 0 || closesIn <= NEAR_DEADLINE_DAYS) {
      return closesIn >= 0;
    }
  }
  return track.opensOn !== null && daysTo(track.opensOn) <= 0;
}

/** The tables whose `field_meta` keys (and rows) map to a family. */
export type FreshnessTable =
  | 'offices'
  | 'elections'
  | 'filing_tracks'
  | 'officeholders'
  | 'jurisdictions'
  | 'districts'
  | 'results'
  | 'people'
  | 'candidates'
  | 'filings'
  | 'money'
  | 'disclosures'
  | 'votes'
  | 'meetings';

const OFFICIAL_PAGES: FreshnessFamily = 'official_pages';
const HOLDERS: FreshnessFamily = 'holders';
const MONEY: FreshnessFamily = 'money';
const REGISTRATIONS: FreshnessFamily = 'registrations';
const VOTES_CONGRESS: FreshnessFamily = 'votes_congress';
const VOTES_STATE: FreshnessFamily = 'votes_state';
const VOTES_LOCAL: FreshnessFamily = 'votes_local';
const REFERENCE: FreshnessFamily = 'reference';

/** Every column of each table with the family its value belongs to; a column not listed is `reference`. */
const FAMILY_BY_COLUMN: Readonly<
  Record<Exclude<FreshnessTable, 'results'>, Readonly<Record<string, FreshnessFamily>>>
> = Object.freeze({
  offices: {
    title: OFFICIAL_PAGES,
    seats: OFFICIAL_PAGES,
    body_size: OFFICIAL_PAGES,
    seats_up_next: OFFICIAL_PAGES,
    vacant_seats_up_next: HOLDERS,
    term_years: OFFICIAL_PAGES,
    term_limit_terms: OFFICIAL_PAGES,
    term_start: OFFICIAL_PAGES,
    partisan: OFFICIAL_PAGES,
    party_selection: OFFICIAL_PAGES,
    electorate: REFERENCE,
    pay_annual_cents: OFFICIAL_PAGES,
    pay_kind: OFFICIAL_PAGES,
    pay_amount_cents: OFFICIAL_PAGES,
    pay_period: OFFICIAL_PAGES,
    pay_change_note: OFFICIAL_PAGES,
    benefits: OFFICIAL_PAGES,
    hours_per_week: OFFICIAL_PAGES,
    full_time: OFFICIAL_PAGES,
    meeting_times: OFFICIAL_PAGES,
    fits_day_job: OFFICIAL_PAGES,
    filing_fee_cents: OFFICIAL_PAGES,
    signatures_required: OFFICIAL_PAGES,
    where_to_file: OFFICIAL_PAGES,
    eligibility: OFFICIAL_PAGES,
    powers: OFFICIAL_PAGES,
    retention: OFFICIAL_PAGES,
  },
  elections: {
    election_date: OFFICIAL_PAGES,
    kind: OFFICIAL_PAGES,
    party: OFFICIAL_PAGES,
    turnout_class: OFFICIAL_PAGES,
    deadline_conflict: OFFICIAL_PAGES,
  },
  filing_tracks: {
    opens_on: OFFICIAL_PAGES,
    closes_on: OFFICIAL_PAGES,
    closes_time: OFFICIAL_PAGES,
    petition_opens: OFFICIAL_PAGES,
    petition_due: OFFICIAL_PAGES,
    fee_cents: OFFICIAL_PAGES,
    signatures: OFFICIAL_PAGES,
    where_to_file: OFFICIAL_PAGES,
  },
  officeholders: {
    person: HOLDERS,
    person_id: HOLDERS,
    person_key: HOLDERS,
    seat_label: HOLDERS,
    since: HOLDERS,
    until: HOLDERS,
    term_end: HOLDERS,
    seat_up_next: HOLDERS,
    term_limited: HOLDERS,
    not_running: HOLDERS,
    roles: HOLDERS,
    cash_on_hand_cents: MONEY,
    cash_as_of: MONEY,
    cash_source_url: MONEY,
  },
  jurisdictions: {
    name: REFERENCE,
    population: REFERENCE,
    website: REFERENCE,
    timezone: REFERENCE,
    budget_cents: REFERENCE,
    budget_year: REFERENCE,
    government_employees_fte: REFERENCE,
    government_employees_year: REFERENCE,
    census_active: REFERENCE,
    label_point: REFERENCE,
  },
  districts: {
    name: REFERENCE,
    population: REFERENCE,
    population_18: REFERENCE,
    lean: REFERENCE,
    lean_basis: REFERENCE,
    geometry: REFERENCE,
  },
  people: {
    party: HOLDERS,
  },
  candidates: {
    name: REGISTRATIONS,
    party: REGISTRATIONS,
    status: REGISTRATIONS,
    ballot_status: REGISTRATIONS,
    filed_on: REGISTRATIONS,
    qualified_on: REGISTRATIONS,
    withdrawn_on: REGISTRATIONS,
  },
  filings: {
    status: REGISTRATIONS,
    filed_on: REGISTRATIONS,
    received_on: REGISTRATIONS,
    office_key: REGISTRATIONS,
    track: REGISTRATIONS,
  },
  money: {
    total_raised_cents: MONEY,
    total_spent_cents: MONEY,
    cash_on_hand_cents: MONEY,
    as_of: MONEY,
    report_period: MONEY,
    amendment: MONEY,
  },
  disclosures: {
    filed_on: OFFICIAL_PAGES,
    period_end: OFFICIAL_PAGES,
    amended_on: OFFICIAL_PAGES,
    status: OFFICIAL_PAGES,
    recusals: OFFICIAL_PAGES,
  },
  votes: {
    vote_date: VOTES_STATE,
    motion: VOTES_STATE,
    chamber: VOTES_STATE,
    result: VOTES_STATE,
    roll_call_id: VOTES_STATE,
    congress_roll_call: VOTES_CONGRESS,
    local_roll_call: VOTES_LOCAL,
  },
  meetings: {
    meeting_date: OFFICIAL_PAGES,
    agenda_url: OFFICIAL_PAGES,
    minutes_url: OFFICIAL_PAGES,
    cancelled: OFFICIAL_PAGES,
    action_date: OFFICIAL_PAGES,
  },
});

/** The family of one field: a `field_meta` key of a table, or any column of `results`. */
export function fieldFamily(table: FreshnessTable, column: string): FreshnessFamily {
  if (table === 'results') {
    return 'results';
  }
  const columns = FAMILY_BY_COLUMN[table];
  return Object.hasOwn(columns, column) ? (columns[column] ?? REFERENCE) : REFERENCE;
}

/** What decides the target of a family whose target varies. */
export type FreshnessContext = {
  /** A filing window of the field's state is open today (PIPE-crawl-extract `openWindowStates`). */
  readonly windowOpen: boolean;
  /** The chamber is in session; null while no stage writes it, which reads as in session. */
  readonly inSession: boolean | null;
  /** For `results`: the result is certified. */
  readonly certified?: boolean;
  /** For `results`: the election's date, `YYYY-MM-DD`. */
  readonly electionDate?: string;
  /** For a stored check time: its row is always written with the last one, so it never lags (D-1119). */
  readonly lastChecked?: boolean;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** An uncertified result has a target only for an election in the last 45 days (D-945). */
const RECENT_ELECTION_DAYS = 45;

/** The target of a family in its context, in hours; null when no age makes the value stale. */
function targetHours(family: FreshnessFamily, now: Date, ctx: FreshnessContext): number | null {
  switch (family) {
    case 'registrations':
      return ctx.windowOpen
        ? FRESHNESS_TARGET_HOURS.registrations.inWindow
        : FRESHNESS_TARGET_HOURS.registrations.otherwise;
    case 'votes_state':
      return ctx.inSession === false
        ? FRESHNESS_TARGET_HOURS.votes_state.otherwise
        : FRESHNESS_TARGET_HOURS.votes_state.inSession;
    case 'results': {
      if (ctx.certified === true) {
        return null;
      }
      if (ctx.electionDate !== undefined) {
        const election = Date.parse(`${ctx.electionDate}T00:00:00.000Z`);
        if (!Number.isNaN(election) && now.getTime() - election > RECENT_ELECTION_DAYS * DAY_MS) {
          return null;
        }
      }
      return FRESHNESS_TARGET_HOURS.results.uncertifiedRecent;
    }
    case 'votes_congress':
    case 'votes_local':
    case 'holders':
    case 'money':
    case 'official_pages':
    case 'reference':
      return FRESHNESS_TARGET_HOURS[family];
  }
}

/** True when `checkedAt` is more than its family's target and `lagHours` before `now`. */
function olderThanTarget(
  family: FreshnessFamily,
  checkedAt: string,
  now: Date,
  ctx: FreshnessContext,
  lagHours: number,
): boolean {
  const hours = targetHours(family, now, ctx);
  if (hours === null) {
    return false;
  }
  const checked = Date.parse(checkedAt);
  if (Number.isNaN(checked)) {
    return true;
  }
  return now.getTime() - checked > (hours + lagHours) * HOUR_MS;
}

/**
 * True when a value checked at `checkedAt` is older than its family's target at `now`. A value
 * exactly at its target is not past it; an unreadable instant is. For the pipeline, which holds
 * every check; a time read from the app's database goes through isStoredPastTarget.
 */
export function isPastTarget(
  family: FreshnessFamily,
  checkedAt: string,
  now: Date,
  ctx: FreshnessContext,
): boolean {
  return olderThanTarget(family, checkedAt, now, ctx, 0);
}

/** isPastTarget for a check time stored in the app's database, which may lag (STORED_CHECK_LAG_HOURS). */
export function isStoredPastTarget(
  family: FreshnessFamily,
  checkedAt: string,
  now: Date,
  ctx: FreshnessContext,
): boolean {
  return olderThanTarget(
    family,
    checkedAt,
    now,
    ctx,
    family === 'results' || ctx.lastChecked === true ? 0 : STORED_CHECK_LAG_HOURS,
  );
}
