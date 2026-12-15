// Canonical values of the extraction fields (PIPE-grounding step 6): dollars as integer cents,
// ISO dates, `HH:MM` times, numbers and sorted unique lists, and the office column each becomes.
import type { ExtractionField } from '@citizenrun/ai';

export type FieldFormat =
  | 'dollars'
  | 'date'
  | 'time'
  | 'integer'
  | 'number'
  | 'pay_period'
  | 'benefits'
  | 'full_time'
  | 'meeting_times'
  | 'term_end'
  | 'text';

export const FIELD_FORMAT: Readonly<Record<ExtractionField, FieldFormat>> = Object.freeze({
  pay_amount: 'dollars',
  pay_period: 'pay_period',
  pay_annual: 'dollars',
  benefits: 'benefits',
  hours_per_week: 'number',
  full_time: 'full_time',
  meeting_times: 'meeting_times',
  seats: 'integer',
  body_size: 'integer',
  term_years: 'number',
  election_date: 'date',
  filing_opens: 'date',
  filing_closes: 'date',
  filing_closes_time: 'time',
  filing_fee: 'dollars',
  signatures: 'integer',
  where_to_file: 'text',
  pay_change_note: 'text',
  holder_name: 'text',
  vacant_seats: 'integer',
  holder_seat: 'text',
  holder_term_end: 'term_end',
  candidate_name: 'text',
});

export type CanonicalValue = string | number | boolean | readonly string[];

/**
 * The office column a field becomes; the date fields go to notices, `holder_name` with the
 * holder's `holder_seat` and `holder_term_end` to holders, and `candidate_name` to the candidates
 * file. `vacant_seats` reaches its column only from two passes and only where 7.2's vacancy rule
 * places it (`s06-extract`).
 */
export const OFFICE_COLUMN: Readonly<Partial<Record<ExtractionField, string>>> = Object.freeze({
  pay_amount: 'pay_amount_cents',
  pay_period: 'pay_period',
  pay_annual: 'pay_annual_cents',
  benefits: 'benefits',
  hours_per_week: 'hours_per_week',
  full_time: 'full_time',
  meeting_times: 'meeting_times',
  seats: 'seats',
  body_size: 'body_size',
  term_years: 'term_years',
  filing_fee: 'filing_fee_cents',
  signatures: 'signatures_required',
  where_to_file: 'where_to_file',
  pay_change_note: 'pay_change_note',
  vacant_seats: 'vacant_seats_up_next',
});

/** The largest canonical value of an integer field with a tighter bound than its format's. */
const INTEGER_MAX: Readonly<Partial<Record<ExtractionField, number>>> = {
  vacant_seats: 50,
};

/** The longest canonical text of each text field (7.2). */
const TEXT_MAX: Readonly<Partial<Record<ExtractionField, number>>> = {
  where_to_file: 300,
  pay_change_note: 300,
  holder_name: 200,
  holder_seat: 60,
  candidate_name: 200,
};

const DOLLARS = /^(\d{1,9})(?:\.(\d{1,2}))?$/;
const DOLLAR_NOISE = /[$, ]/g;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const INTEGER = /^\d{1,7}$/;
const NUMBER = /^\d{1,4}(\.\d{1,2})?$/;
const WHITESPACE = /\s+/gu;
const PAY_PERIODS: ReadonlySet<string> = new Set(['year', 'month', 'meeting']);
const BENEFITS: ReadonlySet<string> = new Set(['health', 'retirement', 'other']);
const MEETING_TIMES: ReadonlySet<string> = new Set(['daytime', 'evenings', 'weekends']);

type Result = { readonly ok: true; readonly value: CanonicalValue } | { readonly ok: false };

const FAIL: Result = { ok: false };

function ok(value: CanonicalValue): Result {
  return { ok: true, value };
}

/** Integer cents from whole-dollar and cent digits, by string arithmetic only. */
function dollarsToCents(raw: string): Result {
  const match = DOLLARS.exec(raw.replace(DOLLAR_NOISE, ''));
  if (match === null) {
    return FAIL;
  }
  const whole = match[1] ?? '';
  const cents = (match[2] ?? '').padEnd(2, '0');
  return ok(Number(`${whole}${cents}`));
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function isoDate(raw: string): Result {
  const match = DATE.exec(raw);
  if (match === null) {
    return FAIL;
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    return FAIL;
  }
  return ok(raw);
}

/** A comma list of allowed words, sorted and unique; `none` alone is the empty list when allowed. */
function wordList(raw: string, allowed: ReadonlySet<string>, noneAllowed: boolean): Result {
  const lower = raw.toLowerCase();
  if (noneAllowed && lower === 'none') {
    return ok([]);
  }
  const words = lower.split(',').map((word) => word.trim());
  if (words.some((word) => !allowed.has(word))) {
    return FAIL;
  }
  return ok([...new Set(words)].sort());
}

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/** NFC, whitespace collapsed; at most `max` characters and never empty. */
function canonicalText(raw: string, max: number): Result {
  const value = raw.normalize('NFC').replace(WHITESPACE, ' ').trim();
  if (value === '' || value.length > max || hasControl(value)) {
    return FAIL;
  }
  return ok(value);
}

/** The canonical value of a raw model value, or `ok: false` when it is not in the field's format. */
export function canonicalValue(field: ExtractionField, raw: string): Result {
  const value = raw.trim();
  switch (FIELD_FORMAT[field]) {
    case 'dollars':
      return dollarsToCents(value);
    case 'date':
      return isoDate(value);
    case 'time':
      return TIME.test(value) ? ok(value) : FAIL;
    case 'integer': {
      if (!INTEGER.test(value)) {
        return FAIL;
      }
      const n = Number(value);
      return n <= (INTEGER_MAX[field] ?? Number.MAX_SAFE_INTEGER) ? ok(n) : FAIL;
    }
    case 'number':
      return NUMBER.test(value) ? ok(Number(value)) : FAIL;
    case 'pay_period': {
      const lower = value.toLowerCase();
      return PAY_PERIODS.has(lower) ? ok(lower) : FAIL;
    }
    case 'benefits':
      return wordList(value, BENEFITS, true);
    case 'meeting_times':
      return wordList(value, MEETING_TIMES, false);
    case 'full_time': {
      const lower = value.toLowerCase();
      return lower === 'yes' ? ok(true) : lower === 'no' ? ok(false) : FAIL;
    }
    case 'term_end':
      // As written: a whole date, or a year and month when the page gives no day.
      return YEAR_MONTH.test(value) ? ok(value) : isoDate(value);
    case 'text':
      return canonicalText(value, TEXT_MAX[field] ?? 300);
  }
}
