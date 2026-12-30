// Massachusetts Representative Town Meeting member readers for towns publishing official
// town-clerk PDF rosters:
// 1. Wellesley (`www.wellesleyma.gov/DocumentCenter/View/54743`): November 16, 2026 roll-call
//    sheet covering 8 precincts (Precinct A through Precinct H, 240 seats). Extracts ONLY
//    precinct and member name; vote columns are strictly ignored and never retained.
// 2. Milton (`www.miltonma.gov/DocumentCenter/View/10280`): Town Meeting member roll covering
//    10 precincts (Precinct 1 through Precinct 10, 279 seats) with term expiration years.
//    CRITICAL PRIVACY RULE: Milton's PDF prints member home street addresses. The reader streams
//    the PDF strictly in memory (`transientStream: true`, never caching a raw copy), extracts
//    ONLY precinct, member name, and term year (discarding all address columns at parse), omits
//    resigned/vacated footnote rows, and excludes Ex-Officio members who sit by virtue of office.
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ma-wellesley-town-meeting', 'ma-milton-town-meeting'] as const;

export const MA_WELLESLEY_TOWN_MEETING_URL =
  'https://www.wellesleyma.gov/DocumentCenter/View/54743';
export const MA_WELLESLEY_TOWN_MEETING_AS_OF = '2026-11-16';
export const MA_WELLESLEY_MIN_MEMBERS = 200;

export const MA_MILTON_TOWN_MEETING_URL = 'https://www.miltonma.gov/DocumentCenter/View/10280';
export const MA_MILTON_MIN_MEMBERS = 220;

export const MA_WELLESLEY_TOWN_MEETING: DirectorySource = {
  key: 'ma-wellesley-town-meeting',
  state: 'MA',
  name: 'Town of Wellesley Town Meeting Members',
  publisher: 'Town of Wellesley, Massachusetts',
  url: MA_WELLESLEY_TOWN_MEETING_URL,
  hosts: ['www.wellesleyma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Wellesley DocumentCenter PDF listing elected Town Meeting Members across Precincts A through H; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-28',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Streams Wellesley Town Meeting roll-call PDF strictly in memory and extracts ONLY member name and precinct (Precinct A through Precinct H). Vote columns are never read or retained.',
};

export const MA_MILTON_TOWN_MEETING: DirectorySource = {
  key: 'ma-milton-town-meeting',
  state: 'MA',
  name: 'Town of Milton Town Meeting Members',
  publisher: 'Town of Milton, Massachusetts',
  url: MA_MILTON_TOWN_MEETING_URL,
  hosts: ['www.miltonma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Milton DocumentCenter PDF listing elected Town Meeting Members across Precincts 1 through 10; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-28',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Milton Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and printed term expiration year, discards all home address columns at parse, omits resigned footnote rows, and excludes Ex-Officio members.',
};

const MAX_PDF_BYTES = 15_000_000;
const SAME_LINE_PT = 2.5;
const IsoDateSchema = z.iso.date();

const WELLESLEY_PRECINCT_RE = /^[A-H]$/u;
const MILTON_PRECINCT_WORDS: Readonly<Record<string, string>> = {
  ONE: '1',
  TWO: '2',
  THREE: '3',
  FOUR: '4',
  FIVE: '5',
  SIX: '6',
  SEVEN: '7',
  EIGHT: '8',
  NINE: '9',
  TEN: '10',
};
const MILTON_PRECINCT_RE =
  /^PRECINCT\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|10|[1-9])\b/iu;
const MILTON_TERM_RE = /^TERM\s+EXPIRES\s+([A-Z]+)\s+(20\d\d)\b/iu;
const MILTON_EX_OFFICIO_RE = /^Ex[- ]?Officio(?:\s+Members?)?$/iu;
const MILTON_RESIGNED_FOOTNOTE_RE = /\b(?:resign(?:ed|ing)?|deceased|vacat(?:ed|ing))\b/iu;

const MONTH_NUMBER: Readonly<Record<string, string>> = {
  JANUARY: '01',
  FEBRUARY: '02',
  MARCH: '03',
  APRIL: '04',
  MAY: '05',
  JUNE: '06',
  JULY: '07',
  AUGUST: '08',
  SEPTEMBER: '09',
  OCTOBER: '10',
  NOVEMBER: '11',
  DECEMBER: '12',
};

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unfilled|unknown|tbd|tba|pending|none|open|precinct|first\s+name|last\s+name|ex[- ]?officio|total)\b/iu;

type PdfLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupPdfLines(items: readonly PdfItem[]): PdfLine[] {
  const sorted = [...items]
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const line = groups.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (line === undefined) groups.push([item]);
    else line.push(item);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    return { y: g[0]?.y ?? 0, items: g };
  });
}

function cleanMemberName(raw: string): string {
  return words(raw.replace(/^[*†‡#]+\s*/u, '').replace(/\s*[*†‡#]+$/u, ''));
}

/**
 * Parses Wellesley's Town Meeting roll-call PDF pages into `DirectoryRow` records.
 * Strictly reads ONLY the Precinct (`A`–`H`), First Name, and Last Name columns (`x < 245`).
 * All vote columns (`x >= 245`) are ignored and never appear in any output field or quote.
 */
export function parseWellesleyTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string;
    readonly minExpected?: number;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const asOf = source.asOf ?? MA_WELLESLEY_TOWN_MEETING_AS_OF;
  const minExpected = source.minExpected ?? MA_WELLESLEY_MIN_MEMBERS;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    // Determine column cutoffs dynamically from the page header when present, falling back to
    // Wellesley's standard DocumentCenter table coordinates.
    let firstX = 85;
    let lastX = 165;
    let voteCutoffX = 245;

    for (const line of lines) {
      const hdrPrecinct = line.items.find((it) => /^precinct$/iu.test(words(it.str)));
      const hdrFirst = line.items.find((it) => /^first\s+name$/iu.test(words(it.str)));
      const hdrLast = line.items.find((it) => /^last\s+name$/iu.test(words(it.str)));
      if (hdrPrecinct !== undefined && hdrFirst !== undefined && hdrLast !== undefined) {
        firstX = Math.max(hdrPrecinct.x + 20, hdrFirst.x - 10);
        lastX = hdrLast.x - 8;
        voteCutoffX = hdrLast.x + 75;
        break;
      }
    }

    for (const line of lines) {
      // Strictly drop every token at or past the vote columns before reading anything else.
      const safeItems = line.items.filter((it) => it.x < voteCutoffX);
      const precinctTok = words(
        safeItems
          .filter((it) => it.x < firstX)
          .map((it) => it.str)
          .join(' '),
      );
      if (!WELLESLEY_PRECINCT_RE.test(precinctTok)) continue;

      const firstName = cleanMemberName(
        safeItems
          .filter((it) => it.x >= firstX && it.x < lastX)
          .map((it) => it.str)
          .join(' '),
      );
      const lastName = cleanMemberName(
        safeItems
          .filter((it) => it.x >= lastX)
          .map((it) => it.str)
          .join(' '),
      );
      if (firstName === '' || lastName === '') continue;

      const fullRaw = words(`${firstName} ${lastName}`);
      if (BLOCKED_NAME_RE.test(fullRaw)) {
        unread.push(`Precinct ${precinctTok} | ${fullRaw}`);
        continue;
      }
      const holder = holderName(fullRaw);
      if (holder === null || hasUnsafeComma(fullRaw, holder)) {
        unread.push(`Precinct ${precinctTok} | ${fullRaw}`);
        continue;
      }

      const seat = `Precinct ${precinctTok}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rows.push(
        directoryRow({
          directory: MA_WELLESLEY_TOWN_MEETING.key,
          unit: { state: 'MA', name: 'Wellesley', kind: 'town', county: 'Norfolk County' },
          officeTitle: 'Representative Town Meeting Member',
          bodyName: 'Representative Town Meeting',
          seat,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Wellesley | ${seat} | ${holder.full}`,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/**
 * Parses Milton's Town Meeting member roll PDF pages into `DirectoryRow` records.
 * Strictly reads ONLY precinct heading, term expiration heading, footnote resignation markers,
 * and member name columns (`x < 355`). All home address columns (`x >= 355`), all Ex-Officio
 * sections, and all resigned/vacated rows are strictly excluded and never retained.
 */
export function parseMiltonTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly minExpected?: number;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly excludedExOfficio: number;
  readonly excludedResigned: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? MA_MILTON_MIN_MEMBERS;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let excludedExOfficio = 0;
  let excludedResigned = 0;

  // Column cutoffs for Milton's Town Meeting PDF:
  // x < 82: optional footnote marker (* or **)
  // 82 <= x < 200: Last Name
  // 200 <= x < 268: First Name
  // 268 <= x < 355: Middle Name / Initial
  // x >= 355: Home street number & street name (STRICTLY IGNORED)
  const MARKER_MAX_X = 82;
  const FIRST_MIN_X = 200;
  const MIDDLE_MIN_X = 268;
  const ADDRESS_MIN_X = 355;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);

    // Pass 1 on this page: identify footnote markers that mean resigned/deceased/vacated
    // (as opposed to caucus-elected vacancy fillers such as **).
    const resignedMarkers = new Set<string>();
    for (const line of lines) {
      const marker = words(
        line.items
          .filter((it) => it.x < MARKER_MAX_X)
          .map((it) => it.str)
          .join(' '),
      );
      if (marker === '' || !/^[*†‡]+$/u.test(marker)) continue;
      const firstCol = words(
        line.items
          .filter((it) => it.x >= FIRST_MIN_X && it.x < MIDDLE_MIN_X)
          .map((it) => it.str)
          .join(' '),
      );
      // Footnote definitions have no First Name column token and sit as a sentence across the bottom.
      if (firstCol !== '') continue;
      const noteText = words(
        line.items
          .filter((it) => it.x >= MARKER_MAX_X)
          .map((it) => it.str)
          .join(' '),
      );
      if (MILTON_RESIGNED_FOOTNOTE_RE.test(noteText)) {
        resignedMarkers.add(marker);
      }
    }

    // Pass 2 on this page: parse precinct, term headings, and elected members only.
    let precinctNum: string | null = null;
    let termEnd: string | null = null;
    let termYear: string | null = null;
    let inExOfficio = false;

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      const precinctMatch = MILTON_PRECINCT_RE.exec(fullLine);
      if (precinctMatch?.[1] !== undefined) {
        const rawTok = precinctMatch[1].toUpperCase();
        precinctNum = MILTON_PRECINCT_WORDS[rawTok] ?? rawTok;
        termEnd = null;
        termYear = null;
        inExOfficio = false;
        continue;
      }

      const termMatch = MILTON_TERM_RE.exec(fullLine);
      if (termMatch?.[1] !== undefined && termMatch[2] !== undefined) {
        const month = MONTH_NUMBER[termMatch[1].toUpperCase()];
        termYear = termMatch[2];
        termEnd = month !== undefined ? `${termYear}-${month}` : termYear;
        inExOfficio = false;
        continue;
      }

      if (MILTON_EX_OFFICIO_RE.test(fullLine)) {
        inExOfficio = true;
        continue;
      }

      // Strictly discard everything at or past ADDRESS_MIN_X (home addresses).
      const safeItems = line.items.filter((it) => it.x < ADDRESS_MIN_X);
      const marker = words(
        safeItems
          .filter((it) => it.x < MARKER_MAX_X)
          .map((it) => it.str)
          .join(' '),
      );
      const last = cleanMemberName(
        safeItems
          .filter((it) => it.x >= MARKER_MAX_X && it.x < FIRST_MIN_X)
          .map((it) => it.str)
          .join(' '),
      );
      const first = cleanMemberName(
        safeItems
          .filter((it) => it.x >= FIRST_MIN_X && it.x < MIDDLE_MIN_X)
          .map((it) => it.str)
          .join(' '),
      );
      const middle = cleanMemberName(
        safeItems
          .filter((it) => it.x >= MIDDLE_MIN_X)
          .map((it) => it.str)
          .join(' '),
      );

      if (inExOfficio) {
        if (last !== '' && marker === '') {
          excludedExOfficio += 1;
        }
        continue;
      }

      if (precinctNum === null || termEnd === null || termYear === null) continue;
      if (last === '' || first === '') continue;

      if (marker !== '' && resignedMarkers.has(marker)) {
        excludedResigned += 1;
        continue;
      }

      const fullRaw = words(middle !== '' ? `${first} ${middle} ${last}` : `${first} ${last}`);
      if (BLOCKED_NAME_RE.test(fullRaw)) {
        unread.push(`Precinct ${precinctNum} | ${fullRaw}`);
        continue;
      }
      const holder = holderName(fullRaw);
      if (holder === null || hasUnsafeComma(fullRaw, holder)) {
        unread.push(`Precinct ${precinctNum} | ${fullRaw}`);
        continue;
      }

      const seat = `Precinct ${precinctNum}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rows.push(
        directoryRow({
          directory: MA_MILTON_TOWN_MEETING.key,
          unit: { state: 'MA', name: 'Milton', kind: 'town', county: 'Norfolk County' },
          officeTitle: 'Representative Town Meeting Member',
          bodyName: 'Representative Town Meeting',
          seat,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Milton | ${seat} | ${holder.full} | Term ${termYear}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread, excludedExOfficio, excludedResigned };
}

async function streamPdfInMemory(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly finalUrl: string; readonly bytes: Uint8Array }
  | { readonly kind: 'error'; readonly read: DirectoryRead }
> {
  const answer = await readInMemory(
    ctx.fetcher,
    {
      url,
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'MA',
      transientStream: true,
    },
    MAX_PDF_BYTES,
  );
  if (answer.kind !== 'read') {
    return { kind: 'error', read: readFailure(directory, failureOf(url, answer)) };
  }
  return { kind: 'ok', finalUrl: answer.finalUrl, bytes: answer.bytes };
}

/** Streams Wellesley's Town Meeting roll-call PDF in memory and extracts name and precinct only. */
export async function readWellesleyTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  const directory = MA_WELLESLEY_TOWN_MEETING.key;
  const fetched = await streamPdfInMemory(ctx, directory, MA_WELLESLEY_TOWN_MEETING_URL);
  if (fetched.kind !== 'ok') return fetched.read;

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await (opts.readPdf ?? pdfItems)(fetched.bytes);
  } catch {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }

  const parsed = parseWellesleyTownMeetingPages(pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts.minExpected !== undefined ? { minExpected: opts.minExpected } : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/**
 * Streams Milton's Town Meeting PDF strictly in memory (never caching a raw copy), extracts
 * precinct, name, and term year only (discarding home addresses), and excludes Ex-Officio
 * and resigned rows.
 */
export async function readMiltonTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  const directory = MA_MILTON_TOWN_MEETING.key;
  const fetched = await streamPdfInMemory(ctx, directory, MA_MILTON_TOWN_MEETING_URL);
  if (fetched.kind !== 'ok') return fetched.read;

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await (opts.readPdf ?? pdfItems)(fetched.bytes);
  } catch {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }

  const parsed = parseMiltonTownMeetingPages(pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts.minExpected !== undefined ? { minExpected: opts.minExpected } : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
