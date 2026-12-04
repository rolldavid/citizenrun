// PIPE-templates: the day a term begins under a template's cited term-start rule (O-D). Pure.
import { nthWeekdayOfMonth } from '@citizenrun/rules';
import type { Weekday } from '@citizenrun/rules';
import type { TermStartRule } from './schema.ts';

const WEEKDAYS: Readonly<Record<NonNullable<TermStartRule['nth_weekday']>['weekday'], Weekday>> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The date (`YYYY-MM-DD`) a term of an election held in `electionYear` begins: in year
 * `electionYear + year_offset`, on the rule's fixed day or its nth weekday of the month. Throws a
 * RangeError when the rule names no such day that year (February 29 outside a leap year, a fifth
 * weekday the month lacks) or sets both or neither of `day` and `nth_weekday`.
 */
export function termStartDate(rule: TermStartRule, electionYear: number): string {
  const year = electionYear + rule.year_offset;
  if ((rule.day === null) === (rule.nth_weekday === null)) {
    throw new RangeError('a term-start rule sets exactly one of day and nth_weekday');
  }
  if (rule.nth_weekday !== null) {
    const { n, weekday } = rule.nth_weekday;
    return nthWeekdayOfMonth(year, rule.month, WEEKDAYS[weekday], n as 1 | 2 | 3 | 4 | 5);
  }
  const day = rule.day ?? 0;
  if (day > daysInMonth(year, rule.month)) {
    throw new RangeError(`${pad(year, 4)}-${pad(rule.month, 2)} has no day ${String(day)}`);
  }
  return `${pad(year, 4)}-${pad(rule.month, 2)}-${pad(day, 2)}`;
}

/**
 * The day the current holder's term ends: the start of the successor's term, elected in
 * `nextElectionYear`.
 */
export function termEndFor(rule: TermStartRule, nextElectionYear: number): string {
  return termStartDate(rule, nextElectionYear);
}
