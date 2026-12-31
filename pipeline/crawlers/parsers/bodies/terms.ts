// Term dates as a governing body's page writes them: `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as precise
// as written, never completed by guess (a year alone stays a year). Pure.

const MONTH_NAMES: readonly string[] = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;

/** One date as a page writes it: numeric, a month name with or without a day, or a year alone. */
export const WRITTEN_DATE = String.raw`(?:\d{1,2}/\d{1,2}/(?:\d{4}|\d{2})(?![\d/])|(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01])-(?:19|20)\d{2}(?![\d-])|\d{4}-\d{2}-\d{2}|${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|${MONTH},?\s+\d{4}|\d{1,2}/\d{4}(?![\d/])|(?:0?[1-9]|1[0-2])-(?:19|20)\d{2}(?![\d-])|(?:19|20)\d{2}(?!\d)(?!-\d{2}-\d))`;

const YEAR_MIN = 1950;
const YEAR_MAX = 2100;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function monthOf(name: string): number | null {
  const index = MONTH_NAMES.indexOf(name.slice(0, 3).toLowerCase());
  return index === -1 ? null : index + 1;
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysIn(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function yearOk(y: number): boolean {
  return Number.isInteger(y) && y >= YEAR_MIN && y <= YEAR_MAX;
}

function full(y: number, m: number, d: number): string | null {
  if (!yearOk(y) || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return `${String(y)}-${pad2(m)}-${pad2(d)}`;
}

function monthOnly(y: number, m: number): string | null {
  if (!yearOk(y) || m < 1 || m > 12) return null;
  return `${String(y)}-${pad2(m)}`;
}

/**
 * One written date as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, as precise as written; a two-digit year
 * after a day and month is read in the 2000s, as the date check of PIPE-grounding reads it. Null
 * when the text is not one date.
 */
export function writtenDate(raw: string): string | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  let match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(text);
  if (match !== null) {
    const year = (match[3] ?? '').length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    return full(year, Number(match[1]), Number(match[2]));
  }
  match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match !== null) return full(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})-(\d{1,2})-((?:19|20)\d{2})$/.exec(text);
  if (match !== null) return full(Number(match[3]), Number(match[1]), Number(match[2]));
  match = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(text);
  if (match !== null) {
    const month = monthOf(match[1] ?? '');
    return month === null ? null : full(Number(match[3]), month, Number(match[2]));
  }
  match = /^([a-z]+)\.?,?\s+(\d{4})$/i.exec(text);
  if (match !== null) {
    const month = monthOf(match[1] ?? '');
    return month === null ? null : monthOnly(Number(match[2]), month);
  }
  match = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (match !== null) return monthOnly(Number(match[2]), Number(match[1]));
  match = /^(\d{1,2})-((?:19|20)\d{2})$/.exec(text);
  if (match !== null) return monthOnly(Number(match[2]), Number(match[1]));
  match = /^(\d{4})$/.exec(text);
  if (match !== null) return yearOk(Number(match[1])) ? (match[1] ?? null) : null;
  return null;
}

/** True when the written date `a` is not after `b`, compared at the precision both share. */
export function notAfter(a: string, b: string): boolean {
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) <= b.slice(0, n);
}

export type WrittenTerm = { readonly start: string | null; readonly end: string | null };
export type TermDatePrecision = 'year' | 'month' | 'day';

/** Returns the exact precision of a parsed `YYYY`, `YYYY-MM`, or `YYYY-MM-DD` date string. */
export function termDatePrecision(value: string | null): TermDatePrecision | null {
  if (value === null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return 'day';
  if (/^\d{4}-\d{2}$/u.test(value)) return 'month';
  if (/^\d{4}$/u.test(value)) return 'year';
  return null;
}

/**
 * Strips non-term metadata clauses whose years must never be mistaken for a term start or end:
 * - Completed board-member training dates (e.g. Pennoyer "Completed OMA/PDLT Training: 2024");
 * - Photo credits / photo years (e.g. "Photo 2024", "Headshot taken 2023").
 */
const NON_TERM_DATE_CLAUSE_RE =
  /\b(?:(?:completed|finished)\s+(?:[a-z0-9/&-]+\s+){0,4}training(?:\s*(?::|-|\bon\b|\bin\b))?\s*(?:[a-z]+\.?\s+\d{1,2},?\s+)?(?:19|20)\d{2}|(?:[a-z0-9/&-]+\s+){0,3}training\s+(?:completed|taken|date)(?:\s*(?::|-|\bon\b|\bin\b))?\s*(?:[a-z]+\.?\s+\d{1,2},?\s+)?(?:19|20)\d{2}|(?:photo|headshot|picture|portrait)(?:\s*(?:taken|updated|courtesy|credit|from|in|:|-))?\s*(?:[a-z]+\.?\s+\d{1,2},?\s+)?(?:19|20)\d{2})\b/giu;

/**
 * Joins a 4-digit year split after the third digit ONLY inside an explicit term label
 * (e.g. Rutland `Term Expires: 202 7` or `Term: 202 5 - 202 9` produced by adjacent spans).
 */
const SPLIT_TERM_YEAR_RE = /\b(20[1-4])\s+(\d)\b/gu;
const EXPLICIT_TERM_LABEL_RE =
  /\b(?:term(?:\s+of\s+office)?|expires?|expiration|ends?|ending|through|thru|until)\b/iu;

export function normalizeTermLabelText(raw: string): string {
  const cleaned = raw
    .replace(/\s+/gu, ' ')
    .replace(NON_TERM_DATE_CLAUSE_RE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (EXPLICIT_TERM_LABEL_RE.test(cleaned)) {
    return cleaned.replace(SPLIT_TERM_YEAR_RE, '$1$2');
  }
  return cleaned;
}

/**
 * Extracts a member's historical "service since" year/date (e.g. "Serving since 2018",
 * "Board member since 2020", "On the board since 2019") separately from current term endpoints
 * so long-service dates are never mistaken for a current term start or end.
 */
const SERVICE_SINCE_RE = new RegExp(
  String.raw`\b(?:(?:board\s+)?member\s+since|on\s+(?:the\s+)?board\s+since|serv(?:ed|es|ing)\s+since|elected\s+since|in\s+office\s+since)\b\s*(?:on|in|:|-)?\s*(${WRITTEN_DATE})`,
  'iu',
);

export function extractServiceSince(raw: string): string | null {
  const cleaned = normalizeTermLabelText(raw);
  const m = SERVICE_SINCE_RE.exec(cleaned);
  return m?.[1] !== undefined ? writtenDate(m[1]) : null;
}

const RANGE_SEPARATOR = String.raw`\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b|\buntil\b)\s*`;
const DATE_GROUP = `(${WRITTEN_DATE})`;

/** `Term: 2023 – 2027`, `Serving 1/3/2023 to 1/5/2027`: a start and an end. */
const RANGE = new RegExp(
  String.raw`\b(?:current\s+)?(?:term(?:\s+of\s+office)?|serv(?:es|ing)|in\s+office)\b[^.;|]{0,20}?${DATE_GROUP}${RANGE_SEPARATOR}${DATE_GROUP}`,
  'iu',
);
/** A cell or line that is only a range: `2023-2027`, `Jan 2023 – Dec 2026`. */
const BARE_RANGE = new RegExp(String.raw`^${DATE_GROUP}${RANGE_SEPARATOR}${DATE_GROUP}$`, 'iu');
/** A parenthetical date range: `Trustee Area 4 (2024–2028)`, `Director (Jan 2024 - Dec 2028)`. */
const PAREN_RANGE = new RegExp(
  String.raw`\(\s*${DATE_GROUP}${RANGE_SEPARATOR}${DATE_GROUP}\s*\)`,
  'iu',
);
/** A trailing range after an explicit inline separator: `Seat 3 | 2024–2028`, `Trustee | 11-20-2024 to 11-2028`. */
const SEPARATED_RANGE = new RegExp(
  String.raw`(?:[|•·—–]|\s-\s)\s*${DATE_GROUP}${RANGE_SEPARATOR}${DATE_GROUP}\s*$`,
  'iu',
);
/** `Term: 2025-28`, `2024–27`: 4-digit start year paired with a 2-digit end year in the same century. */
const SHORT_END_YEAR_RANGE =
  /\b(?:(?:current\s+)?(?:term(?:\s+of\s+office)?|serv(?:es|ing)|in\s+office)\b[^.;|]{0,20}?)?((?:19|20)\d{2})\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*(\d{2})(?!\d|\/|-)/iu;
/** `Term expires December 2026`, `Term ends: 12/31/2026`, `Term Exp.: 2028`, `Appointment ending 12/2026`, `serving through 2027`. */
const END = new RegExp(
  String.raw`\b(?:(?:current\s+)?(?:term(?:\s+of\s+office)?|appointment)\s*(?:(?:will\s+)?expires?|expiration(?:\s+date)?|exp\b\.?|(?:will\s+)?ends?|ending)|expires|exp\b\.?|serv(?:es|ing)\s+(?:through|thru|until)|term\s*:?\s*(?:through|thru|until|ends?|expires?))(?![a-z])\s*(?:on|in|:|-)?\s*${DATE_GROUP}`,
  'iu',
);
/** `Term: 2028`, `Term: June 30, 2028`, `Term: 06/30/27` when a single future date follows `Term:`. */
const TERM_SINGLE_END = new RegExp(
  String.raw`\b(?:current\s+)?term(?:\s+of\s+office)?\s*:\s*${DATE_GROUP}(?!\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b|\buntil\b))`,
  'iu',
);
/** `Term began January 2023`, `took office December 2022`, `assumed office 2023`, `in office since 2019`, `sworn in 1/3/2023`. */
const START = new RegExp(
  String.raw`\b(?:term\s*(?:began|begins|start(?:s|ed)?)|took\s+office|assumed\s+office|in\s+office\s+since|serving\s+since|sworn\s+in)\b\s*(?:on|in|:|-)?\s*${DATE_GROUP}`,
  'iu',
);

/**
 * The term a line of text states: a range after `term`, `serving` or `in office`, a cell that is
 * only a range, a parenthetical or separator-delimited date range, or an end (`term expires`) and
 * a start (`took office`) stated apart. Either side is null when not stated; null when neither is,
 * or when the end is before the start.
 */
export function termFromText(raw: string): WrittenTerm | null {
  const text = normalizeTermLabelText(raw);
  if (text === '') return null;
  const range =
    RANGE.exec(text) ??
    BARE_RANGE.exec(text) ??
    PAREN_RANGE.exec(text) ??
    SEPARATED_RANGE.exec(text);
  let start: string | null = null;
  let end: string | null = null;
  if (range !== null) {
    start = writtenDate(range[1] ?? '');
    end = writtenDate(range[2] ?? '');
  } else {
    const shortRange = SHORT_END_YEAR_RANGE.exec(text);
    const shortStart = shortRange?.[1] ?? null;
    const shortEndTwo = shortRange?.[2] ?? null;
    if (shortStart !== null && shortEndTwo !== null) {
      const startNum = Number(shortStart);
      const endTwo = Number(shortEndTwo);
      const startTwo = startNum % 100;
      const century = Math.floor(startNum / 100) * 100;
      const endNum = century + endTwo;
      // Avoid confusing YYYY-MM (months 01..12) with a 2-digit end year unless the text explicitly
      // labels a term range and the end year exceeds the start year by 1..12 years.
      const hasTermPrefix = /\b(?:term|serv(?:es|ing)|in\s+office)\b/iu.test(text);
      if (
        endNum > startNum &&
        endNum - startNum <= 12 &&
        (endTwo > 12 || (hasTermPrefix && startTwo >= 13))
      ) {
        start = shortStart;
        end = String(endNum);
      }
    }
    if (start === null && end === null) {
      const ends = END.exec(text) ?? TERM_SINGLE_END.exec(text);
      const starts = START.exec(text);
      end = ends === null ? null : writtenDate(ends[1] ?? '');
      start = starts === null ? null : writtenDate(starts[1] ?? '');
    }
  }
  if (start === null && end === null) return null;
  if (start !== null && end !== null && !notAfter(start, end)) return null;
  return { start, end };
}
