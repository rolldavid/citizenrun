// The validity rules of a minutes item that need no second pass (PIPE-records-minutes V3, V5, V6
// and the dates of V8): which motions are final, the tally an outcome sentence states, whether an
// extracted text reads like a scan, and the date a link names. Pure: no clock, network or bucket.

/** V3: a word that names a motion disposing of the item in its favour. */
export const PASSAGE_WORDS =
  /\b(approve|approved|adopt|adopted|pass|passed|enact|ratify|accept|award|authorize|authorise)\b/i;

/** V3: a word that makes a motion anything but final passage. */
export const NOT_FINAL_WORDS =
  /\b(deny|denied|reject|table|tabled|postpone|continue|continued|defer|refer|remand|amend|amendment|substitute|reconsider|rescind|recess|adjourn)\b/i;

export type MinutesMotionKind = 'passage' | 'not_final';

/**
 * V3: `passage` when the motion quote holds a passage word and none of the words that deny,
 * postpone, refer, amend or end the meeting; anything else is `not_final` (a "no" on a motion to
 * deny never reaches a row).
 */
export function minutesMotionKind(motionQuote: string): MinutesMotionKind {
  return PASSAGE_WORDS.test(motionQuote) && !NOT_FINAL_WORDS.test(motionQuote)
    ? 'passage'
    : 'not_final';
}

const TALLY = /(\d+)\s*(?:-|to|–)\s*(\d+)/;

/** V5: the yes and no counts an outcome sentence states (`carried 4-1`), or null when it states none. */
export function statedTally(outcomeQuote: string): { yes: number; no: number } | null {
  const match = TALLY.exec(outcomeQuote);
  if (match === null) return null;
  return { yes: Number(match[1]), no: Number(match[2]) };
}

/** The least share of whitespace tokens made of letters or digits a text needs (V6). */
export const OCR_MIN_WORD_SHARE = 0.6;

const EDGE_PUNCTUATION = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
const WORD = /^[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*$/u;

/**
 * V6: true when fewer than 60% of the text's whitespace tokens are made of letters or digits
 * (a token's leading and trailing punctuation set aside), the mark of a scrambled text layer.
 * An empty text is suspect.
 */
export function ocrSuspect(text: string): boolean {
  const tokens = text.split(/\s+/u).filter((token) => token !== '');
  if (tokens.length === 0) return true;
  const words = tokens.filter((token) => WORD.test(token.replace(EDGE_PUNCTUATION, ''))).length;
  return words / tokens.length < OCR_MIN_WORD_SHARE;
}

/**
 * A printed name as two passes are compared on it: NFKC, inner spaces collapsed, trimmed, lower
 * case, trailing punctuation dropped. Never used to link a person (minutes-people does that).
 */
export function minutesNameKey(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[.,;:]+$/u, '')
    .toLowerCase();
}

/** The first `max` code points of `value`, cut back to the last space when longer. */
export function cutAtWord(value: string, max: number): string {
  const points = Array.from(value);
  if (points.length <= max) return value;
  const head = points.slice(0, max).join('');
  const space = head.lastIndexOf(' ');
  return (space > 0 ? head.slice(0, space) : head).trimEnd();
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** `YYYY-MM-DD` when the parts name a real calendar day from 1990 to 2099, else null. */
export function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const ISO_FORM = /(?<![0-9])(19|20)(\d{2})[-_./](\d{1,2})[-_./](\d{1,2})(?![0-9])/;
const COMPACT_FORM = /(?<![0-9])(19|20)(\d{2})(\d{2})(\d{2})(?![0-9])/;
const US_FORM = /(?<![0-9])(\d{1,2})[-_./](\d{1,2})[-_./](\d{4}|\d{2})(?![0-9])/;
const MONTH_FIRST =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?[\s_-]*(\d{1,2})(?:st|nd|rd|th)?,?[\s_-]*(\d{4})\b/i;
const DAY_FIRST =
  /\b(\d{1,2})(?:st|nd|rd|th)?[\s_-]*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?[\s_-]*(\d{4})\b/i;

/**
 * The date a link's anchor or URL names, or null: `2026-01-05` (or with `_`, `.` or `/`),
 * `20260105`, `1/5/2026` and `1-5-26` (month first), `January 5, 2026`, `Jan 5 2026`, `5 January 2026`.
 * The first form found in that order wins; a form that names no real day is passed over.
 */
export function linkDate(value: string): string | null {
  let text = value;
  try {
    text = decodeURIComponent(value);
  } catch {
    // A malformed escape: the value is read as written.
  }
  const iso = ISO_FORM.exec(text);
  if (iso !== null) {
    const date = isoDate(Number(`${iso[1] ?? ''}${iso[2] ?? ''}`), Number(iso[3]), Number(iso[4]));
    if (date !== null) return date;
  }
  const month = MONTH_FIRST.exec(text);
  if (month !== null) {
    const date = isoDate(
      Number(month[3]),
      MONTHS[(month[1] ?? '').toLowerCase()] ?? 0,
      Number(month[2]),
    );
    if (date !== null) return date;
  }
  const day = DAY_FIRST.exec(text);
  if (day !== null) {
    const date = isoDate(Number(day[3]), MONTHS[(day[2] ?? '').toLowerCase()] ?? 0, Number(day[1]));
    if (date !== null) return date;
  }
  const us = US_FORM.exec(text);
  if (us !== null) {
    const year = (us[3] ?? '').length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
    const date = isoDate(year, Number(us[1]), Number(us[2]));
    if (date !== null) return date;
  }
  const compact = COMPACT_FORM.exec(text);
  if (compact !== null) {
    const date = isoDate(
      Number(`${compact[1] ?? ''}${compact[2] ?? ''}`),
      Number(compact[3]),
      Number(compact[4]),
    );
    if (date !== null) return date;
  }
  return null;
}

/** The day `months` calendar months before `today` (`YYYY-MM-DD`), clamped to the month's end. */
export function monthsBefore(today: string, months: number): string {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const total = year * 12 + (month - 1) - months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}
