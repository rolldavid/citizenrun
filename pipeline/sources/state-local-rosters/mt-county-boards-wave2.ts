// Montana Wave 2 county board lists reader (`mt-county-boards-wave2`):
// covers three Montana county board directories strictly in memory (`transientStream: true`):
// - Valley County (`https://www.valleycountymt.gov/1198/County-Boards`): Hinsdale and Saint Marie
//   rural fire boards (no terms printed).
// - Fallon County (`https://falloncountymt.gov/boards-and-committees/`): Baker and Plevna rural
//   fire boards plus Fallon County Water and Sewer District and North Baker Water and Sewer
//   District from the January 2025 county boards document. Strips home addresses, PO boxes, phones,
//   and emails strictly in memory and seats ONLY terms ending after 2026 (`termEnd >= 2027`).
// - Pondera County (`https://www.ponderacountymt.gov/boards/`): Pondera County Rural Fire District
//   board (3-year elected terms, drops expired terms via `isTermEndBeyondReaderFloor`).
//
// Explicitly excludes Hill County (403 refused/closed) and Granite County (unresponsive): neither
// county is ever fetched by this reader.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { isPdfBytes, pdfPageLines, streamTransient, type PdfLine } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isTermEndBeyondReaderFloor,
  officialUrl,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mt-county-boards-wave2'] as const;

export const MT_VALLEY_BOARDS_URL = 'https://www.valleycountymt.gov/1198/County-Boards';
export const MT_FALLON_BOARDS_URL = 'https://falloncountymt.gov/boards-and-committees/';
export const MT_PONDERA_BOARDS_URL = 'https://www.ponderacountymt.gov/boards/';

/** Minimum term-end year required to seat a member from Fallon County's January 2025 document. */
export const MT_FALLON_MIN_TERM_END_YEAR = 2027;

/**
 * Montana counties explicitly excluded from Wave 2 fetches because their board pages are refused
 * or unresponsive. Recorded here so downstream callers never request them.
 */
export const MT_WAVE2_EXCLUDED_COUNTIES = [
  { county: 'Hill County', reason: '403_refused_closed' },
  { county: 'Granite County', reason: 'unresponsive' },
] as const;

export const MT_COUNTY_BOARDS_WAVE2: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Montana County Boards Wave 2 (Valley, Fallon, Pondera)',
  publisher: 'Valley, Fallon, and Pondera County Governments',
  url: MT_VALLEY_BOARDS_URL,
  hosts: ['www.valleycountymt.gov', 'falloncountymt.gov', 'www.ponderacountymt.gov'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-31',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Streams Valley County (Hinsdale and Saint Marie fire boards), Fallon County (Baker/Plevna fire and two water/sewer boards, stripping home addresses in memory and seating only terms ending after 2026), and Pondera County fire board; explicitly skips Hill County (403) and Granite County (unresponsive).',
};

const MAX_DOC_BYTES = 6_000_000;

const HIRED_STAFF_RE =
  /\b(?:secretary|secretary\s*[/&-]\s*treasurer|bookkeeper|operator|fire\s+chief|chief|district\s+clerk|clerk|manager|administrator|attorney|engineer|contact\s+person)\b/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

const ROLE_SUFFIX_RE =
  /(?:\s*[,–—-]\s*|\s*\()(chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|president|vice[- ]?president|treasurer|trustee|member)\)?$/iu;

const INLINE_CONTACT_RE =
  /(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{3}[-.]\d{4}\b|\S+@\S+|\bP\.?\s*O\.?\s*Box\s+\d+[^|;]*|\bBox\s+\d+[^|;]*|\b\d{1,6}\s+[A-Za-z0-9.'-]+\s+(?:Rd|Road|St|Street|Ave|Avenue|Ln|Lane|Dr|Drive|Way|Ct|Court|Rt|Route|Hwy|Highway|Blvd|Loop|Trail|Trl|Cir|Circle|Pl|Place)\b\.?[^|;]*|\b(?:MT|Montana)\s+\d{5}(?:-\d{4})?\b|\b\d{5}(?:-\d{4})?\b)/giu;

const ADDRESS_ONLY_LINE_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|Box\s+\d+|(?:Baker|Plevna|Hinsdale|Glasgow|Conrad|Valier),?\s+(?:MT|Montana)\b|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|(?:phone|cell|home|work|fax|email)\s*[:#])/iu;

const TERM_RANGE_RE = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u;
const TERM_EXPIRES_RE =
  /\b(?:term\s*(?:expires?|ends?)?|exp(?:ires?)?\.?|ends?)\s*[:#-]?\s*(?:(?:\d{1,2}\/\d{1,2}\/|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+)?)?(20\d{2})\b/iu;
const SLASH_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u;
const ISO_DATE_RE = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripContact(raw: string): string {
  return words(
    raw
      .replace(INLINE_CONTACT_RE, ' ')
      .replace(/\(\s*\)/gu, ' ')
      .replace(/\b(?:Baker|Plevna|Hinsdale|Glasgow|Conrad|Valier),?\s*(?:MT|Montana)?\s*$/iu, '')
      .replace(/\s*[,;|•:–—-]+\s*$/u, '')
      .replace(/^\s*[,;|•:–—-]+\s*/u, ''),
  );
}

function extractLinesFromHtml(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div, dt, dd, section, article').each((_idx, el) => {
    $(el).prepend('\n');
    $(el).append('\n');
  });
  $('td, th').each((_idx, el) => {
    $(el).append(' | ');
  });
  const root = $('main, article, #content, .content, body').first();
  const text = root.length > 0 ? root.text() : $.root().text();
  return text
    .split(/\r?\n/u)
    .map((line) =>
      words(line)
        .replace(/\|\s*$/u, '')
        .trim(),
    )
    .filter((line) => line !== '');
}

function extractTermInfo(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly endYear: number | null;
} {
  const range = TERM_RANGE_RE.exec(raw);
  if (range?.[1] !== undefined && range[2] !== undefined) {
    const startYear = Number(range[1]);
    const endYear = Number(range[2]);
    if (startYear >= 2015 && endYear >= startYear && endYear <= 2040) {
      return { termStart: String(startYear), termEnd: String(endYear), endYear };
    }
  }
  const iso = ISO_DATE_RE.exec(raw);
  if (iso?.[0] !== undefined && iso[1] !== undefined) {
    return { termStart: null, termEnd: iso[0], endYear: Number(iso[1]) };
  }
  const slash = SLASH_DATE_RE.exec(raw);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const termEnd = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return { termStart: null, termEnd, endYear: Number(slash[3]) };
  }
  const exp = TERM_EXPIRES_RE.exec(raw);
  if (exp?.[1] !== undefined) {
    return { termStart: null, termEnd: exp[1], endYear: Number(exp[1]) };
  }
  return { termStart: null, termEnd: null, endYear: null };
}

function parseNameAndRole(raw: string): {
  readonly full: string;
  readonly role: string | null;
} | null {
  if (HIRED_STAFF_RE.test(raw)) return null;
  const cleaned = stripContact(
    raw
      .replace(TERM_RANGE_RE, ' ')
      .replace(ISO_DATE_RE, ' ')
      .replace(SLASH_DATE_RE, ' ')
      .replace(TERM_EXPIRES_RE, ' ')
      .replace(/\bterm\s*[:#-]?\s*$/iu, ' '),
  );
  if (cleaned === '' || isExplicitVacancyText(cleaned) || looksPersonal(cleaned)) return null;

  let role: string | null = null;
  let candidate = cleaned;
  const roleMatch = ROLE_SUFFIX_RE.exec(candidate);
  if (roleMatch?.[1] !== undefined) {
    const matched = words(roleMatch[1]);
    if (!/^(?:trustee|member)$/iu.test(matched)) {
      role = matched;
    }
    candidate = words(candidate.slice(0, roleMatch.index));
  }
  candidate = words(candidate.replace(HONORIFIC_RE, ''));
  if (candidate === '' || HIRED_STAFF_RE.test(candidate) || looksPersonal(candidate)) return null;

  const holder = holderName(candidate);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(candidate, holder)
  ) {
    return null;
  }
  return { full: holder.full, role };
}

export type ParseMtBoardResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly droppedEndedTerms: number;
  readonly droppedContact: number;
};

// --- 1. Valley County (Hinsdale & Saint Marie fire boards, no terms printed) ---

function matchValleyFireBoardHeading(line: string): string | null {
  if (/\bhinsdale\b/iu.test(line) && /\bfire\b/iu.test(line)) {
    return 'Hinsdale Rural Fire District';
  }
  if (/\b(?:saint|st\.?)\s+marie\b/iu.test(line) && /\bfire\b/iu.test(line)) {
    return 'Saint Marie Rural Fire District';
  }
  return null;
}

const OTHER_BOARD_HEADING_RE =
  /\b(?:board|commission|committee|district|authority|council|museum|library|weed|fair|cemetery|airport|hospital|health|planning|zoning|tv\s+district|conservation|tax\s+appeal|aging|park)\b/iu;

/**
 * Parses Valley County's County Boards page for Hinsdale Rural Fire District and Saint Marie Rural
 * Fire District trustees. These boards do not print term dates (`termStart: null, termEnd: null`).
 */
export function parseMtValleyCountyBoardsHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): ParseMtBoardResult {
  const sourceUrl = opts.sourceUrl ?? MT_VALLEY_BOARDS_URL;
  const lines = extractLinesFromHtml(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentBoard: string | null = null;

  for (const rawLine of lines) {
    const fireBoard = matchValleyFireBoardHeading(rawLine);
    if (fireBoard !== null) {
      currentBoard = fireBoard;
      continue;
    }

    // Stop when another unrelated county board heading begins.
    if (
      currentBoard !== null &&
      OTHER_BOARD_HEADING_RE.test(rawLine) &&
      !/\b(?:trustee|member|chair|president|board\s+of\s+trustees)\b/iu.test(rawLine)
    ) {
      currentBoard = null;
      continue;
    }

    if (currentBoard === null) continue;
    if (ADDRESS_ONLY_LINE_RE.test(rawLine)) continue;

    const segments = rawLine
      .split('|')
      .map((s) => words(s))
      .filter((s) => s !== '');
    for (const seg of segments) {
      if (isExplicitVacancyText(seg)) {
        unread.push(`Valley County ${currentBoard}: Vacant`);
        continue;
      }
      const parsed = parseNameAndRole(seg);
      if (parsed === null) continue;
      const holder = holderName(parsed.full);
      if (holder === null || holder.first === null || holder.last === null) continue;
      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const key = `${currentBoard}|${personId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const quoteParts = [
        `${currentBoard} (Valley County)`,
        'Trustee',
        parsed.role,
        holder.full,
      ].filter((part): part is string => part !== null && part !== '');

      rows.push(
        directoryRow({
          directory: MT_COUNTY_BOARDS_WAVE2.key,
          unit: {
            state: 'MT',
            name: currentBoard,
            kind: 'special_district',
            county: 'Valley County',
          },
          officeTitle: 'Trustee',
          bodyName: 'Board of Trustees',
          holder,
          role: parsed.role,
          termStart: null,
          termEnd: null,
          selection: 'elected',
          sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
        }),
      );
    }
  }

  rows.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.holder?.full ?? ''}`, `${b.unit.name}|${b.holder?.full ?? ''}`),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    droppedEndedTerms: 0,
    droppedContact: cleaned.droppedContact,
  };
}

// --- 2. Fallon County (Jan 2025 doc: Baker & Plevna fire + 2 water/sewer boards, termEnd > 2026) ---

function matchFallonBoardHeading(line: string): {
  readonly name: string;
  readonly officeTitle: 'Trustee' | 'Director';
  readonly bodyName: string;
} | null {
  if (/\bbaker\b/iu.test(line) && /\bfire\b/iu.test(line)) {
    return {
      name: 'Baker Rural Fire District',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
    };
  }
  if (/\bplevna\b/iu.test(line) && /\bfire\b/iu.test(line)) {
    return {
      name: 'Plevna Rural Fire District',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
    };
  }
  if (/\bnorth\s+baker\b/iu.test(line) && /\bwater\b/iu.test(line)) {
    return {
      name: 'North Baker Water and Sewer District',
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
    };
  }
  if (/\bfallon\s+county\b/iu.test(line) && /\bwater\b/iu.test(line)) {
    return {
      name: 'Fallon County Water and Sewer District',
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
    };
  }
  return null;
}

function detectFallonEditionDate(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 20)) {
    const m =
      /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/iu.exec(
        line,
      );
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const months = [
        'january',
        'february',
        'march',
        'april',
        'may',
        'june',
        'july',
        'august',
        'september',
        'october',
        'november',
        'december',
      ];
      const idx = months.indexOf(m[1].toLowerCase());
      if (idx >= 0) return `${m[2]}-${String(idx + 1).padStart(2, '0')}`;
    }
  }
  return '2025-01';
}

/** Discovers a county boards PDF link on the Fallon County boards HTML page if present. */
export function extractFallonBoardsPdfLink(
  html: string,
  baseUrl: string = MT_FALLON_BOARDS_URL,
): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_idx, el) => {
    if (found !== null) return;
    const href = $(el).attr('href')?.trim();
    const text = words($(el).text()).toLowerCase();
    if (!href) return;
    if (
      /\.pdf(?:[?#]|$)/iu.test(href) &&
      /board|committee|directory|roster|fire|water/iu.test(`${href} ${text}`)
    ) {
      try {
        const safe = officialUrl(new URL(href, baseUrl).toString());
        if (safe !== null && new URL(safe).hostname.toLowerCase() === 'falloncountymt.gov') {
          found = safe;
        }
      } catch {
        // Ignore malformed links.
      }
    }
  });
  return found;
}

/**
 * Parses Fallon County's boards roster text (from HTML or extracted PDF lines) strictly in memory:
 * - Strips home street addresses, PO boxes, phones, and emails before emitting rows.
 * - Seats ONLY Baker/Plevna rural fire trustees and Fallon County / North Baker water & sewer
 *   directors whose printed term ends strictly after 2026 (`endYear >= 2027`).
 */
export function parseMtFallonCountyBoardsText(
  lines: readonly string[],
  opts: { readonly sourceUrl?: string; readonly readOn: string; readonly asOf?: string | null },
): ParseMtBoardResult {
  const sourceUrl = opts.sourceUrl ?? MT_FALLON_BOARDS_URL;
  const asOf = opts.asOf ?? detectFallonEditionDate(lines);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let droppedEndedTerms = 0;

  let currentBoard: {
    readonly name: string;
    readonly officeTitle: 'Trustee' | 'Director';
    readonly bodyName: string;
  } | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    const matchedBoard = matchFallonBoardHeading(line);
    if (matchedBoard !== null) {
      currentBoard = matchedBoard;
      continue;
    }

    if (
      currentBoard !== null &&
      OTHER_BOARD_HEADING_RE.test(line) &&
      !/\b(?:trustee|director|member|chair|president|term|exp)\b/iu.test(line)
    ) {
      currentBoard = null;
      continue;
    }

    if (currentBoard === null) continue;
    if (ADDRESS_ONLY_LINE_RE.test(line)) continue;
    if (isExplicitVacancyText(line)) {
      unread.push(`Fallon County ${currentBoard.name}: Vacant`);
      continue;
    }

    const term = extractTermInfo(line);
    // Split pipe-delimited columns or extract person segment before contact info.
    const parts = line
      .split('|')
      .map((p) => words(p))
      .filter((p) => p !== '');
    const candidatePart = parts.find(
      (p) => !ADDRESS_ONLY_LINE_RE.test(p) && parseNameAndRole(p) !== null,
    );
    if (candidatePart === undefined) continue;

    const parsedPerson = parseNameAndRole(candidatePart);
    if (parsedPerson === null) continue;

    // TRAP: January 2025 Fallon County document MUST seat ONLY terms ending after 2026 (`>= 2027`).
    if (
      term.termEnd === null ||
      term.endYear === null ||
      term.endYear < MT_FALLON_MIN_TERM_END_YEAR ||
      isTermEndBeyondReaderFloor(term.termEnd, opts.readOn)
    ) {
      droppedEndedTerms += 1;
      unread.push(
        `Fallon County ${currentBoard.name}: held/dropped term ending ${term.termEnd ?? 'unprinted'} (requires > 2026)`,
      );
      continue;
    }

    const holder = holderName(parsedPerson.full);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const key = `${currentBoard.name}|${personId}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const quoteParts = [
      `${currentBoard.name} (Fallon County)`,
      currentBoard.officeTitle,
      parsedPerson.role,
      holder.full,
      `term ends ${term.termEnd}`,
      asOf !== null ? `as of ${asOf}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: MT_COUNTY_BOARDS_WAVE2.key,
        unit: {
          state: 'MT',
          name: currentBoard.name,
          kind: 'special_district',
          county: 'Fallon County',
        },
        officeTitle: currentBoard.officeTitle,
        bodyName: currentBoard.bodyName,
        holder,
        role: parsedPerson.role,
        termStart: term.termStart,
        termEnd: term.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.holder?.full ?? ''}`, `${b.unit.name}|${b.holder?.full ?? ''}`),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    droppedEndedTerms,
    droppedContact: cleaned.droppedContact,
  };
}

/** Parses PDF lines from Fallon County's boards PDF strictly in memory. */
export function parseMtFallonCountyBoardsPdfLines(
  pages: readonly (readonly PdfLine[])[],
  opts: { readonly sourceUrl?: string; readonly readOn: string; readonly asOf?: string | null },
): ParseMtBoardResult {
  const lines: string[] = [];
  for (const page of pages) {
    for (const row of page) {
      const joined = words(row.map((item) => item.str).join(' '));
      if (joined !== '') lines.push(joined);
    }
  }
  return parseMtFallonCountyBoardsText(lines, opts);
}

// --- 3. Pondera County (Rural Fire District Board) ---

/**
 * Parses Pondera County's boards page for the elected Pondera County Rural Fire District board,
 * skipping advisory/appointed boards and dropping expired terms via `isTermEndBeyondReaderFloor`.
 */
export function parseMtPonderaCountyBoardsHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string; readonly asOf?: string | null },
): ParseMtBoardResult {
  const sourceUrl = opts.sourceUrl ?? MT_PONDERA_BOARDS_URL;
  const lines = extractLinesFromHtml(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let droppedEndedTerms = 0;
  let inFireBoard = false;

  for (const rawLine of lines) {
    if (/\brural\s+fire\b|\bfire\s+(?:district\s+)?board\b/iu.test(rawLine)) {
      inFireBoard = true;
      continue;
    }

    if (
      inFireBoard &&
      OTHER_BOARD_HEADING_RE.test(rawLine) &&
      !/\b(?:fire|trustee|member|chair|president|term|exp)\b/iu.test(rawLine)
    ) {
      inFireBoard = false;
      continue;
    }

    if (!inFireBoard) continue;
    if (ADDRESS_ONLY_LINE_RE.test(rawLine)) continue;
    if (isExplicitVacancyText(rawLine)) {
      unread.push('Pondera County Rural Fire District: Vacant');
      continue;
    }

    const term = extractTermInfo(rawLine);
    const parsedPerson = parseNameAndRole(rawLine);
    if (parsedPerson === null) continue;

    if (term.termEnd !== null && isTermEndBeyondReaderFloor(term.termEnd, opts.readOn)) {
      droppedEndedTerms += 1;
      unread.push(
        `Pondera County Rural Fire District: dropped ended term ${term.termStart ?? '?'}-${term.termEnd}`,
      );
      continue;
    }

    const holder = holderName(parsedPerson.full);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(personId)) continue;
    seen.add(personId);

    const quoteParts = [
      'Pondera County Rural Fire District (Pondera County)',
      'Trustee',
      parsedPerson.role,
      holder.full,
      term.termEnd !== null ? `term ends ${term.termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: MT_COUNTY_BOARDS_WAVE2.key,
        unit: {
          state: 'MT',
          name: 'Pondera County Rural Fire District',
          kind: 'special_district',
          county: 'Pondera County',
        },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder,
        role: parsedPerson.role,
        termStart: term.termStart,
        termEnd: term.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf: opts.asOf ?? null,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    droppedEndedTerms,
    droppedContact: cleaned.droppedContact,
  };
}

/**
 * Reads Valley, Fallon, and Pondera County board rosters strictly in memory (`transientStream: true`).
 * Never fetches Hill County (403 refused/closed) or Granite County (unresponsive).
 */
export async function readMtCountyBoardsWave2(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_COUNTY_BOARDS_WAVE2.key;
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  // 1. Valley County
  const valleyRes = await streamTransient(ctx, MT_VALLEY_BOARDS_URL, 'MT', MAX_DOC_BYTES);
  if (valleyRes.kind === 'ok') {
    documents += 1;
    const parsed = parseMtValleyCountyBoardsHtml(valleyRes.bytes.toString('utf8'), {
      sourceUrl: valleyRes.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
    droppedContact += parsed.droppedContact;
  } else if (valleyRes.kind === 'refused') {
    refused.push(MT_VALLEY_BOARDS_URL);
  } else {
    failed.push(MT_VALLEY_BOARDS_URL);
  }

  // 2. Fallon County (HTML page, or PDF linked from it)
  const fallonRes = await streamTransient(ctx, MT_FALLON_BOARDS_URL, 'MT', MAX_DOC_BYTES);
  if (fallonRes.kind === 'ok') {
    documents += 1;
    if (isPdfBytes(fallonRes.bytes)) {
      const pdfPages = await pdfPageLines(fallonRes.bytes);
      const parsed = parseMtFallonCountyBoardsPdfLines(pdfPages, {
        sourceUrl: fallonRes.finalUrl,
        readOn: ctx.today,
      });
      allRows.push(...parsed.rows);
      unread.push(...parsed.unread);
      droppedContact += parsed.droppedContact;
    } else {
      const html = fallonRes.bytes.toString('utf8');
      const pdfUrl = extractFallonBoardsPdfLink(html, fallonRes.finalUrl);
      if (pdfUrl !== null) {
        const pdfRes = await streamTransient(ctx, pdfUrl, 'MT', MAX_DOC_BYTES);
        if (pdfRes.kind === 'ok' && isPdfBytes(pdfRes.bytes)) {
          documents += 1;
          const pdfPages = await pdfPageLines(pdfRes.bytes);
          const parsed = parseMtFallonCountyBoardsPdfLines(pdfPages, {
            sourceUrl: pdfRes.finalUrl,
            readOn: ctx.today,
          });
          allRows.push(...parsed.rows);
          unread.push(...parsed.unread);
          droppedContact += parsed.droppedContact;
        } else {
          const parsed = parseMtFallonCountyBoardsText(extractLinesFromHtml(html), {
            sourceUrl: fallonRes.finalUrl,
            readOn: ctx.today,
          });
          allRows.push(...parsed.rows);
          unread.push(...parsed.unread);
          droppedContact += parsed.droppedContact;
        }
      } else {
        const parsed = parseMtFallonCountyBoardsText(extractLinesFromHtml(html), {
          sourceUrl: fallonRes.finalUrl,
          readOn: ctx.today,
        });
        allRows.push(...parsed.rows);
        unread.push(...parsed.unread);
        droppedContact += parsed.droppedContact;
      }
    }
  } else if (fallonRes.kind === 'refused') {
    refused.push(MT_FALLON_BOARDS_URL);
  } else {
    failed.push(MT_FALLON_BOARDS_URL);
  }

  // 3. Pondera County
  const ponderaRes = await streamTransient(ctx, MT_PONDERA_BOARDS_URL, 'MT', MAX_DOC_BYTES);
  if (ponderaRes.kind === 'ok') {
    documents += 1;
    const parsed = parseMtPonderaCountyBoardsHtml(ponderaRes.bytes.toString('utf8'), {
      sourceUrl: ponderaRes.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
    droppedContact += parsed.droppedContact;
  } else if (ponderaRes.kind === 'refused') {
    refused.push(MT_PONDERA_BOARDS_URL);
  } else {
    failed.push(MT_PONDERA_BOARDS_URL);
  }

  const cleaned = cleanRows(allRows);
  droppedContact += cleaned.droppedContact;
  if (cleaned.rows.length === 0) {
    if (refused.length > 0 && documents === 0) {
      return { kind: 'refused', directory, url: refused[0] ?? MT_VALLEY_BOARDS_URL, status: 403 };
    }
    if (documents === 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? MT_VALLEY_BOARDS_URL };
    }
    return { kind: 'format', directory, url: MT_VALLEY_BOARDS_URL };
  }

  const cleanUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, cleanUnread.length),
    refused,
    failed,
    unreadLines: cleanUnread,
  };
}
