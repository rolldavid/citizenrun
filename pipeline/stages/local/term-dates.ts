// Precision-preserving term date parsing and display helpers for local rosters.
// Keeps year-only (`YYYY`) and month-only (`YYYY-MM`) dates at their true written precision
// without ever fabricating a month or day (such as `-12-31`), while keeping full-date keys
// separate so record IDs (`officeKey|personKey|since`) remain stable.
import { z } from 'zod';

export type TermDatePrecision = 'day' | 'month' | 'year';

export type ParsedTermDate = {
  /** Exact normalized written date: `YYYY-MM-DD`, `YYYY-MM`, or `YYYY`. */
  readonly value: string;
  readonly precision: TermDatePrecision;
  readonly year: number;
};

export type TermSpan = {
  /** Full ISO date only (`YYYY-MM-DD`), safe for existing `since` / `term_end` columns and IDs. */
  readonly fullDate: string | null;
  /** Written date preserved at its true precision (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`). */
  readonly written: string | null;
  readonly precision: TermDatePrecision | null;
  /** Four-digit year component (`since_year` / `term_end_year`), even when month/day are absent. */
  readonly year: number | null;
};

const IsoDateSchema = z.iso.date();
const YEAR_ONLY_RE = /^(\d{4})$/u;
const YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/u;
const MIN_YEAR = 1700;
const MAX_YEAR = 2200;

const MONTH_NAMES = [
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
] as const;

function validYear(raw: string): number | null {
  const year = Number(raw);
  return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}

/**
 * Parses a written roster date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) and returns its value,
 * exact precision, and four-digit year. Never fabricates a missing month or day.
 */
export function parseTermDate(value: string | null | undefined): ParsedTermDate | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;

  if (IsoDateSchema.safeParse(trimmed).success) {
    const year = validYear(trimmed.slice(0, 4));
    return year === null ? null : { value: trimmed, precision: 'day', year };
  }

  const ym = YEAR_MONTH_RE.exec(trimmed);
  if (ym?.[1] !== undefined) {
    const year = validYear(ym[1]);
    return year === null ? null : { value: trimmed, precision: 'month', year };
  }

  const y = YEAR_ONLY_RE.exec(trimmed);
  if (y?.[1] !== undefined) {
    const year = validYear(y[1]);
    return year === null ? null : { value: trimmed, precision: 'year', year };
  }

  return null;
}

/**
 * Resolves a written term date into both its full-date value (null for year/month-only inputs so
 * record IDs using `since` never fork) and its preserved written value, precision, and year.
 */
export function preserveTermDate(value: string | null | undefined): TermSpan {
  const parsed = parseTermDate(value);
  if (parsed === null) {
    return { fullDate: null, written: null, precision: null, year: null };
  }
  return {
    fullDate: parsed.precision === 'day' ? parsed.value : null,
    written: parsed.value,
    precision: parsed.precision,
    year: parsed.year,
  };
}

/**
 * Evaluates whether a written term start/end pair is active on `today` (`YYYY-MM-DD`),
 * comparing at each bound's own precision without fabricating days.
 */
export function isTermActiveOn(
  term: {
    readonly termStart?: string | null | undefined;
    readonly termEnd?: string | null | undefined;
  },
  today: string,
): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  const start = parseTermDate(term.termStart);
  if (start !== null && start.value > today.slice(0, start.value.length)) {
    return false;
  }
  const end = parseTermDate(term.termEnd);
  if (end !== null && end.value < today.slice(0, end.value.length)) {
    return false;
  }
  return true;
}

/**
 * Formats a parsed term end date cleanly for display at its stated precision
 * (`"through 2028"`, `"through December 2028"`, `"through December 31, 2028"`).
 */
export function formatTermEndDisplay(value: string | null | undefined): string | null {
  const parsed = parseTermDate(value);
  if (parsed === null) return null;
  if (parsed.precision === 'year') {
    return `through ${String(parsed.year)}`;
  }
  const monthIdx = Number(parsed.value.slice(5, 7)) - 1;
  const month = MONTH_NAMES[monthIdx];
  if (month === undefined) return null;
  if (parsed.precision === 'month') {
    return `through ${month} ${String(parsed.year)}`;
  }
  const day = Number(parsed.value.slice(8, 10));
  return `through ${month} ${String(day)}, ${String(parsed.year)}`;
}
