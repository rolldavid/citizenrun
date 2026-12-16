// What the native roll-call parsers share (DATA-records-daily, D-945): the documents a reader hands
// a parser, the context the parsers read the dump's ids from, and small readers of the formats the
// legislatures publish in. A parser reads the documents it is given and fetches nothing; each roll
// call it reads becomes the Open States dump decoders' rows through the own-site parsers'
// `assembleRows`, so a native roll call is linked, counted and reconciled exactly as theirs are.
import type { OwnSiteContext, OwnSiteSession } from '../common.ts';

/** One document a reader fetched for a parser: the URL it was read from and its text. */
export type NativeDocument = {
  readonly url: string;
  /** The body as text; a PDF is handed over as its text items (`pdfItemLines`). */
  readonly body: string;
};

/** The own-site context without the single URL: a native parser reads several documents. */
export type NativeContext = Omit<OwnSiteContext, 'url'>;

/** The documents whose URL matches `pattern`, in the order given. */
export function documentsMatching(
  documents: readonly NativeDocument[],
  pattern: RegExp,
): NativeDocument[] {
  return documents.filter((doc) => pattern.test(doc.url));
}

/** Each run of white space (non-breaking spaces included) as one space, trimmed. */
export function squash(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/**
 * One line of comma-separated values: fields optionally in double quotes, a doubled quote inside
 * quotes standing for one. The line has no line break of its own.
 */
export function csvFields(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < line.length) {
    const ch = line[i] ?? '';
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(field);
      field = '';
    } else {
      field += ch;
    }
    i += 1;
  }
  out.push(field);
  return out;
}

/** The text's lines without their line endings (LF or CRLF), blank lines dropped. */
export function textLines(text: string): string[] {
  return text.split(/\r?\n/u).filter((line) => line.trim() !== '');
}

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const two = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of a year, month and day, or null when they name no calendar day. */
export function isoDay(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`;
}

/** `4/9/2025` or `04/09/2025` as `2025-04-09`, or null. */
export function usDate(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value.trim());
  if (match === null) return null;
  return isoDay(Number(match[3]), Number(match[1]), Number(match[2]));
}

/**
 * A date with its month named in full or cut to three letters (`FEBRUARY 12, 2026`,
 * `Nov 10, 2026`) as `YYYY-MM-DD`, or null.
 */
export function namedMonthDate(value: string): string | null {
  const match = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})\b/u.exec(value);
  if (match === null) return null;
  const word = (match[1] ?? '').toLowerCase();
  const month =
    MONTHS[word] ?? Object.entries(MONTHS).find(([name]) => name.slice(0, 3) === word)?.[1];
  if (month === undefined) return null;
  return isoDay(Number(match[3]), month, Number(match[2]));
}

/**
 * The dump's session of a roll call: the one session whose dates hold the vote date among those
 * `candidate` accepts, else the one session whose identifier is `preferred`, else none.
 */
export function sessionFor(
  sessions: readonly OwnSiteSession[],
  date: string,
  candidate: (session: OwnSiteSession) => boolean,
  preferred: string | null,
): OwnSiteSession | null {
  const holding = sessions.filter(
    (s) =>
      candidate(s) &&
      (s.start === null || s.start.slice(0, 10) <= date) &&
      (s.end === null || date <= s.end.slice(0, 10)),
  );
  if (holding.length === 1) return holding[0] ?? null;
  if (preferred === null) return null;
  const named = sessions.filter((s) => s.identifier === preferred);
  return named.length === 1 ? (named[0] ?? null) : null;
}

/** A measure's identifier as the dump writes it: the type letters, one space, the number. */
export function measureId(type: string, number: string | number): string | null {
  const n = Number(number);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const letters = type.toUpperCase().replace(/[^A-Z]/gu, '');
  return letters === '' ? null : `${letters} ${String(n)}`;
}
