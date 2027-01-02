// Massachusetts Representative Town Meeting (RTM) member readers — wave 2 (8 towns):
// 1. Billerica  (billerica.gov/DocumentCenter/View/13489/All-Members): 12 precincts, 240 seats
// 2. Winchester (www.winchester.us/DocumentCenter/View/12868/Town-Meeting-Members): 8 precincts, 192 seats
// 3. Burlington (www.burlington.org/DocumentCenter/View/884/Members): 7 precincts, 126 seats
// 4. Walpole    (www.walpole-ma.gov/923/Current-RTM-Roster): 8 precincts, 150 seats (holds rows without oath date)
// 5. Swampscott (www.swampscottma.gov/DocumentCenter/View/8246): 6 precincts, 324 seats (ignores attendance columns)
// 6. Milford    (milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members): 8 precincts, 240 seats (marks printed openings vacant, stops at At Large)
// 7. Needham    (needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026): 10 precincts A-J, 240 seats (stops at At Large, notes image-only blocks)
// 8. Stoughton  (stoughton.org/DocumentCenter/View/7126/TMM-Reps): 8 precincts, 168 seats (scanned PDF; parses OCR lines when supplied)
//
// CRITICAL PRIVACY RULE: All eight town rosters print home street addresses, personal phones, or
// private email addresses. Every reader streams strictly in memory (`transientStream: true`, never
// caching or storing a raw copy), extracts ONLY precinct, member name, and spring election year
// (`YYYY`, never `01-01` or `12-31`), discards all address/phone/email/attendance/member-since
// columns at parse, stops at `At Large`, excludes ex-officio members by office, and filters every
// emitted row and unread note through `cleanRows` and `withoutContact`.
import { load } from 'cheerio';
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

export const SOURCE_IDS = [
  'ma-billerica-town-meeting',
  'ma-winchester-town-meeting',
  'ma-burlington-town-meeting',
  'ma-walpole-town-meeting',
  'ma-swampscott-town-meeting',
  'ma-milford-town-meeting',
  'ma-needham-town-meeting',
  'ma-stoughton-town-meeting',
  'ma-falmouth-town-meeting',
  'ma-reading-town-meeting',
  'ma-south-hadley-town-meeting',
  'ma-auburn-town-meeting',
  'ma-saugus-town-meeting',
] as const;

export const MA_BILLERICA_TOWN_MEETING_URL =
  'https://billerica.gov/DocumentCenter/View/13489/All-Members';
export const MA_WINCHESTER_TOWN_MEETING_URL =
  'https://www.winchester.us/DocumentCenter/View/12868/Town-Meeting-Members';
export const MA_BURLINGTON_TOWN_MEETING_URL =
  'https://www.burlington.org/DocumentCenter/View/884/Members';
export const MA_WALPOLE_TOWN_MEETING_URL = 'https://www.walpole-ma.gov/923/Current-RTM-Roster';
export const MA_SWAMPSCOTT_TOWN_MEETING_URL =
  'https://www.swampscottma.gov/DocumentCenter/View/8246';
export const MA_MILFORD_TOWN_MEETING_URL =
  'https://milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members';
export const MA_NEEDHAM_TOWN_MEETING_URL =
  'https://needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026';
export const MA_STOUGHTON_TOWN_MEETING_URL =
  'https://stoughton.org/DocumentCenter/View/7126/TMM-Reps';
export const MA_FALMOUTH_TOWN_MEETING_URL =
  'https://www.falmouthma.gov/DocumentCenter/View/21649/2027-2029-Town-Meeting-Members';
export const MA_READING_TOWN_MEETING_URL =
  'https://readingma.gov/DocumentCenter/View/2011/Current-Town-Meeting-Members';
export const MA_SOUTH_HADLEY_TOWN_MEETING_URL = 'https://southhadley.org/780/Members';
export const MA_AUBURN_TOWN_MEETING_URL =
  'https://www.auburnma.gov/DocumentCenter/View/21575/2026-Elected-Town-Meeting-Members';
export const MA_SAUGUS_TOWN_MEETING_URL =
  'https://www.saugus-ma.gov/DocumentCenter/View/1588/Town-Meeting-Members-2025-2027';

export const MA_BILLERICA_TOWN_MEETING: DirectorySource = {
  key: 'ma-billerica-town-meeting',
  state: 'MA',
  name: 'Town of Billerica Town Meeting Members',
  publisher: 'Town of Billerica, Massachusetts',
  url: MA_BILLERICA_TOWN_MEETING_URL,
  hosts: ['billerica.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Billerica DocumentCenter PDF listing Town Meeting Members across 12 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Billerica Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name (stripping leading seat numbers and stars), and spring term year, discarding address and ZIP columns.',
};

export const MA_WINCHESTER_TOWN_MEETING: DirectorySource = {
  key: 'ma-winchester-town-meeting',
  state: 'MA',
  name: 'Town of Winchester Town Meeting Members',
  publisher: 'Town of Winchester, Massachusetts',
  url: MA_WINCHESTER_TOWN_MEETING_URL,
  hosts: ['www.winchester.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Winchester DocumentCenter PDF listing Town Meeting Members across 8 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Winchester Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name up to the first digit of the address, and spring term year, discarding address, phone, and email columns.',
};

export const MA_BURLINGTON_TOWN_MEETING: DirectorySource = {
  key: 'ma-burlington-town-meeting',
  state: 'MA',
  name: 'Town of Burlington Town Meeting Members',
  publisher: 'Town of Burlington, Massachusetts',
  url: MA_BURLINGTON_TOWN_MEETING_URL,
  hosts: ['www.burlington.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Burlington DocumentCenter PDF listing Town Meeting Members across 7 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Burlington Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and the Term Expires year (ignoring Member Since, address, phone, and email columns).',
};

export const MA_WALPOLE_TOWN_MEETING: DirectorySource = {
  key: 'ma-walpole-town-meeting',
  state: 'MA',
  name: 'Town of Walpole Representative Town Meeting Roster',
  publisher: 'Town of Walpole, Massachusetts',
  url: MA_WALPOLE_TOWN_MEETING_URL,
  hosts: ['www.walpole-ma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Walpole Representative Town Meeting roster PDF; robots.txt allows /923/Current-RTM-Roster.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Walpole RTM roster PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, sworn member name, and spring term year, holds members lacking an oath date, and discards email addresses.',
};

export const MA_SWAMPSCOTT_TOWN_MEETING: DirectorySource = {
  key: 'ma-swampscott-town-meeting',
  state: 'MA',
  name: 'Town of Swampscott Town Meeting Members',
  publisher: 'Town of Swampscott, Massachusetts',
  url: MA_SWAMPSCOTT_TOWN_MEETING_URL,
  hosts: ['www.swampscottma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Swampscott DocumentCenter PDF listing Town Meeting Members across 6 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Swampscott Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and spring term year, discarding home addresses and all attendance columns.',
};

export const MA_MILFORD_TOWN_MEETING: DirectorySource = {
  key: 'ma-milford-town-meeting',
  state: 'MA',
  name: 'Town of Milford Town Meeting Members',
  publisher: 'Town of Milford, Massachusetts',
  url: MA_MILFORD_TOWN_MEETING_URL,
  hosts: ['milfordma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Milford DocumentCenter PDF listing Town Meeting Members across 8 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Streams Milford Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, spring term year, and printed opening counts (reading No before Openings as zero, marking openings vacant, and stopping at At Large).',
};

export const MA_NEEDHAM_TOWN_MEETING: DirectorySource = {
  key: 'ma-needham-town-meeting',
  state: 'MA',
  name: 'Town of Needham Town Meeting Members',
  publisher: 'Town of Needham, Massachusetts',
  url: MA_NEEDHAM_TOWN_MEETING_URL,
  hosts: ['needhamma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Needham DocumentCenter PDF listing Town Meeting Members across Precincts A through J; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Needham Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and spring term year, stops at Town Meeting Members At Large, discards street addresses, and notes image-only blocks in unread.',
};

export const MA_STOUGHTON_TOWN_MEETING: DirectorySource = {
  key: 'ma-stoughton-town-meeting',
  state: 'MA',
  name: 'Town of Stoughton Town Meeting Representatives',
  publisher: 'Town of Stoughton, Massachusetts',
  url: MA_STOUGHTON_TOWN_MEETING_URL,
  hosts: ['stoughton.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Stoughton DocumentCenter PDF listing Town Meeting Representatives across 8 precincts; robots.txt allows DocumentCenter paths.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Stoughton scanned Town Meeting PDF strictly in memory (never storing a raw copy), parses OCR text lines for precinct, member name, and spring term year only, and discards address, committee, email, and phone fields.',
};

export const MA_FALMOUTH_TOWN_MEETING: DirectorySource = {
  key: 'ma-falmouth-town-meeting',
  state: 'MA',
  name: 'Town of Falmouth Town Meeting Members',
  publisher: 'Town of Falmouth, Massachusetts',
  url: MA_FALMOUTH_TOWN_MEETING_URL,
  hosts: ['www.falmouthma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Falmouth DocumentCenter PDF listing Town Meeting Members across 9 precincts.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Falmouth Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and spring end year, discarding street addresses at parse.',
};

export const MA_READING_TOWN_MEETING: DirectorySource = {
  key: 'ma-reading-town-meeting',
  state: 'MA',
  name: 'Town of Reading Current Town Meeting Members',
  publisher: 'Town of Reading, Massachusetts',
  url: MA_READING_TOWN_MEETING_URL,
  hosts: ['readingma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Reading DocumentCenter PDF listing Town Meeting Members across 8 precincts.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Reading Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and spring end year, discarding street addresses at parse.',
};

export const MA_SOUTH_HADLEY_TOWN_MEETING: DirectorySource = {
  key: 'ma-south-hadley-town-meeting',
  state: 'MA',
  name: 'Town of South Hadley Town Meeting Members',
  publisher: 'Town of South Hadley, Massachusetts',
  url: MA_SOUTH_HADLEY_TOWN_MEETING_URL,
  hosts: ['southhadley.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'Public Town of South Hadley page listing Town Meeting Members across Precincts A–E.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads South Hadley Town Meeting HTML strictly in memory, extracting ONLY precinct (A–E), member name, and spring end year.',
};

export const MA_AUBURN_TOWN_MEETING: DirectorySource = {
  key: 'ma-auburn-town-meeting',
  state: 'MA',
  name: 'Town of Auburn Elected Town Meeting Members',
  publisher: 'Town of Auburn, Massachusetts',
  url: MA_AUBURN_TOWN_MEETING_URL,
  hosts: ['www.auburnma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Auburn DocumentCenter PDF listing Elected Town Meeting Members across 5 precincts.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Auburn Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and spring end year, discarding street addresses at parse.',
};

export const MA_SAUGUS_TOWN_MEETING: DirectorySource = {
  key: 'ma-saugus-town-meeting',
  state: 'MA',
  name: 'Town of Saugus Town Meeting Members',
  publisher: 'Town of Saugus, Massachusetts',
  url: MA_SAUGUS_TOWN_MEETING_URL,
  hosts: ['www.saugus-ma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Saugus DocumentCenter PDF listing Town Meeting Members across 10 precincts.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams Saugus multi-column Town Meeting PDF strictly in memory (never storing a raw copy), extracts ONLY precinct, member name, and term end year, discarding street addresses and phone numbers at parse.',
};

export const MA_WAVE2_TOWN_MEETING_SOURCES: readonly DirectorySource[] = [
  MA_BILLERICA_TOWN_MEETING,
  MA_WINCHESTER_TOWN_MEETING,
  MA_BURLINGTON_TOWN_MEETING,
  MA_WALPOLE_TOWN_MEETING,
  MA_SWAMPSCOTT_TOWN_MEETING,
  MA_MILFORD_TOWN_MEETING,
  MA_NEEDHAM_TOWN_MEETING,
  MA_STOUGHTON_TOWN_MEETING,
  MA_FALMOUTH_TOWN_MEETING,
  MA_READING_TOWN_MEETING,
  MA_SOUTH_HADLEY_TOWN_MEETING,
  MA_AUBURN_TOWN_MEETING,
  MA_SAUGUS_TOWN_MEETING,
];

const MAX_PDF_BYTES = 15_000_000;
const SAME_LINE_PT = 2.5;
const IsoDateSchema = z.iso.date();

const PRECINCT_WORDS: Readonly<Record<string, string>> = {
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
  ELEVEN: '11',
  TWELVE: '12',
};

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|open\s+seat|unfilled|unknown|tbd|tba|pending|none|precinct|first\s+name|last\s+name|ex[- ]?officio|at\s+large|total|resign(?:ed|ing)?|deceased|moving|captain|address|zip\s+code|term\s+expires)\b/iu;

const STOP_SECTION_RE =
  /^(?:town\s+meeting\s+members?\s+)?(?:at\s+large|ex[- ]?officio(?:\s+members?)?)\b/iu;

const TERM_YEAR_RE = /^(20[2-4]\d)$/u;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/u;
const SUFFIX_TAIL_RE = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/iu;
const LOWER_PARTICLES: ReadonlySet<string> = new Set([
  'da',
  'de',
  'del',
  'della',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
]);

type PdfLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupPdfLines(items: readonly PdfItem[], tolerance = SAME_LINE_PT): PdfLine[] {
  const sorted = [...items]
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const line = groups.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= tolerance);
    if (line === undefined) groups.push([item]);
    else line.push(item);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    return { y: g[0]?.y ?? 0, items: g };
  });
}

function cleanMemberName(raw: string): string {
  return words(
    raw
      .replace(/^\d+\.\s*\*?\s*/u, '')
      .replace(/^[*†‡#]+\s*/u, '')
      .replace(/\s*[*†‡#]+$/u, '')
      .replace(/[’`]/gu, "'")
      .replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ' $1'),
  );
}

/** Formats a `Last` + `First` pair into `First Last [Suffix]`, relocating a suffix printed on `Last`. */
function joinFirstLast(firstRaw: string, lastRaw: string): string {
  const first = cleanMemberName(firstRaw);
  const last = cleanMemberName(lastRaw);
  if (first === '' || last === '') return '';
  const suffixMatch = SUFFIX_TAIL_RE.exec(last);
  if (suffixMatch?.[1] !== undefined) {
    const baseLast = last.slice(0, suffixMatch.index).replace(/,\s*$/u, '').trim();
    if (baseLast !== '') {
      return words(`${first} ${baseLast} ${suffixMatch[1]}`);
    }
  }
  return words(`${first} ${last}`);
}

/** Title-cases an ALL-CAPS member name (such as Milford's roster) while preserving suffixes and particles. */
function titleCaseAllCapsName(raw: string): string {
  const cleaned = cleanMemberName(raw);
  if (cleaned === '' || cleaned !== cleaned.toUpperCase()) return cleaned;
  const tokens = cleaned.split(' ');
  return tokens
    .map((tok, idx) => {
      const bare = tok.replace(/,$/u, '');
      const comma = tok.endsWith(',') ? ',' : '';
      if (/^(?:II|III|IV|V|VI)$/u.test(bare)) return `${bare}${comma}`;
      if (/^(?:JR|SR)\.?$/u.test(bare)) {
        const base = bare.replace(/\.$/u, '');
        return `${base.charAt(0)}${base.slice(1).toLowerCase()}.${comma}`;
      }
      if (/^[A-Z]$/u.test(bare)) return `${bare}.${comma}`;
      const lower = bare.toLowerCase();
      if (idx > 0 && idx < tokens.length - 1 && LOWER_PARTICLES.has(lower)) {
        return `${lower}${comma}`;
      }
      const capWord = (segment: string): string => {
        if (segment === '') return '';
        const l = segment.toLowerCase();
        if (/^mc[a-z]{2,}$/u.test(l)) {
          return `Mc${l.charAt(2).toUpperCase()}${l.slice(3)}`;
        }
        if (/^[a-z]'[a-z]{2,}$/u.test(l)) {
          return `${l.charAt(0).toUpperCase()}'${l.charAt(2).toUpperCase()}${l.slice(3)}`;
        }
        return l.charAt(0).toUpperCase() + l.slice(1);
      };
      return `${bare.split('-').map(capWord).join('-')}${comma}`;
    })
    .join(' ');
}

function parseLongUsDate(raw: string): string | null {
  const m = /([A-Za-z]+)\s+(\d{1,2}),\s+(20\d\d)\b/u.exec(words(raw));
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  return `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
}

function extractSpringYear(raw: string): string | null {
  const cleaned = words(raw);
  const direct = TERM_YEAR_RE.exec(cleaned);
  if (direct?.[1] !== undefined) return direct[1];
  const us = US_DATE_RE.exec(cleaned);
  if (us?.[3] !== undefined && TERM_YEAR_RE.test(us[3])) return us[3];
  return null;
}

function seatSortKey(seat: string | null): string {
  if (seat === null) return '';
  const m = /^Precinct\s+(\d+)$/iu.exec(seat);
  if (m?.[1] !== undefined) return `precinct ${m[1].padStart(3, '0')}`;
  return seat.toLowerCase();
}

function sortTownMeetingRows(rows: DirectoryRow[]): DirectoryRow[] {
  return rows.sort((a, b) =>
    byteOrder(
      `${seatSortKey(a.seat)}|${a.termEnd ?? ''}|${a.holder?.full ?? '~vacant'}`.toLowerCase(),
      `${seatSortKey(b.seat)}|${b.termEnd ?? ''}|${b.holder?.full ?? '~vacant'}`.toLowerCase(),
    ),
  );
}

function buildMemberRow(input: {
  readonly directory: string;
  readonly town: string;
  readonly county: string;
  readonly seat: string;
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly termEnd: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
}): DirectoryRow {
  return directoryRow({
    directory: input.directory,
    unit: { state: 'MA', name: input.town, kind: 'town', county: input.county },
    officeTitle: 'Representative Town Meeting Member',
    bodyName: 'Representative Town Meeting',
    seat: input.seat,
    holder: input.holder,
    termEnd: input.termEnd,
    selection: 'elected',
    sourceUrl: input.sourceUrl,
    quote: `${input.town} | ${input.seat} | ${input.holder.full} | Term ${input.termEnd}`,
    readOn: input.readOn,
    asOf: input.asOf ?? null,
  });
}

// ---------------------------------------------------------------------------
// 1. Billerica (`billerica.gov/DocumentCenter/View/13489/All-Members`)
// ---------------------------------------------------------------------------

export type TownMeetingParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly printedEmpty: number;
  readonly held: number;
};

/**
 * Parses Billerica's Town Meeting Members PDF (`12` precincts). Extracts ONLY precinct, name
 * (stripping leading seat numbers and stars), and spring term expiration year; discards home
 * addresses and ZIP codes at parse and handles Precinct 12's renumbered list cleanly.
 */
export function parseBillericaTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): TownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 140;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let printedEmpty = 0;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    let nameMinX = 95;
    let addrMinX = 240;
    let yearMinX = 445;

    for (const line of lines) {
      const hdrName = line.items.find((it) => /^NAME$/iu.test(words(it.str)));
      const hdrAddr = line.items.find((it) => /^ADDRESS$/iu.test(words(it.str)));
      const hdrExp = line.items.find((it) => /^(?:TERM|EXPIRES)$/iu.test(words(it.str)));
      if (hdrName !== undefined && hdrAddr !== undefined) {
        nameMinX = hdrName.x - 10;
        addrMinX = hdrAddr.x - 10;
        if (hdrExp !== undefined) yearMinX = hdrExp.x - 15;
        break;
      }
    }

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (STOP_SECTION_RE.test(fullLine)) break;
      const pMatch =
        /^PRECINCT\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|1[0-2]|[1-9])\b/iu.exec(
          fullLine,
        );
      if (pMatch?.[1] !== undefined) {
        const tok = pMatch[1].toUpperCase();
        precinct = PRECINCT_WORDS[tok] ?? tok;
        continue;
      }
      if (precinct === null) continue;

      const seatNumTok = words(
        line.items
          .filter((it) => it.x < nameMinX)
          .map((it) => it.str)
          .join(' '),
      );
      // Data rows have a seat number (e.g. `1.*`, `7.`) or a term year at the right column.
      const yearTok = words(
        line.items
          .filter((it) => it.x >= yearMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const termYear = extractSpringYear(yearTok);
      if (termYear === null && !/^\d+\./u.test(seatNumTok)) continue;

      const rawName = cleanMemberName(
        line.items
          .filter((it) => it.x >= nameMinX && it.x < addrMinX)
          .map((it) => it.str)
          .join(' '),
      );
      if (rawName === '' || /\bvacan\w*|\bopen\b/iu.test(rawName)) {
        if (termYear !== null || /^\d+\./u.test(seatNumTok)) printedEmpty += 1;
        continue;
      }
      if (termYear === null) continue;
      if (BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`Billerica Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`Billerica Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_BILLERICA_TOWN_MEETING.key,
          town: 'Billerica',
          county: 'Middlesex County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held: 0 };
}

// ---------------------------------------------------------------------------
// 2. Winchester (`www.winchester.us/DocumentCenter/View/12868/Town-Meeting-Members`)
// ---------------------------------------------------------------------------

/**
 * Parses Winchester's Town Meeting Members PDF (`8` precincts). Extracts ONLY precinct, name up
 * to the first digit of the address, and spring term expiration year; discards address, phone,
 * and email columns at parse.
 */
export function parseWinchesterTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): TownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 150;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let printedEmpty = 0;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (STOP_SECTION_RE.test(fullLine)) break;
      const pMatch = /^Precinct\s+([1-8])\b/iu.exec(fullLine);
      if (pMatch?.[1] !== undefined) {
        precinct = pMatch[1];
        continue;
      }
      if (precinct === null) continue;

      // Term year sits at x in [335, 378); everything at x >= 378 is email and discarded.
      const yearTok = words(
        line.items
          .filter((it) => it.x >= 335 && it.x < 378)
          .map((it) => it.str)
          .join(' '),
      );
      const termYear = extractSpringYear(yearTok);
      if (termYear === null) continue;

      // Name column is x < 172; also cut at first digit if an address ever abuts the name.
      const leftText = words(
        line.items
          .filter((it) => it.x < 172)
          .map((it) => it.str)
          .join(' '),
      );
      const beforeDigit = leftText.replace(/\s*\d.*$/u, '').trim();
      const rawName = cleanMemberName(beforeDigit);
      if (rawName === '' || /\bvacan\w*|\bopen\b/iu.test(rawName)) {
        printedEmpty += 1;
        continue;
      }
      if (BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`Winchester Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`Winchester Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_WINCHESTER_TOWN_MEETING.key,
          town: 'Winchester',
          county: 'Middlesex County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held: 0 };
}

// ---------------------------------------------------------------------------
// 3. Burlington (`www.burlington.org/DocumentCenter/View/884/Members`)
// ---------------------------------------------------------------------------

/**
 * Parses Burlington's Town Meeting Members PDF (`7` precincts). Extracts ONLY precinct, name, and
 * the FIRST year (`Term Expires`), strictly ignoring the second year (`Member Since`) as well as
 * home addresses, phones, and email addresses.
 */
export function parseBurlingtonTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): TownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 100;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let printedEmpty = 0;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    const addrMinX = 152;
    let expiresMinX = 320;
    let sinceMinX = 354;

    for (const line of lines) {
      const hdrExp = line.items.find((it) => /^Expires$/iu.test(words(it.str)));
      const hdrSince = line.items.find((it) => /^Since$/iu.test(words(it.str)));
      if (hdrExp !== undefined && hdrSince !== undefined) {
        expiresMinX = hdrExp.x - 10;
        sinceMinX = Math.floor((hdrExp.x + hdrSince.x) / 2) + 8;
        break;
      }
    }

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (STOP_SECTION_RE.test(fullLine)) break;
      const pMatch = /^PRECINCT\s+([1-7])\b/iu.exec(fullLine);
      if (pMatch?.[1] !== undefined) {
        precinct = pMatch[1];
        continue;
      }
      if (precinct === null) continue;

      // Take ONLY the first year (`Term Expires` in [expiresMinX, sinceMinX)), NEVER `Member Since`.
      const yearTok = words(
        line.items
          .filter((it) => it.x >= expiresMinX && it.x < sinceMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const termYear = extractSpringYear(yearTok);
      if (termYear === null) continue;

      const rawName = cleanMemberName(
        line.items
          .filter((it) => it.x < addrMinX)
          .map((it) => it.str)
          .join(' '),
      );
      if (rawName === '' || /\b(?:open\s+seat|vacan\w*)\b/iu.test(rawName)) {
        printedEmpty += 1;
        continue;
      }
      if (BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`Burlington Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`Burlington Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_BURLINGTON_TOWN_MEETING.key,
          town: 'Burlington',
          county: 'Middlesex County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held: 0 };
}

// ---------------------------------------------------------------------------
// 4. Walpole (`www.walpole-ma.gov/923/Current-RTM-Roster`)
// ---------------------------------------------------------------------------

/**
 * Parses Walpole's Representative Town Meeting roster PDF (`8` precincts). Extracts ONLY precinct,
 * sworn member name, and spring term expiration year; strictly discards email addresses and holds
 * any member row missing an oath date.
 */
export function parseWalpoleTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 110;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let asOf: string | null = null;
  let printedEmpty = 0;
  let held = 0;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    let firstMinX = 125;
    let emailMinX = 225;
    let statusMinX = 395;
    let oathMinX = 465;
    let termMinX = 520;

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (asOf === null && /Date\s+Printed\s*:/iu.test(fullLine)) {
        asOf = parseLongUsDate(fullLine);
      }
      const hdrFirst = line.items.find((it) => /^First\s+Name$/iu.test(words(it.str)));
      const hdrEmail = line.items.find((it) => /^Email$/iu.test(words(it.str)));
      const hdrStatus = line.items.find((it) => /^Status$/iu.test(words(it.str)));
      const hdrOath = line.items.find((it) => /^Oath\s+Date$/iu.test(words(it.str)));
      const hdrTerm = line.items.find((it) => /^Term\s+End$/iu.test(words(it.str)));
      if (hdrFirst !== undefined && hdrOath !== undefined && hdrTerm !== undefined) {
        firstMinX = hdrFirst.x - 10;
        if (hdrEmail !== undefined) emailMinX = hdrEmail.x - 12;
        if (hdrStatus !== undefined) statusMinX = hdrStatus.x - 12;
        oathMinX = hdrOath.x - 10;
        termMinX = hdrTerm.x - 10;
        break;
      }
    }

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (STOP_SECTION_RE.test(fullLine)) break;
      const pMatch = /^Rtm\s*-\s*Precinct\s+([1-8])\b/iu.exec(fullLine);
      if (pMatch?.[1] !== undefined) {
        precinct = pMatch[1];
        continue;
      }
      if (precinct === null) continue;
      if (/^Last\s+Name\b|^Page\s+\d+\b|^Date\s+Printed/iu.test(fullLine)) continue;

      const lastRaw = words(
        line.items
          .filter((it) => it.x < firstMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const firstRaw = words(
        line.items
          .filter((it) => it.x >= firstMinX && it.x < emailMinX)
          .map((it) => it.str)
          .join(' '),
      );
      // Strictly discard email column [emailMinX, statusMinX).
      const statusRaw = words(
        line.items
          .filter((it) => it.x >= statusMinX && it.x < oathMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const oathRaw = words(
        line.items
          .filter((it) => it.x >= oathMinX && it.x < termMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const termRaw = words(
        line.items
          .filter((it) => it.x >= termMinX)
          .map((it) => it.str)
          .join(' '),
      );

      if (lastRaw === '' && firstRaw === '') continue;
      if (/\b(?:vacan\w*|open)\b/iu.test(`${lastRaw} ${firstRaw} ${statusRaw}`)) {
        printedEmpty += 1;
        continue;
      }
      // Hold any member who has no oath date on file.
      if (!US_DATE_RE.test(oathRaw)) {
        held += 1;
        unread.push(`Walpole Precinct ${precinct} | held member without oath date`);
        continue;
      }
      const termYear = extractSpringYear(termRaw);
      if (termYear === null) {
        held += 1;
        unread.push(`Walpole Precinct ${precinct} | held member without term year`);
        continue;
      }
      const fullRaw = joinFirstLast(firstRaw, lastRaw);
      if (fullRaw === '' || BLOCKED_NAME_RE.test(fullRaw)) {
        unread.push(`Walpole Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(fullRaw);
      if (holder === null || hasUnsafeComma(fullRaw, holder)) {
        unread.push(`Walpole Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_WALPOLE_TOWN_MEETING.key,
          town: 'Walpole',
          county: 'Norfolk County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held, asOf };
}

// ---------------------------------------------------------------------------
// 5. Swampscott (`www.swampscottma.gov/DocumentCenter/View/8246`)
// ---------------------------------------------------------------------------

/**
 * Parses Swampscott's Town Meeting Members PDF (`6` precincts). Extracts ONLY precinct, member
 * name, and spring term expiration year; strictly ignores home addresses and all attendance
 * columns (`x >= 355`), skips vacant/pending lines, and holds rows missing a term year.
 */
export function parseSwampscottTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): TownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 250;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let printedEmpty = 0;
  let held = 0;

  for (const pageItems of pages) {
    const lines = groupPdfLines(pageItems);
    const lastMinX = 44;
    const firstMinX = 120;
    let addrMinX = 205;
    let termMinX = 300;
    let attendanceMinX = 355;

    for (const line of lines) {
      const hdrAddr = line.items.find((it) => /^ADDRESS$/iu.test(words(it.str)));
      const hdrTerm = line.items.find((it) => /^TERM\s+END$/iu.test(words(it.str)));
      if (hdrAddr !== undefined && hdrTerm !== undefined) {
        addrMinX = hdrAddr.x - 8;
        termMinX = hdrTerm.x - 8;
        attendanceMinX = hdrTerm.x + 50;
        break;
      }
    }

    for (const line of lines) {
      // Strictly discard every attendance token before reading anything else.
      const safeItems = line.items.filter((it) => it.x < attendanceMinX);
      const pctTok = words(
        safeItems
          .filter((it) => it.x < lastMinX)
          .map((it) => it.str)
          .join(' '),
      );
      if (!/^[1-6]$/u.test(pctTok)) continue;

      const lastRaw = words(
        safeItems
          .filter((it) => it.x >= lastMinX && it.x < firstMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const firstRaw = words(
        safeItems
          .filter((it) => it.x >= firstMinX && it.x < addrMinX)
          .map((it) => it.str)
          .join(' '),
      );
      // Discard address column [addrMinX, termMinX).
      const termRaw = words(
        safeItems
          .filter((it) => it.x >= termMinX)
          .map((it) => it.str)
          .join(' '),
      );

      const combinedLeft = words(`${lastRaw} ${firstRaw}`);
      if (combinedLeft === '' || /\bvacan\w*|\bpending\b|\bopen\b/iu.test(combinedLeft)) {
        printedEmpty += 1;
        continue;
      }
      const termYear = extractSpringYear(termRaw);
      if (termYear === null) {
        held += 1;
        unread.push(`Swampscott Precinct ${pctTok} | held member without term year`);
        continue;
      }
      const fullRaw = joinFirstLast(firstRaw, lastRaw);
      if (fullRaw === '' || BLOCKED_NAME_RE.test(fullRaw)) {
        unread.push(`Swampscott Precinct ${pctTok} | skipped non-person line`);
        continue;
      }
      const holder = holderName(fullRaw);
      if (holder === null || hasUnsafeComma(fullRaw, holder)) {
        unread.push(`Swampscott Precinct ${pctTok} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${pctTok}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_SWAMPSCOTT_TOWN_MEETING.key,
          town: 'Swampscott',
          county: 'Essex County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held };
}

// ---------------------------------------------------------------------------
// 6. Milford (`milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members`)
// ---------------------------------------------------------------------------

export type MilfordOpeningGroup = {
  readonly precinct: string;
  readonly termEnd: string;
  readonly openings: number;
};

export type MilfordTownMeetingParseResult = TownMeetingParseResult & {
  readonly openings: readonly MilfordOpeningGroup[];
  readonly totalOpenings: number;
};

/**
 * Parses Milford's Town Meeting Members PDF (`8` precincts). Reads `"No"` before `"Openings"` as
 * zero, emits one vacant `DirectoryRow` (`holder: null`, `role: 'Vacant'`) for each printed
 * opening (41 vacancies across the 8 precincts), stops cleanly at the `"At Large"` heading, and
 * discards all street addresses (`x >= 225`) at parse.
 */
export function parseMilfordTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): MilfordTownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 150;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const openings: MilfordOpeningGroup[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let termYear: string | null = null;
  let stoppedAtLarge = false;
  let totalOpenings = 0;

  for (const pageItems of pages) {
    if (stoppedAtLarge) break;
    const lines = groupPdfLines(pageItems);
    // Milford's address column shifts left across pages (from x=238 on page 1 down to x=191 on
    // page 8). Detect the page's right-column anchor dynamically from `Captain:` or `Openings`.
    const rightAnchors = pageItems
      .filter((it) => /\b(?:captain|openings?)\b/iu.test(it.str) && it.x >= 160)
      .map((it) => it.x);
    const addrMinX = rightAnchors.length > 0 ? Math.min(...rightAnchors) - 8 : 185;

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (STOP_SECTION_RE.test(fullLine)) {
        stoppedAtLarge = true;
        break;
      }

      const pMatch = /^PRECINCT\s+([1-8])\b/iu.exec(fullLine);
      if (pMatch?.[1] !== undefined) {
        precinct = pMatch[1];
        termYear = null;
        continue;
      }

      const groupMatch = /expiring\s+(20[2-4]\d)\b/iu.exec(fullLine);
      if (groupMatch?.[1] !== undefined && precinct !== null) {
        termYear = groupMatch[1];
        const openMatch = /\b(no|\d+)\s+openings?\b/iu.exec(fullLine);
        const count =
          openMatch?.[1] === undefined
            ? 0
            : /^no$/iu.test(openMatch[1])
              ? 0
              : Number.parseInt(openMatch[1], 10);
        openings.push({ precinct, termEnd: termYear, openings: count });
        totalOpenings += count;
        const seat = `Precinct ${precinct}`;
        for (let i = 0; i < count; i += 1) {
          rows.push(
            directoryRow({
              directory: MA_MILFORD_TOWN_MEETING.key,
              unit: { state: 'MA', name: 'Milford', kind: 'town', county: 'Worcester County' },
              officeTitle: 'Representative Town Meeting Member',
              bodyName: 'Representative Town Meeting',
              seat,
              holder: null,
              role: 'Vacant',
              termEnd: termYear,
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: `Milford | ${seat} | Term ${termYear} | ${String(count)} Openings`,
              readOn: source.readOn,
            }),
          );
        }
        continue;
      }

      if (precinct === null || termYear === null) continue;

      // Name sits in the left column (x < addrMinX); strictly discard addresses at x >= addrMinX.
      const leftRaw = words(
        line.items
          .filter((it) => it.x < addrMinX)
          .map((it) => it.str)
          .join(' '),
      )
        .replace(/\s+\d.*$/u, '')
        .trim();
      if (leftRaw === '' || /\b(?:captain|opening|vacan\w*|for\s+\d+\s+year)/iu.test(leftRaw)) {
        continue;
      }
      const formatted = titleCaseAllCapsName(leftRaw);
      if (formatted === '' || BLOCKED_NAME_RE.test(formatted)) {
        unread.push(`Milford Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(formatted);
      if (holder === null || hasUnsafeComma(formatted, holder)) {
        unread.push(`Milford Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      rows.push(
        buildMemberRow({
          directory: MA_MILFORD_TOWN_MEETING.key,
          town: 'Milford',
          county: 'Worcester County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
        }),
      );
    }
  }

  const holderCount = rows.filter((r) => r.holder !== null).length;
  if (holderCount < minExpected) return null;
  return {
    rows: sortTownMeetingRows(rows),
    unread,
    printedEmpty: totalOpenings,
    held: 0,
    openings,
    totalOpenings,
  };
}

// ---------------------------------------------------------------------------
// 7. Needham (`needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026`)
// ---------------------------------------------------------------------------

export type NeedhamTownMeetingParseResult = TownMeetingParseResult & {
  readonly asOf: string | null;
  readonly imageOnlyBlocks: readonly string[];
};

/**
 * Parses Needham's Town Meeting Member List PDF (`Precinct A` through `Precinct J`). Extracts
 * ONLY precinct, member name, and spring term expiration year; stops at `Town Meeting Members At
 * Large`, discards street addresses (`x >= 335`), and records image-only blocks (such as Precinct A
 * 2029 and Precinct G 2028) cleanly in `imageOnlyBlocks` and `unread`.
 */
export function parseNeedhamTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): NeedhamTownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 180;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const blockCounts = new Map<string, number>();
  let precinct: string | null = null;
  let termYear: string | null = null;
  let asOf: string | null = null;
  let stoppedAtLarge = false;

  for (const pageItems of pages) {
    if (stoppedAtLarge) break;
    const lines = groupPdfLines(pageItems);

    for (const line of lines) {
      const fullLine = words(line.items.map((it) => it.str).join(' '));
      if (asOf === null && /Updated\s+as\s+of\b/iu.test(fullLine)) {
        asOf = parseLongUsDate(fullLine);
        continue;
      }
      if (STOP_SECTION_RE.test(fullLine)) {
        stoppedAtLarge = true;
        break;
      }
      const pMatch = /^Precinct\s+([A-J])\b/iu.exec(fullLine);
      if (pMatch?.[1] !== undefined) {
        precinct = pMatch[1].toUpperCase();
        termYear = null;
        continue;
      }
      const yMatch = TERM_YEAR_RE.exec(fullLine);
      if (yMatch?.[1] !== undefined && precinct !== null) {
        termYear = yMatch[1];
        const blockKey = `Precinct ${precinct} ${termYear}`;
        if (!blockCounts.has(blockKey)) blockCounts.set(blockKey, 0);
        continue;
      }

      if (precinct === null || termYear === null) continue;
      if (/^Town\s+Meeting\s+Member|^All\s+Years\s+Indicate/iu.test(fullLine)) continue;

      // Last name x < 230, First name [230, 335); strictly discard street addresses at x >= 335.
      const lastRaw = words(
        line.items
          .filter((it) => it.x < 230)
          .map((it) => it.str)
          .join(' '),
      );
      const firstRaw = words(
        line.items
          .filter((it) => it.x >= 230 && it.x < 335)
          .map((it) => it.str)
          .join(' '),
      );
      if (lastRaw === '' || firstRaw === '') continue;

      const fullRaw = joinFirstLast(firstRaw, lastRaw);
      if (fullRaw === '' || BLOCKED_NAME_RE.test(fullRaw)) {
        unread.push(`Needham Precinct ${precinct} | skipped non-person line`);
        continue;
      }
      const holder = holderName(fullRaw);
      if (holder === null || hasUnsafeComma(fullRaw, holder)) {
        unread.push(`Needham Precinct ${precinct} | unparsed name`);
        continue;
      }
      const seat = `Precinct ${precinct}`;
      const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const blockKey = `Precinct ${precinct} ${termYear}`;
      blockCounts.set(blockKey, (blockCounts.get(blockKey) ?? 0) + 1);
      rows.push(
        buildMemberRow({
          directory: MA_NEEDHAM_TOWN_MEETING.key,
          town: 'Needham',
          county: 'Norfolk County',
          seat,
          holder,
          termEnd: termYear,
          sourceUrl: source.sourceUrl,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  const imageOnlyBlocks: string[] = [];
  for (const [blockKey, count] of blockCounts) {
    if (count === 0) {
      imageOnlyBlocks.push(blockKey);
      unread.push(`Needham ${blockKey} | embedded image block with no PDF text layer`);
    }
  }

  if (rows.length < minExpected) return null;
  return {
    rows: sortTownMeetingRows(rows),
    unread,
    printedEmpty: 0,
    held: 0,
    asOf,
    imageOnlyBlocks,
  };
}

// ---------------------------------------------------------------------------
// 8. Stoughton (`stoughton.org/DocumentCenter/View/7126/TMM-Reps`, scanned PDF)
// ---------------------------------------------------------------------------

/**
 * Parses OCR text lines from Stoughton's 8-page Town Meeting Representatives roster (`Precinct 1`
 * through `Precinct 8`). Extracts ONLY precinct, member name (from the `number, first, last`
 * columns), and spring term expiration year (`2027`-`2029`), discarding street addresses,
 * committee names, emails, and phone numbers at parse.
 */
export function parseStoughtonTownMeetingLines(
  lines: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): TownMeetingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 120;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let printedEmpty = 0;
  let held = 0;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (STOP_SECTION_RE.test(line)) break;

    const pMatch = /^PRECINCT\s+([1-8]|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT)\b/iu.exec(line);
    if (pMatch?.[1] !== undefined) {
      const tok = pMatch[1].toUpperCase();
      precinct = PRECINCT_WORDS[tok] ?? tok;
      continue;
    }
    if (precinct === null) continue;

    // Strip any email or phone immediately before extracting anything else.
    const sanitized = line
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, ' ')
      .replace(/(?:\(\d{3}\)|\b\d{3})[-.\s]+\d{3}[-.\s]+\d{4}\b/gu, ' ');

    const rowMatch = /^(\d{1,2})\.?\s+(.+)$/u.exec(sanitized);
    if (rowMatch?.[2] === undefined) continue;
    const rest = words(rowMatch[2]);

    if (/\b(?:vacan\w*|open\s+seat|unfilled)\b/iu.test(rest)) {
      printedEmpty += 1;
      continue;
    }

    // End year is the standalone 202x/203x/204x year token outside the street number.
    const yearMatches = [...rest.matchAll(/\b(20[2-4]\d)\b/gu)];
    const termYear = yearMatches[0]?.[1] ?? null;
    if (termYear === null) {
      held += 1;
      unread.push(`Stoughton Precinct ${precinct} | held line without term year`);
      continue;
    }

    // Name sits before the first digit of the street address (or before a tab/pipe column break).
    const beforeAddress =
      rest
        .split(/\t|\|/u)[0]
        ?.replace(/\s+\d.*$/u, '')
        .trim() ?? '';
    const rawName = cleanMemberName(beforeAddress);
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`Stoughton Precinct ${precinct} | skipped non-person line`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      held += 1;
      unread.push(`Stoughton Precinct ${precinct} | unparsed name`);
      continue;
    }
    const seat = `Precinct ${precinct}`;
    const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    rows.push(
      buildMemberRow({
        directory: MA_STOUGHTON_TOWN_MEETING.key,
        town: 'Stoughton',
        county: 'Norfolk County',
        seat,
        holder,
        termEnd: termYear,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held };
}

// ---------------------------------------------------------------------------
// Shared strict in-memory PDF streamer + exported readers
// ---------------------------------------------------------------------------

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

async function runPdfTownReader(
  ctx: RunContext,
  source: DirectorySource,
  parse: (
    pages: readonly (readonly PdfItem[])[],
    meta: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
  ) => TownMeetingParseResult | null,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  const fetched = await streamPdfInMemory(ctx, source.key, source.url);
  if (fetched.kind !== 'ok') return fetched.read;

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await (opts.readPdf ?? pdfItems)(fetched.bytes);
  } catch {
    return { kind: 'format', directory: source.key, url: fetched.finalUrl };
  }

  const parsed = parse(pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts.minExpected !== undefined ? { minExpected: opts.minExpected } : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: source.key, url: fetched.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: source.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

export function readBillericaTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_BILLERICA_TOWN_MEETING, parseBillericaTownMeetingPages, opts);
}

export function readWinchesterTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_WINCHESTER_TOWN_MEETING, parseWinchesterTownMeetingPages, opts);
}

export function readBurlingtonTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_BURLINGTON_TOWN_MEETING, parseBurlingtonTownMeetingPages, opts);
}

export function readWalpoleTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_WALPOLE_TOWN_MEETING, parseWalpoleTownMeetingPages, opts);
}

export function readSwampscottTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_SWAMPSCOTT_TOWN_MEETING, parseSwampscottTownMeetingPages, opts);
}

export function readMilfordTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_MILFORD_TOWN_MEETING, parseMilfordTownMeetingPages, opts);
}

export function readNeedhamTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_NEEDHAM_TOWN_MEETING, parseNeedhamTownMeetingPages, opts);
}

export async function readStoughtonTownMeeting(
  ctx: RunContext,
  opts: {
    readonly readPdf?: PdfItemsReader;
    readonly ocrLines?: (bytes: Uint8Array) => Promise<readonly string[]>;
    readonly minExpected?: number;
  } = {},
): Promise<DirectoryRead> {
  const fetched = await streamPdfInMemory(
    ctx,
    MA_STOUGHTON_TOWN_MEETING.key,
    MA_STOUGHTON_TOWN_MEETING_URL,
  );
  if (fetched.kind !== 'ok') return fetched.read;

  let lines: readonly string[] = [];
  if (opts.ocrLines !== undefined) {
    try {
      lines = await opts.ocrLines(fetched.bytes);
    } catch {
      return { kind: 'format', directory: MA_STOUGHTON_TOWN_MEETING.key, url: fetched.finalUrl };
    }
  } else {
    try {
      const pages = await (opts.readPdf ?? pdfItems)(fetched.bytes);
      lines = pages.flatMap((page) =>
        groupPdfLines(page).map((line) => words(line.items.map((it) => it.str).join(' '))),
      );
    } catch {
      return { kind: 'format', directory: MA_STOUGHTON_TOWN_MEETING.key, url: fetched.finalUrl };
    }
  }

  const parsed = parseStoughtonTownMeetingLines(lines, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts.minExpected !== undefined ? { minExpected: opts.minExpected } : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: MA_STOUGHTON_TOWN_MEETING.key, url: fetched.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: MA_STOUGHTON_TOWN_MEETING.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// ---------------------------------------------------------------------------
// 9–13. Falmouth, Reading, South Hadley, Auburn, Saugus (strict in-memory PII guard)
// ---------------------------------------------------------------------------

function stripInlineContactAndAddress(raw: string): string {
  return words(
    raw
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, ' ')
      .replace(/(?:\(\d{3}\)|\b\d{3})[-.\s]+\d{3}[-.\s]+\d{4}\b/gu, ' '),
  );
}

/**
 * Shared strict in-memory parser for PDF town meeting rosters whose rows print precinct heading,
 * member name (before any street-number address or contact field), and spring term end year.
 * Discards all addresses, phones, and emails at parse and never retains raw document copies.
 */
function parseAddressBearingPdfTown(
  pages: readonly (readonly PdfItem[])[],
  cfg: {
    readonly directory: string;
    readonly town: string;
    readonly county: string;
    readonly maxPrecinct: number;
    readonly defaultEndYear?: string;
    readonly defaultMinExpected: number;
  },
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? cfg.defaultMinExpected;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let asOf: string | null = null;
  let printedEmpty = 0;
  let headerDefaultYear: string | null = cfg.defaultEndYear ?? null;

  for (const pageItems of pages) {
    // Support both single-column and two-column town rosters (such as Saugus's column layout)
    // by detecting left/right Precinct headings when separated horizontally by >= 180pt.
    const precinctItems = pageItems.filter((it) =>
      /^PRECINCT\s+(?:\d{1,2}|[A-Z])\b/iu.test(words(it.str)),
    );
    const distinctColXs = [...new Set(precinctItems.map((it) => Math.round(it.x / 60) * 60))].sort(
      (a, b) => a - b,
    );
    const colSplits: readonly { readonly minX: number; readonly maxX: number }[] =
      distinctColXs.length >= 2 && (distinctColXs.at(-1) ?? 0) - (distinctColXs[0] ?? 0) >= 180
        ? (() => {
            const mid = Math.floor(((distinctColXs[0] ?? 0) + (distinctColXs.at(-1) ?? 0)) / 2);
            return [
              { minX: Number.NEGATIVE_INFINITY, maxX: mid },
              { minX: mid, maxX: Number.POSITIVE_INFINITY },
            ];
          })()
        : [{ minX: Number.NEGATIVE_INFINITY, maxX: Number.POSITIVE_INFINITY }];

    for (const col of colSplits) {
      const colItems = pageItems.filter((it) => it.x >= col.minX && it.x < col.maxX);
      const lines = groupPdfLines(colItems);
      for (const line of lines) {
        const rawLine = words(line.items.map((it) => it.str).join(' '));
        if (rawLine === '') continue;
        if (STOP_SECTION_RE.test(rawLine)) break;

        if (asOf === null && /\b(?:as\s+of|updated|revised)\b/iu.test(rawLine)) {
          asOf = parseLongUsDate(rawLine);
        }
        if (headerDefaultYear === null) {
          const spanMatch = /\b20\d\d\s*[-–—]\s*(20[2-4]\d)\b/u.exec(rawLine);
          if (spanMatch?.[1] !== undefined && /town\s+meeting/iu.test(rawLine)) {
            headerDefaultYear = spanMatch[1];
          }
        }

        const pMatch =
          /^PRECINCT\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|\d{1,2})\b/iu.exec(
            rawLine,
          );
        if (pMatch?.[1] !== undefined) {
          const tok = pMatch[1].toUpperCase();
          const num = Number(PRECINCT_WORDS[tok] ?? tok);
          if (Number.isInteger(num) && num >= 1 && num <= cfg.maxPrecinct) {
            precinct = String(num);
            continue;
          }
        }
        if (precinct === null) continue;

        const sanitized = stripInlineContactAndAddress(rawLine);
        if (/\b(?:vacan\w*|open\s+seat|unfilled)\b/iu.test(sanitized)) {
          printedEmpty += 1;
          continue;
        }

        // Extract spring end year (`2027`..`2049`) from the end of the line (or fall back to the
        // roster header's single term-end year such as Saugus 2025-2027 -> 2027).
        const trailingYearMatch = /\b(20[2-4]\d)\b\s*$/u.exec(sanitized);
        const anyYearMatches = [...sanitized.matchAll(/\b(20[2-4]\d)\b/gu)];
        const termYear = trailingYearMatch?.[1] ?? anyYearMatches.at(-1)?.[1] ?? headerDefaultYear;
        if (termYear === null) continue;

        // Take strictly the name tokens BEFORE the first digit (street number or year) and NEVER
        // keep any address/phone/email tokens.
        const withoutTrailingYear =
          trailingYearMatch !== null
            ? sanitized.slice(0, trailingYearMatch.index).trim()
            : sanitized;
        const nameSegment = withoutTrailingYear
          .replace(/^\d{1,3}[.)]\s*/u, '')
          .replace(/\s+\d.*$/u, '')
          .trim();
        let rawName = cleanMemberName(nameSegment);
        if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) continue;

        // Support `Last, First` format when a single comma separates surname and given name.
        const commaParts = rawName.split(',').map((p) => p.trim());
        if (
          commaParts.length === 2 &&
          commaParts[0] !== undefined &&
          commaParts[1] !== undefined &&
          !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
        ) {
          rawName = joinFirstLast(commaParts[1], commaParts[0]);
        }
        if (rawName === rawName.toUpperCase()) {
          rawName = titleCaseAllCapsName(rawName);
        }

        const holder = holderName(rawName);
        if (holder === null || hasUnsafeComma(rawName, holder)) {
          unread.push(`${cfg.town} Precinct ${precinct} | unparsed name`);
          continue;
        }
        const seat = `Precinct ${precinct}`;
        const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        rows.push(
          buildMemberRow({
            directory: cfg.directory,
            town: cfg.town,
            county: cfg.county,
            seat,
            holder,
            termEnd: termYear,
            sourceUrl: source.sourceUrl,
            readOn: source.readOn,
            asOf,
          }),
        );
      }
    }
  }

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held: 0, asOf };
}

/** Parses Falmouth's Town Meeting Members PDF (9 precincts x 27), keeping ONLY (name, precinct, end year). */
export function parseFalmouthTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  return parseAddressBearingPdfTown(
    pages,
    {
      directory: MA_FALMOUTH_TOWN_MEETING.key,
      town: 'Falmouth',
      county: 'Barnstable County',
      maxPrecinct: 9,
      defaultMinExpected: 180,
    },
    source,
  );
}

/** Parses Reading's Current Town Meeting Members PDF (8 precincts x 24), keeping ONLY (name, precinct, end year). */
export function parseReadingTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  return parseAddressBearingPdfTown(
    pages,
    {
      directory: MA_READING_TOWN_MEETING.key,
      town: 'Reading',
      county: 'Middlesex County',
      maxPrecinct: 8,
      defaultMinExpected: 140,
    },
    source,
  );
}

/** Parses Auburn's Elected Town Meeting Members PDF (5 precincts x 24), keeping ONLY (name, precinct, end year). */
export function parseAuburnTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  return parseAddressBearingPdfTown(
    pages,
    {
      directory: MA_AUBURN_TOWN_MEETING.key,
      town: 'Auburn',
      county: 'Worcester County',
      maxPrecinct: 5,
      defaultMinExpected: 90,
    },
    source,
  );
}

/** Parses Saugus's multi-column Town Meeting Members PDF (10 precincts x 5), keeping ONLY (name, precinct, end year). */
export function parseSaugusTownMeetingPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  return parseAddressBearingPdfTown(
    pages,
    {
      directory: MA_SAUGUS_TOWN_MEETING.key,
      town: 'Saugus',
      county: 'Essex County',
      maxPrecinct: 10,
      defaultEndYear: '2027',
      defaultMinExpected: 35,
    },
    source,
  );
}

/** Parses South Hadley's Town Meeting Members HTML page (5 precincts A–E x 24), keeping ONLY (name, precinct, end year). */
export function parseSouthHadleyTownMeetingHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minExpected?: number },
): (TownMeetingParseResult & { readonly asOf: string | null }) | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const minExpected = source.minExpected ?? 90;
  const $ = load(html);
  $('script, style, nav, header, footer, noscript').remove();

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let precinct: string | null = null;
  let asOf: string | null = null;
  let printedEmpty = 0;

  const root = $('main, article, .fr-view, #moduleContent, body').first();
  root.find('h1, h2, h3, h4, h5, h6, p, li, tr').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    const cells =
      tag === 'tr'
        ? $(el)
            .find('th, td')
            .map((__, cell) => words($(cell).text()))
            .get()
            .filter((cell) => cell !== '')
        : [words($(el).text())];
    const line = words(cells.join(' '));
    if (line === '') return;

    if (asOf === null && /\b(?:as\s+of|updated|revised)\b/iu.test(line)) {
      asOf = parseLongUsDate(line);
    }
    const pMatch = /\bPRECINCT\s+([A-E])\b/iu.exec(line);
    if (pMatch?.[1] !== undefined && (tag !== 'tr' || cells.length === 1)) {
      precinct = pMatch[1].toUpperCase();
      return;
    }
    if (precinct === null) return;

    const sanitized = stripInlineContactAndAddress(line);
    if (/\b(?:vacan\w*|open\s+seat|unfilled)\b/iu.test(sanitized)) {
      printedEmpty += 1;
      return;
    }

    const yearMatch = /\b(20[2-4]\d)\b/u.exec(sanitized);
    if (yearMatch?.[1] === undefined) return;
    const termYear = yearMatch[1];

    const rawNameCell =
      tag === 'tr' && cells.length >= 2
        ? stripInlineContactAndAddress(cells[0] ?? '')
        : sanitized.slice(0, yearMatch.index).trim();
    let rawName = cleanMemberName(rawNameCell.replace(/\s+\d.*$/u, '').trim());
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) return;

    const commaParts = rawName.split(',').map((p) => p.trim());
    if (
      commaParts.length === 2 &&
      commaParts[0] !== undefined &&
      commaParts[1] !== undefined &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
    ) {
      rawName = joinFirstLast(commaParts[1], commaParts[0]);
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`South Hadley Precinct ${precinct} | unparsed name`);
      return;
    }
    const seat = `Precinct ${precinct}`;
    const dedupKey = `${seat}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    rows.push(
      buildMemberRow({
        directory: MA_SOUTH_HADLEY_TOWN_MEETING.key,
        town: 'South Hadley',
        county: 'Hampshire County',
        seat,
        holder,
        termEnd: termYear,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
        asOf,
      }),
    );
  });

  if (rows.length < minExpected) return null;
  return { rows: sortTownMeetingRows(rows), unread, printedEmpty, held: 0, asOf };
}

export function readFalmouthTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_FALMOUTH_TOWN_MEETING, parseFalmouthTownMeetingPages, opts);
}

export function readReadingTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_READING_TOWN_MEETING, parseReadingTownMeetingPages, opts);
}

export function readAuburnTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_AUBURN_TOWN_MEETING, parseAuburnTownMeetingPages, opts);
}

export function readSaugusTownMeeting(
  ctx: RunContext,
  opts: { readonly readPdf?: PdfItemsReader; readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  return runPdfTownReader(ctx, MA_SAUGUS_TOWN_MEETING, parseSaugusTownMeetingPages, opts);
}

export async function readSouthHadleyTownMeeting(
  ctx: RunContext,
  opts: { readonly minExpected?: number } = {},
): Promise<DirectoryRead> {
  const answer = await readInMemory(
    ctx.fetcher,
    {
      url: MA_SOUTH_HADLEY_TOWN_MEETING_URL,
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'MA',
      transientStream: true,
    },
    MAX_PDF_BYTES,
  );
  if (answer.kind !== 'read') {
    return readFailure(
      MA_SOUTH_HADLEY_TOWN_MEETING.key,
      failureOf(MA_SOUTH_HADLEY_TOWN_MEETING_URL, answer),
    );
  }
  const html = new TextDecoder('utf-8').decode(answer.bytes);
  const parsed = parseSouthHadleyTownMeetingHtml(html, {
    sourceUrl: answer.finalUrl,
    readOn: ctx.today,
    ...(opts.minExpected !== undefined ? { minExpected: opts.minExpected } : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory: MA_SOUTH_HADLEY_TOWN_MEETING.key, url: answer.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: MA_SOUTH_HADLEY_TOWN_MEETING.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
