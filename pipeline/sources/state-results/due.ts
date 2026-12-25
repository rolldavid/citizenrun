// When a results host may be asked: never on election night, never before 06:00 local on the day
// after, and only for elections 1 to 60 days past; a host whose terms allow reading live returns
// also from its state's poll-closing hour. History mode (`--from <year>`) asks for every archived
// election from that year on, under the same night and morning rules.
import { addDays, toDayNumber } from '@citizenrun/rules';

/** The first local minute a results host may be asked on the day after an election. */
const MORNING_MINUTES = 6 * 60;
/** Election night starts at 17:00 local on the election date. */
const EVENING_MINUTES = 17 * 60;
/** The oldest election, in days before local today, that is still due under the base window. */
export const DUE_DAYS = 60;
/** Extended window for elections still waiting on a post-certification or verified export. */
export const UNCERTIFIED_DUE_DAYS = 120;
/** Default cap on listed past dates backfilled per scheduled run for new results sources. */
export const INITIAL_BACKFILL_PER_RUN = 4;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** The local date and the minutes since local midnight of `now` in `zone`. */
export function localDateTime(
  now: Date,
  zone: string,
): { readonly date: string; readonly minutes: number } {
  const parts = new Map(
    formatterFor(zone)
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const hour = Number(parts.get('hour'));
  const minute = Number(parts.get('minute'));
  return {
    date: `${parts.get('year') ?? ''}-${parts.get('month') ?? ''}-${parts.get('day') ?? ''}`,
    minutes: hour * 60 + minute,
  };
}

/** `HH:MM` as minutes since midnight; null when it is not a time of day. */
function minutesOf(time: string | null | undefined): number | null {
  const match =
    time === null || time === undefined ? null : /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(time);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Dates d with 1 <= (local today - d) <= maxAgeDays (default 60 days, extended to 120 days for
 * dates in `uncertifiedDates`), except d = local today - 1 while local time is before 06:00.
 * With `electionNight` the election date itself is due from `pollsCloseLocal` on, through the night.
 */
export function dueElectionDates(input: {
  readonly electionDates: readonly string[];
  readonly now: Date;
  readonly zone: string;
  readonly electionNight?: boolean;
  readonly pollsCloseLocal?: string | null;
  readonly maxAgeDays?: number;
  readonly uncertifiedDates?: ReadonlySet<string>;
}): readonly string[] {
  const local = localDateTime(input.now, input.zone);
  const today = toDayNumber(local.date);
  const close = input.electionNight === true ? minutesOf(input.pollsCloseLocal) : null;
  const baseLimit = input.maxAgeDays ?? DUE_DAYS;
  const due = new Set<string>();
  for (const date of input.electionDates) {
    const age = today - toDayNumber(date);
    if (age === 0 && close !== null && local.minutes >= close) {
      due.add(date);
      continue;
    }
    const limit = input.uncertifiedDates?.has(date)
      ? Math.max(baseLimit, UNCERTIFIED_DUE_DAYS)
      : baseLimit;
    if (age < 1 || age > limit) continue;
    if (age === 1 && local.minutes < MORNING_MINUTES && close === null) continue;
    due.add(date);
  }
  return [...due].sort();
}

/**
 * Bounded initial backfill for a source's own listed past dates that have no stored export yet.
 * Respects the morning/night rule and returns at most `limit` dates (newest first, then sorted
 * ascending) so new results readers collect past listed elections without a manual history run.
 */
export function initialBackfillDates(input: {
  readonly listedDates: readonly string[];
  readonly now: Date;
  readonly zone: string;
  readonly storedDates: ReadonlySet<string>;
  readonly limit?: number;
}): readonly string[] {
  const cap = input.limit ?? INITIAL_BACKFILL_PER_RUN;
  if (cap <= 0) return [];
  const local = localDateTime(input.now, input.zone);
  const today = toDayNumber(local.date);
  const eligible = new Set<string>();
  for (const date of input.listedDates) {
    if (input.storedDates.has(date)) continue;
    const age = today - toDayNumber(date);
    if (age < 1) continue;
    if (age === 1 && local.minutes < MORNING_MINUTES) continue;
    eligible.add(date);
  }
  return [...eligible]
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
    .slice(0, cap)
    .sort();
}

/**
 * History mode: every date d from 1 January of `fromYear` with (local today - d) >= 1 day, except
 * d = local today - 1 while local time is before 06:00. Sorted, each date once.
 */
export function historyElectionDates(input: {
  readonly electionDates: readonly string[];
  readonly now: Date;
  readonly zone: string;
  readonly fromYear: number;
}): readonly string[] {
  const local = localDateTime(input.now, input.zone);
  const today = toDayNumber(local.date);
  const floor = `${String(input.fromYear).padStart(4, '0')}-01-01`;
  const out = new Set<string>();
  for (const date of input.electionDates) {
    if (date < floor) continue;
    const age = today - toDayNumber(date);
    if (age < 1) continue;
    if (age === 1 && local.minutes < MORNING_MINUTES) continue;
    out.add(date);
  }
  return [...out].sort();
}

/** True from 17:00 local on any election date until 06:00 local the next day (D-331). */
export function isElectionNight(input: {
  readonly electionDates: readonly string[];
  readonly now: Date;
  readonly zone: string;
}): boolean {
  const local = localDateTime(input.now, input.zone);
  return input.electionDates.some(
    (date) =>
      (local.date === date && local.minutes >= EVENING_MINUTES) ||
      (local.date === addDays(date, 1) && local.minutes < MORNING_MINUTES),
  );
}
