// When a results host may be asked (PIPE-results-state; D-331 as D-945 amends it): never on
// election night, never before 06:00 local on the day after, and only for elections 1 to 45 days
// past; a host whose terms allow reading live returns also from its state's poll-closing hour.
// History mode (`--from <year>`) asks for every archived election from that year on, under the
// same night and morning rules.
import { addDays, toDayNumber } from '@citizenrun/rules';

/** The first local minute a results host may be asked on the day after an election. */
const MORNING_MINUTES = 6 * 60;
/** Election night starts at 17:00 local on the election date. */
const EVENING_MINUTES = 17 * 60;
/** The oldest election, in days before local today, that is still due. */
export const DUE_DAYS = 45;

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
 * Dates d with 1 <= (local today - d) <= 45 days, except d = local today - 1 while local time is
 * before 06:00. With `electionNight` (the source's `election_night_reads`, D-945) the election
 * date itself is due from `pollsCloseLocal` on, through the night.
 */
export function dueElectionDates(input: {
  readonly electionDates: readonly string[];
  readonly now: Date;
  readonly zone: string;
  readonly electionNight?: boolean;
  readonly pollsCloseLocal?: string | null;
}): readonly string[] {
  const local = localDateTime(input.now, input.zone);
  const today = toDayNumber(local.date);
  const close = input.electionNight === true ? minutesOf(input.pollsCloseLocal) : null;
  const due = new Set<string>();
  for (const date of input.electionDates) {
    const age = today - toDayNumber(date);
    if (age === 0 && close !== null && local.minutes >= close) {
      due.add(date);
      continue;
    }
    if (age < 1 || age > DUE_DAYS) continue;
    if (age === 1 && local.minutes < MORNING_MINUTES && close === null) continue;
    due.add(date);
  }
  return [...due].sort();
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
