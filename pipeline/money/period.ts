// FEC dates and two-year periods. Dates are handled as strings: no `Date` is built from a source
// date to format it.

export type FecDateFormat = 'MMDDYYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD-MON-YY';

/** A date field that holds no possible date. The message holds no value. */
export class FecDateError extends Error {
  override readonly name = 'FecDateError';

  constructor() {
    super('not a possible date in the stated format');
  }
}

const MONTHS: Readonly<Record<string, string>> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysIn(year: number, month: number): number {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

function checked(year: string, month: string, day: string): string {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m) || y < 1) {
    throw new FecDateError();
  }
  return `${year}-${month}-${day}`;
}

const PATTERNS: Readonly<Record<FecDateFormat, RegExp>> = {
  MMDDYYYY: /^(\d{2})(\d{2})(\d{4})$/,
  'YYYY-MM-DD': /^(\d{4})-(\d{2})-(\d{2})$/,
  'MM/DD/YYYY': /^(\d{2})\/(\d{2})\/(\d{4})$/,
  'DD-MON-YY': /^(\d{2})-([A-Za-z]{3})-(\d{2})$/,
};

/** `YYYY-MM-DD`, or null for an empty field; an impossible date throws. `DD-MON-YY` years are 20YY. */
export function parseFecDate(text: string, format: FecDateFormat): string | null {
  const value = text.trim();
  if (value === '') {
    return null;
  }
  const match = PATTERNS[format].exec(value);
  if (match === null) {
    throw new FecDateError();
  }
  const [, a = '', b = '', c = ''] = match;
  switch (format) {
    case 'MMDDYYYY':
    case 'MM/DD/YYYY':
      return checked(c, a, b);
    case 'YYYY-MM-DD':
      return checked(a, b, c);
    case 'DD-MON-YY': {
      const month = MONTHS[b.toUpperCase()];
      if (month === undefined) {
        throw new FecDateError();
      }
      return checked(`20${c}`, month, a);
    }
  }
}

function yearOf(date: string): number {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(date);
  if (match?.[1] === undefined) {
    throw new FecDateError();
  }
  return Number(match[1]);
}

/** The even year that ends a date's two-year period: 2025-03-01 gives 2026, 2027-01-01 gives 2028. */
export function cycleOfDate(date: string): number {
  return cycleOfYear(yearOf(date));
}

/** The even year that ends a year's two-year period. */
export function cycleOfYear(year: number): number {
  if (!Number.isInteger(year)) {
    throw new RangeError('a year is an integer');
  }
  return year % 2 === 0 ? year : year + 1;
}

function evenCycle(cycle: number): number {
  if (!Number.isInteger(cycle) || cycle % 2 !== 0) {
    throw new RangeError('a cycle is an even year');
  }
  return cycle;
}

/** The first day of a period: `<cycle-1>-01-01`. */
export function cycleStart(cycle: number): string {
  return `${String(evenCycle(cycle) - 1)}-01-01`;
}

/** The last day of a period: `<cycle>-12-31`. */
export function cycleEnd(cycle: number): string {
  return `${String(evenCycle(cycle))}-12-31`;
}

/** A period before the current one. */
export function isClosedCycle(cycle: number, currentCycle: number): boolean {
  return cycle < currentCycle;
}
