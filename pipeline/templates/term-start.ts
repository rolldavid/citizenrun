// Pure evaluation and formatting of statutory term-start rules across all supported shapes.
import {
  SATURDAY,
  SUNDAY,
  addDays,
  federalHolidays,
  firstWeekdayAfter,
  firstWeekdayOnOrAfter,
  nthWeekdayOfMonth,
  toDayNumber,
  weekdayOf,
} from '@citizenrun/rules';
import type { HolidayCalendar, IsoDate, Weekday } from '@citizenrun/rules';
import type {
  RollTermStartRule,
  SingleTermStartRule,
  TermStartRule,
  TermStartWindowBound,
  WeekdayName,
} from './schema.ts';

const WEEKDAYS: Readonly<Record<WeekdayName, Weekday>> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const WEEKDAY_LABELS: Readonly<Record<WeekdayName, string>> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};

const MONTH_LABELS: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export type TermStartEvalContext = {
  /** Calendar date (`YYYY-MM-DD`) of the election; required for `days_after_election` rules and bounds. */
  readonly electionDate?: IsoDate | null;
  /** Optional seat label for resolving one seat within a `per_seat` rule. */
  readonly seatLabel?: string | null;
  /** Optional holiday calendar for `roll` rules; defaults to federal legal holidays when absent. */
  readonly holidays?: HolidayCalendar | null;
};

export type TermStartEvaluation =
  | { readonly kind: 'exact'; readonly date: IsoDate }
  | { readonly kind: 'window'; readonly earliest: IsoDate; readonly latest: IsoDate }
  | {
      readonly kind: 'per_seat';
      readonly earliest: IsoDate;
      readonly latest: IsoDate;
      readonly seats: readonly {
        readonly seatLabel: string;
        readonly earliest: IsoDate;
        readonly latest: IsoDate;
      }[];
    };

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function fixedDate(year: number, month: number, day: number): IsoDate {
  if (day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError(`${pad(year, 4)}-${pad(month, 2)} has no day ${String(day)}`);
  }
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Fixed-date statutory holidays that remain non-business days on their calendar date. */
function isFixedCalendarHoliday(date: IsoDate): boolean {
  const mmdd = date.slice(5);
  return mmdd === '01-01' || mmdd === '07-04' || mmdd === '11-11' || mmdd === '12-25';
}

function isHolidayOn(date: IsoDate, calendar: HolidayCalendar | null | undefined): boolean {
  if (calendar !== undefined && calendar !== null) {
    return calendar.holidays.some((holiday) => holiday.date === date);
  }
  if (isFixedCalendarHoliday(date)) {
    return true;
  }
  const year = Number(date.slice(0, 4));
  if (year >= 2021 && year <= 2100) {
    return federalHolidays(year).some((holiday) => holiday.date === date);
  }
  return false;
}

function shouldSkipRollDay(
  date: IsoDate,
  skip: RollTermStartRule['skip'],
  calendar: HolidayCalendar | null | undefined,
): boolean {
  const weekday = weekdayOf(date);
  switch (skip) {
    case 'sunday':
      return weekday === SUNDAY;
    case 'weekend':
      return weekday === SATURDAY || weekday === SUNDAY;
    case 'sunday_or_holiday':
      return weekday === SUNDAY || isHolidayOn(date, calendar);
    case 'weekend_or_holiday':
      return weekday === SATURDAY || weekday === SUNDAY || isHolidayOn(date, calendar);
  }
}

function evalWindowBound(
  bound: TermStartWindowBound,
  electionYear: number,
  ctx: TermStartEvalContext,
): IsoDate {
  if (bound.kind === 'fixed') {
    return fixedDate(electionYear + bound.year_offset, bound.month, bound.day);
  }
  const electionDate = ctx.electionDate ?? null;
  if (electionDate === null) {
    throw new RangeError('days_after_election term-start bound requires electionDate');
  }
  toDayNumber(electionDate);
  return addDays(electionDate, bound.days);
}

function evaluateSingleRule(
  rule: SingleTermStartRule,
  electionYear: number,
  ctx: TermStartEvalContext,
):
  | { readonly kind: 'exact'; readonly date: IsoDate }
  | {
      readonly kind: 'window';
      readonly earliest: IsoDate;
      readonly latest: IsoDate;
    } {
  if (!('kind' in rule)) {
    const year = electionYear + rule.year_offset;
    if ((rule.day === null) === (rule.nth_weekday === null)) {
      throw new RangeError('a term-start rule sets exactly one of day and nth_weekday');
    }
    if (rule.nth_weekday !== null) {
      const { n, weekday } = rule.nth_weekday;
      return {
        kind: 'exact',
        date: nthWeekdayOfMonth(year, rule.month, WEEKDAYS[weekday], n as 1 | 2 | 3 | 4 | 5),
      };
    }
    return { kind: 'exact', date: fixedDate(year, rule.month, rule.day ?? 0) };
  }

  switch (rule.kind) {
    case 'on_or_after': {
      const anchor = fixedDate(electionYear + rule.year_offset, rule.month, rule.from_day);
      return { kind: 'exact', date: firstWeekdayOnOrAfter(anchor, WEEKDAYS[rule.weekday]) };
    }
    case 'roll': {
      let date = fixedDate(electionYear + rule.year_offset, rule.month, rule.day);
      let steps = 0;
      while (shouldSkipRollDay(date, rule.skip, ctx.holidays)) {
        date = addDays(date, 1);
        steps += 1;
        if (steps > 14) {
          throw new RangeError(`roll term-start rule did not settle within 14 days from ${date}`);
        }
      }
      return { kind: 'exact', date };
    }
    case 'days_after_election': {
      if ((rule.days === null) === (rule.nth_weekday === null)) {
        throw new RangeError(
          'a days_after_election term-start rule sets exactly one of days and nth_weekday',
        );
      }
      const electionDate = ctx.electionDate ?? null;
      if (electionDate === null) {
        throw new RangeError('days_after_election term-start rule requires electionDate');
      }
      toDayNumber(electionDate);
      if (rule.days !== null) {
        return { kind: 'exact', date: addDays(electionDate, rule.days) };
      }
      const nth = rule.nth_weekday;
      if (nth === null) {
        throw new RangeError('days_after_election requires days or nth_weekday');
      }
      const first = firstWeekdayAfter(electionDate, WEEKDAYS[nth.weekday]);
      return { kind: 'exact', date: addDays(first, 7 * (nth.n - 1)) };
    }
    case 'window': {
      const earliest = evalWindowBound(rule.not_before, electionYear, ctx);
      const latest = evalWindowBound(rule.not_after, electionYear, ctx);
      if (earliest > latest) {
        throw new RangeError(
          `term-start window not_before (${earliest}) is after not_after (${latest})`,
        );
      }
      return { kind: 'window', earliest, latest };
    }
    case 'dates': {
      const explicit = rule.dates[String(electionYear)];
      if (explicit !== undefined) {
        toDayNumber(explicit);
        return { kind: 'exact', date: explicit };
      }
      if (rule.fallback !== null) {
        return evaluateSingleRule(rule.fallback, electionYear, ctx);
      }
      throw new RangeError(
        `dates term-start rule has no date for election year ${String(electionYear)}`,
      );
    }
  }
}

/**
 * Evaluates any statutory `TermStartRule` for an election held in `electionYear` (and optional
 * `electionDate`, `seatLabel`, and `holidays`). Returns an exact date, a window `[earliest, latest]`,
 * or per-seat bounds.
 */
export function evaluateTermStart(
  rule: TermStartRule,
  electionYear: number,
  ctx: TermStartEvalContext = {},
): TermStartEvaluation {
  if (!('kind' in rule) || rule.kind !== 'per_seat') {
    return evaluateSingleRule(rule, electionYear, ctx);
  }
  const seatLabel = ctx.seatLabel ?? null;
  if (seatLabel !== null) {
    const matched = rule.seats.find((seat) => seat.seat_label === seatLabel);
    if (matched !== undefined) {
      return evaluateSingleRule(matched.start, electionYear, ctx);
    }
  }
  const evaluated = rule.seats.map((seat) => {
    const res = evaluateSingleRule(seat.start, electionYear, ctx);
    return res.kind === 'exact'
      ? { seatLabel: seat.seat_label, earliest: res.date, latest: res.date }
      : { seatLabel: seat.seat_label, earliest: res.earliest, latest: res.latest };
  });
  const first = evaluated[0];
  if (first === undefined) {
    throw new RangeError('per_seat term-start rule has no seats');
  }
  let earliest = first.earliest;
  let latest = first.latest;
  for (const item of evaluated) {
    if (item.earliest < earliest) earliest = item.earliest;
    if (item.latest > latest) latest = item.latest;
  }
  return { kind: 'per_seat', earliest, latest, seats: evaluated };
}

/**
 * The deterministic date (`YYYY-MM-DD`) a term of an election held in `electionYear` begins.
 * For `window` and unmatched `per_seat` rules, returns the latest lawful start date (`latest`)
 * so winners are never seated before every lawful start condition has elapsed.
 */
export function termStartDate(
  rule: TermStartRule,
  electionYear: number,
  ctx: TermStartEvalContext = {},
): IsoDate {
  const evaluated = evaluateTermStart(rule, electionYear, ctx);
  return evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
}

/**
 * The day the current holder's term ends: the start of the successor's term, elected in
 * `nextElectionYear`.
 */
export function termEndFor(
  rule: TermStartRule,
  nextElectionYear: number,
  ctx: TermStartEvalContext = {},
): IsoDate {
  return termStartDate(rule, nextElectionYear, ctx);
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(n)}th`;
  switch (n % 10) {
    case 1:
      return `${String(n)}st`;
    case 2:
      return `${String(n)}nd`;
    case 3:
      return `${String(n)}rd`;
    default:
      return `${String(n)}th`;
  }
}

function monthName(month: number): string {
  return MONTH_LABELS[month - 1] ?? `Month ${String(month)}`;
}

function formatBound(bound: TermStartWindowBound): string {
  if (bound.kind === 'fixed') {
    return `${monthName(bound.month)} ${String(bound.day)}`;
  }
  return bound.days === 0
    ? 'election day'
    : `${String(bound.days)} day${bound.days === 1 ? '' : 's'} after election`;
}

/** Human-readable display summary of any statutory term-start rule. */
export function formatTermStartRule(rule: TermStartRule): string {
  if (!('kind' in rule)) {
    if (rule.nth_weekday !== null) {
      return `${ordinal(rule.nth_weekday.n)} ${WEEKDAY_LABELS[rule.nth_weekday.weekday]} in ${monthName(rule.month)}`;
    }
    return `${monthName(rule.month)} ${String(rule.day ?? '')}`.trim();
  }
  switch (rule.kind) {
    case 'on_or_after':
      return `First ${WEEKDAY_LABELS[rule.weekday]} on or after ${monthName(rule.month)} ${String(rule.from_day)}`;
    case 'roll': {
      const skipLabel =
        rule.skip === 'sunday'
          ? 'Sunday'
          : rule.skip === 'weekend'
            ? 'weekend'
            : rule.skip === 'sunday_or_holiday'
              ? 'Sunday or holiday'
              : 'weekend or holiday';
      return `${monthName(rule.month)} ${String(rule.day)} (next day if ${skipLabel})`;
    }
    case 'days_after_election':
      if (rule.days !== null) {
        return rule.days === 0
          ? 'Election day'
          : `${String(rule.days)} day${rule.days === 1 ? '' : 's'} after election`;
      }
      if (rule.nth_weekday !== null) {
        return `${ordinal(rule.nth_weekday.n)} ${WEEKDAY_LABELS[rule.nth_weekday.weekday]} after election`;
      }
      return 'After election';
    case 'window':
      return `Between ${formatBound(rule.not_before)} and ${formatBound(rule.not_after)}`;
    case 'dates':
      return rule.fallback !== null
        ? `${formatTermStartRule(rule.fallback)} (scheduled dates)`
        : 'Scheduled session start dates';
    case 'per_seat':
      return `Per seat (${String(rule.seats.length)} seats)`;
  }
}
