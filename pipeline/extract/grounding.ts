// PIPE-grounding: the quote rule of D-286 rule 2. No fuzzy matching (D-286 rule 4).
import type { ExtractionField } from '@citizenrun/ai';
import { FIELD_FORMAT, canonicalValue } from './canonical.ts';
import type { CanonicalValue } from './canonical.ts';

// Built from a string: two of these code points are irregular whitespace, which a pattern literal
// may not name.
const DELETED = new RegExp('\\u00AD|\\u200B|\\u200C|\\u200D|\\u2060|\\uFEFF', 'g');
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032\u2039\u203A`]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB]/g;
const DASHES = /[\u2010-\u2015\u2212]/g;
const WHITESPACE = /\s+/gu;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;
/** A skeleton key shorter than this never grounds a quote on its own. */
const SKELETON_MIN = 20;

/** NFKC; invisible characters deleted; quotes and dashes mapped to ASCII; whitespace collapsed; lower case. */
export function tightKey(s: string): string {
  return s
    .normalize('NFKC')
    .replace(DELETED, '')
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(DASHES, '-')
    .replace(WHITESPACE, ' ')
    .trim()
    .toLowerCase();
}

/** The tight key with everything but letters and digits removed. */
export function skeletonKey(s: string): string {
  return tightKey(s).replace(NOT_LETTER_OR_DIGIT, '');
}

export type TextKeys = { readonly tight: string; readonly skeleton: string };

/** Both keys of a text, computed once per text. */
export function textKeys(text: string): TextKeys {
  const tight = tightKey(text);
  return { tight, skeleton: tight.replace(NOT_LETTER_OR_DIGIT, '') };
}

/**
 * True when the quote's tight key is in the text's tight key, or its skeleton has at least 20
 * characters and is in the text's skeleton.
 */
export function isQuoteGrounded(quote: string, keys: TextKeys): boolean {
  const tight = tightKey(quote);
  if (tight !== '' && keys.tight.includes(tight)) {
    return true;
  }
  const skeleton = skeletonKey(quote);
  return skeleton.length >= SKELETON_MIN && keys.skeleton.includes(skeleton);
}

// ---------------------------------------------------------------------------------------------
// Value in quote and the grounding of one finding (D-286 rules 1, 3, 4 and 5; PIPE-grounding).

const MONTHS: readonly (readonly [string, string])[] = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may', 'may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sep'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
];

const NUMBER_WORDS: readonly string[] = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];

/** `a.m.`, `am`, `A.M`, `p. m.` ... its group is the letter a or p. */
const MERIDIEM = String.raw`([ap])(?:\.\s?m\.?|m)(?![a-z])`;
const OCLOCK = String.raw`(?:\s+o['’]clock)?`;
const HOUR_12 = String.raw`(1[0-2]|[1-9])`;
const HOUR_12_PADDED = String.raw`(1[0-2]|0?[1-9])`;
/** `h:mm a.m.`, with or without periods, optional `o'clock`, or whitespace. */
const TIME_12_MINUTES = new RegExp(
  String.raw`(?<![\d:])${HOUR_12}:([0-5]\d)${OCLOCK}\s*${MERIDIEM}`,
  'giu',
);
/** `h am`, `h pm`, `h o'clock p.m.`. */
const TIME_12_HOUR = new RegExp(String.raw`(?<![\d:])${HOUR_12}${OCLOCK}\s*${MERIDIEM}`, 'giu');
/** Zero-padded 12-hour forms accepted for meeting schedules (`06:00 PM`, `07:30 p.m.`). */
const MEETING_TIME_12_MINUTES = new RegExp(
  String.raw`(?<![\d:])${HOUR_12_PADDED}:([0-5]\d)${OCLOCK}\s*${MERIDIEM}`,
  'giu',
);
const MEETING_TIME_12_HOUR = new RegExp(
  String.raw`(?<![\d:])${HOUR_12_PADDED}${OCLOCK}\s*${MERIDIEM}`,
  'giu',
);
/** `HH:MM` on the 24-hour clock, never followed by a.m. or p.m. */
const TIME_24 = new RegExp(
  String.raw`(?<![\d:])([01]\d|2[0-3]):([0-5]\d)(?![\d:])(?!${OCLOCK}\s*${MERIDIEM})`,
  'giu',
);
const NOON = /\bnoon\b/iu;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Every time the quote mentions, as `HH:MM`; `noon` is 12:00 and `midnight` is none (P8-44). */
function timeMentions(quote: string, allowPadded12 = false): Set<string> {
  const times = new Set<string>();
  const to24 = (hour12: number, minutes: string, meridiem: string): string => {
    const base = hour12 === 12 ? 0 : hour12;
    return `${pad2(meridiem.toLowerCase() === 'p' ? base + 12 : base)}:${minutes}`;
  };
  const withMinutes = allowPadded12 ? MEETING_TIME_12_MINUTES : TIME_12_MINUTES;
  const bareHour = allowPadded12 ? MEETING_TIME_12_HOUR : TIME_12_HOUR;
  for (const match of quote.matchAll(withMinutes)) {
    times.add(to24(Number(match[1]), match[2] ?? '00', match[3] ?? 'a'));
  }
  for (const match of quote.matchAll(bareHour)) {
    times.add(to24(Number(match[1]), '00', match[2] ?? 'a'));
  }
  for (const match of quote.matchAll(TIME_24)) {
    times.add(`${match[1] ?? ''}:${match[2] ?? ''}`);
  }
  if (NOON.test(quote)) {
    times.add('12:00');
  }
  return times;
}

/**
 * The whole-dollar digits as a number not preceded by a digit, `,` or `.` and not followed by a
 * digit or by `,` and a digit, plain or with commas at every thousands position; when the cents
 * are not zero, followed directly by `.` and the two cent digits.
 */
function dollarsInQuote(cents: number, quote: string): boolean {
  const digits = String(Math.floor(cents / 100));
  const centPart = cents % 100;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const whole = grouped === digits ? digits : `(?:${digits}|${grouped})`;
  const tail = centPart === 0 ? String.raw`(?!\d|,\d)` : String.raw`(?!\d|,\d)\.${pad2(centPart)}`;
  return new RegExp(String.raw`(?<![\d,.])${whole}${tail}`, 'u').test(quote);
}

/**
 * Some date mention in the quote with the value's month and day and either its year or no year;
 * with `yearRequired`, only a mention with its year.
 */
function dateInQuote(iso: string, quote: string, yearRequired = false): boolean {
  const [y = '', mm = '', dd = ''] = iso.split('-');
  const names = MONTHS[Number(mm) - 1];
  if (names === undefined) {
    return false;
  }
  // Full or three-letter month names, with or without a period; an optional weekday before
  // changes nothing, since the mention is searched anywhere in the quote.
  const monthName = String.raw`(?<![a-z])(?:${names[0]}|${names[1]})\.?`;
  const d = String(Number(dd));
  const m = String(Number(mm));
  // <Month> <d>, <yyyy> and <Month> <d>: a year written after the day must be the value's.
  const monthDay = new RegExp(String.raw`${monthName}\s+${d}(?!\d)(?:,?\s+(\d{4})(?!\d))?`, 'giu');
  for (const match of quote.matchAll(monthDay)) {
    if (match[1] === y || (match[1] === undefined && !yearRequired)) {
      return true;
    }
  }
  const forms = [
    String.raw`(?<!\d)${d}\s+${monthName},?\s+${y}(?!\d)`, // <d> <Month> <yyyy>
    String.raw`(?<![\d/])${m}/${d}/${y}(?![\d/])`, // <m>/<d>/<yyyy>
    String.raw`(?<![\d/])${mm}/${dd}/${y}(?![\d/])`, // <mm>/<dd>/<yyyy>
    String.raw`(?<![\d-])${y}-${mm}-${dd}(?![\d-])`, // <yyyy>-<mm>-<dd>
  ];
  if (y.startsWith('20')) {
    forms.push(String.raw`(?<![\d/])${m}/${d}/${y.slice(2)}(?![\d/])`); // <m>/<d>/<yy>, yy = 20yy
  }
  return forms.some((form) => new RegExp(form, 'iu').test(quote));
}

/**
 * A month mention with the value's year: `December 2027`, `Dec. 2027`, `December, 2027`,
 * `12/2027` or `2027-12`.
 */
function monthInQuote(yearMonth: string, quote: string): boolean {
  const [y = '', mm = ''] = yearMonth.split('-');
  const names = MONTHS[Number(mm) - 1];
  if (names === undefined) {
    return false;
  }
  const m = String(Number(mm));
  const forms = [
    String.raw`(?<![a-z])(?:${names[0]}|${names[1]})\.?,?\s+${y}(?!\d)`,
    String.raw`(?<![\d/])0?${m}/${y}(?![\d/])`,
    String.raw`(?<![\d-])${y}-${mm}(?![\d-])`,
  ];
  return forms.some((form) => new RegExp(form, 'iu').test(quote));
}

/**
 * A term end as the quote writes it, its year always stated (it anchors the seat's cycle): a whole
 * date as a date mention with its year, a year and month as a month mention with its year.
 */
function termEndInQuote(value: string, quote: string): boolean {
  return value.length === 7 ? monthInQuote(value, quote) : dateInQuote(value, quote, true);
}

/** The digits as a whole token, or for 1 to 20 the English word as a whole word. */
function countInQuote(value: number, quote: string): boolean {
  const digits = escapeRegExp(String(value));
  if (new RegExp(String.raw`(?<![\d.,])${digits}(?!\d)`, 'u').test(quote)) {
    return true;
  }
  const word = Number.isInteger(value) ? NUMBER_WORDS[value - 1] : undefined;
  return word !== undefined && new RegExp(String.raw`\b${word}\b`, 'iu').test(quote);
}

/** A word that states a vacancy (PIPE-grounding step 3, `vacant_seats`). */
const VACANCY_WORD = /vacan|unfilled|open seat/u;

/** A word (a pattern) starting at a word boundary, case-insensitive. */
function hasWord(quote: string, pattern: string): boolean {
  return new RegExp(String.raw`\b${pattern}`, 'iu').test(quote);
}

function hasAnyWord(quote: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => hasWord(quote, pattern));
}

const PAY_PERIOD_WORDS: Readonly<Record<string, readonly string[]>> = {
  year: [
    'annual',
    String.raw`per\s+year\b`,
    String.raw`a\s+year\b`,
    String.raw`each\s+year\b`,
    String.raw`every\s+year\b`,
    String.raw`yearly\b`,
    String.raw`per\s+annum\b`,
  ],
  month: ['month'],
  meeting: ['meeting'],
};

const PAY_PERIOD_SLASH: Readonly<Record<string, RegExp>> = {
  year: /\/\s*(?:year|yr\.?)(?![a-z])/iu,
  month: /\/\s*mo\.?(?![a-z])/iu,
};

const BENEFIT_WORDS: Readonly<Record<string, readonly string[]>> = {
  health: ['health', 'medical', 'dental', 'insurance'],
  retirement: ['retirement', 'pension'],
  other: ['benefit'],
};

const NO_BENEFITS: readonly string[] = [
  String.raw`no\s+benefits\b`,
  String.raw`not\s+eligible\s+for\s+benefits\b`,
];

function anyTimeIn(times: ReadonlySet<string>, from: string, to: string): boolean {
  return [...times].some((time) => time >= from && time <= to);
}

function meetingTimeSupported(kind: string, quote: string, times: ReadonlySet<string>): boolean {
  switch (kind) {
    case 'daytime':
      return (
        anyTimeIn(times, '07:00', '16:59') || hasAnyWord(quote, ['morning', 'afternoon', 'daytime'])
      );
    case 'evenings':
      return anyTimeIn(times, '17:00', '23:59') || hasWord(quote, 'evening');
    case 'weekends':
      return hasAnyWord(quote, ['saturday', 'sunday', 'weekend']);
    default:
      return false;
  }
}

/** True when the quote, as written, states the canonical value (PIPE-grounding step 3; D-286 rule 3). */
export function valueInQuote(
  field: ExtractionField,
  value: CanonicalValue,
  quote: string,
): boolean {
  switch (FIELD_FORMAT[field]) {
    case 'dollars':
      return typeof value === 'number' && dollarsInQuote(value, quote);
    case 'date':
      return typeof value === 'string' && dateInQuote(value, quote);
    case 'term_end':
      return typeof value === 'string' && termEndInQuote(value, quote);
    case 'time':
      return typeof value === 'string' && timeMentions(quote).has(value);
    case 'integer':
    case 'number':
      if (typeof value !== 'number' || !countInQuote(value, quote)) {
        return false;
      }
      // A vacancy count also needs a word that states the vacancy.
      return field !== 'vacant_seats' || VACANCY_WORD.test(tightKey(quote));
    case 'pay_period': {
      const words = typeof value === 'string' ? PAY_PERIOD_WORDS[value] : undefined;
      const slash = typeof value === 'string' ? PAY_PERIOD_SLASH[value] : undefined;
      return (
        (words !== undefined && hasAnyWord(quote, words)) ||
        (slash !== undefined && slash.test(quote))
      );
    }
    case 'meeting_times': {
      if (!Array.isArray(value) || value.length === 0) {
        return false;
      }
      const times = timeMentions(quote, true);
      return value.every((kind: string) => meetingTimeSupported(kind, quote, times));
    }
    case 'benefits': {
      if (!Array.isArray(value)) {
        return false;
      }
      if (value.length === 0) {
        return hasAnyWord(quote, NO_BENEFITS);
      }
      return value.every((kind: string) => {
        const words = BENEFIT_WORDS[kind];
        return words !== undefined && hasAnyWord(quote, words);
      });
    }
    case 'full_time':
      if (value === true) return hasWord(quote, String.raw`full(?:-|\s+)time`);
      if (value === false) return hasWord(quote, String.raw`part(?:-|\s+)time`);
      return false;
    case 'text': {
      if (typeof value !== 'string') {
        return false;
      }
      const needle = tightKey(value);
      return needle !== '' && tightKey(quote).includes(needle);
    }
  }
}

export type GroundResult =
  | { readonly kept: true; readonly value: CanonicalValue; readonly scanned: boolean }
  | {
      readonly kept: false;
      readonly reason: 'value_format' | 'not_grounded' | 'value_not_in_quote';
    };

/**
 * Canonicalises the raw value; grounds the quote against the keys of the text that was sent, never
 * a re-fetch (rule 1), or, when `keys` is null (a native PDF), skips grounding and marks the value
 * scanned (rule 5); then checks that the value comes from the quote (rule 3). No fuzzy matching.
 */
export function groundFinding(
  field: ExtractionField,
  raw: string,
  quote: string,
  keys: TextKeys | null,
): GroundResult {
  const canonical = canonicalValue(field, raw);
  if (!canonical.ok) {
    return { kept: false, reason: 'value_format' };
  }
  if (keys !== null && !isQuoteGrounded(quote, keys)) {
    return { kept: false, reason: 'not_grounded' };
  }
  if (!valueInQuote(field, canonical.value, quote)) {
    return { kept: false, reason: 'value_not_in_quote' };
  }
  return { kept: true, value: canonical.value, scanned: keys === null };
}
