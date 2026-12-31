// Westchester County, New York Board of Elections certified canvass book reader
// (`ny-westchester-canvass`).
//
// Reads Westchester County's page-per-contest official canvass books for 2023 and 2025
// (November 2026 is already served by Enhanced Voting):
// - 2023: gencanvasbook2023.pdf
// - 2025: 2025-general-election-canvass.pdf (739 pages)
//
// Key properties:
// - Extracts every page up to `WESTCHESTER_MAX_PAGES` (1,200; explicitly >= 1,000) in chunks so
//   739-page books are never silently truncated at 400 pages, normalizing page rotation for turned
//   table headers.
// - Parses per-contest election-district tables and party-line totals, summing New York fusion
//   party lines for the same candidate (e.g. DEM + WFP + CON).
// - Takes board seat counts (`vote_for` / `magnitude`) from Westchester's county Offices-to-be-
//   Elected file because the canvass book itself prints no vote-for count.
// - Preserves ward and council-district labels for Mount Vernon, New Rochelle, and Yonkers.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { parseNyContestMeta } from './contest-maps/ny.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ny-westchester-canvass' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const WESTCHESTER_RESULTS_INDEX_URL =
  'https://citizenparticipation.westchestercountyny.gov/election-results';
const WESTCHESTER_HOST = 'citizenparticipation.westchestercountyny.gov';
const COUNTY_NAME = 'Westchester County';

/**
 * Maximum page budget for Westchester County canvass books. The 2025 book has 739 pages, so this
 * limit is explicitly >= 1,000 (never stopping at 400 pages).
 */
export const WESTCHESTER_MAX_PAGES = 1200;
/** Default chunk size for streaming page extraction over large canvass books. */
export const WESTCHESTER_PAGE_CHUNK_SIZE = 100;

/** Verified official Westchester County General Election canvass book PDFs (2023 and 2025). */
export const WESTCHESTER_CANVASS_BOOKS: Readonly<
  Record<string, { readonly canvassUrl: string; readonly officesUrl?: string }>
> = Object.freeze({
  '2023-11-07': {
    canvassUrl:
      'https://citizenparticipation.westchestercountyny.gov/images/stories/pdfs/gencanvasbook2023.pdf',
  },
  '2025-11-04': {
    canvassUrl:
      'https://citizenparticipation.westchestercountyny.gov/images/stories/pdfs/2025/2025-general-election-canvass.pdf',
  },
});

const UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night|draft)\b/iu;
const BALLOT_QUESTION_RE =
  /\b(?:proposal|proposition|amendment|referendum|ballot\s+(?:question|measure))\b/iu;

const PARTY_CODE_MAP: Readonly<Record<string, string>> = {
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  D: 'DEM',
  REP: 'REP',
  REPUBLICAN: 'REP',
  R: 'REP',
  CON: 'Conservative',
  CONSERVATIVE: 'Conservative',
  CRV: 'Conservative',
  C: 'Conservative',
  WFP: 'WFP',
  WOR: 'WFP',
  WF: 'WFP',
  'WORKING FAMILIES': 'WFP',
  IND: 'Independence',
  INDEPENDENCE: 'Independence',
  IDP: 'Independence',
  INDEPENDENT: 'Independence',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
};
const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

/** Single-seat offices whose vote-for count is unambiguously 1 even without the offices list. */
const SINGLE_SEAT_OFFICE_RE =
  /\b(?:mayor|supervisor|county\s+executive|district\s+attorney|county\s+clerk|town\s+clerk|city\s+clerk|village\s+clerk|comptroller|treasurer|sheriff|surrogate|receiver\s+of\s+taxes|tax\s+collector|superintendent\s+of\s+highways|highway\s+superintendent|council\s+president|president\s+of\s+the\s+(?:common\s+|city\s+)?council)\b/iu;

/** Cities in Westchester whose council ward/district labels must be preserved explicitly. */
const WARD_PRESERVE_CITY_RE = /\b(?:mount\s+vernon|new\s+rochelle|yonkers)\b/iu;

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
};

export type ExtractCanvassBookPagesOptions = {
  /** Explicit upper page bound; must be >= 1000 for full Westchester canvass books (default 1200). */
  readonly maxPages?: number;
  /** Number of pages read per chunk before yielding to GC (default 100). */
  readonly chunkSize?: number;
};

export type ExtractedCanvassBook = {
  readonly totalPages: number;
  readonly pagesRead: number;
  readonly pageTexts: readonly string[];
};

/**
 * Extracts text lines page-by-page from a Westchester canvass book PDF in chunks, honoring
 * `maxPages` (default `WESTCHESTER_MAX_PAGES = 1200`, never silently stopping at 400 pages) and
 * normalizing rotated landscape page coordinates via each page's viewport transform.
 */
export async function extractCanvassBookPages(
  raw: Uint8Array,
  options?: ExtractCanvassBookPagesOptions,
): Promise<ExtractedCanvassBook> {
  const maxPages = options?.maxPages ?? WESTCHESTER_MAX_PAGES;
  const chunkSize = Math.max(1, options?.chunkSize ?? WESTCHESTER_PAGE_CHUNK_SIZE);

  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'Westchester canvass book is not a readable PDF');
  }

  const totalPages = doc.numPages;
  if (totalPages > maxPages) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `Westchester canvass book has ${String(totalPages)} pages, exceeding maxPages (${String(maxPages)})`,
    );
  }

  const pageTexts: string[] = [];
  for (let start = 1; start <= totalPages; start += chunkSize) {
    const end = Math.min(totalPages, start + chunkSize - 1);
    for (let pageNum = start; pageNum <= end; pageNum += 1) {
      let page: Awaited<ReturnType<typeof doc.getPage>> | undefined;
      try {
        page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1 });
        const [va = 1, vb = 0, vc = 0, vd = -1, ve = 0, vf = viewport.height] = viewport.transform;
        const content = await page.getTextContent();
        const glyphs: PdfGlyph[] = [];
        for (const item of content.items) {
          if (!('str' in item)) continue;
          const text = item.str.replace(/\s+/gu, ' ').trim();
          if (text === '') continue;
          const t = item.transform as readonly number[];
          const tx = t[4] ?? 0;
          const ty = t[5] ?? 0;
          const vx = va * tx + vc * ty + ve;
          const vy = vb * tx + vd * ty + vf;
          const width = 'width' in item && typeof item.width === 'number' ? item.width : 0;
          glyphs.push({ x: vx, y: vy, width, text });
        }
        pageTexts.push(rebuildPageLines(glyphs).join('\n'));
      } catch {
        throw new ResultsFormatError(
          SOURCE_ID,
          `failed to read page ${String(pageNum)} of Westchester canvass book`,
        );
      } finally {
        const cleanable = page as { cleanup?: () => void } | undefined;
        cleanable?.cleanup?.();
      }
    }
  }

  return {
    totalPages,
    pagesRead: pageTexts.length,
    pageTexts,
  };
}

function rebuildPageLines(glyphs: readonly PdfGlyph[]): string[] {
  const sorted = [...glyphs].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: PdfGlyph[][] = [];
  for (const g of sorted) {
    const last = rows.at(-1);
    const anchor = last?.[0];
    if (last !== undefined && anchor !== undefined && Math.abs(anchor.y - g.y) <= 2.5) {
      last.push(g);
    } else {
      rows.push([g]);
    }
  }
  return rows.map((row) => {
    const ordered = [...row].sort((a, b) => a.x - b.x);
    let line = '';
    for (let i = 0; i < ordered.length; i += 1) {
      const curr = ordered[i];
      if (curr === undefined) continue;
      if (i > 0) {
        const prev = ordered[i - 1];
        const gap = prev === undefined ? 10 : curr.x - (prev.x + prev.width);
        line += gap < 9 ? ' ' : '\t';
      }
      line += curr.text;
    }
    return line;
  });
}

// --- Offices-to-be-elected vote-for table -------------------------------------------------------

export type WestchesterOfficeSeatSpec = {
  /** Normalized lookup key: `municipality|office|ward`. */
  readonly key: string;
  readonly rawTitle: string;
  readonly voteFor: number;
};

/**
 * Normalizes a Westchester contest title (and optional ward/district label) into a stable lookup
 * key for joining canvass book pages with the county's Offices-to-be-Elected file.
 */
export function normalizeWestchesterContestKey(
  contestTitle: string,
  wardOrDistrict?: string | null,
): string {
  const meta = parseNyContestMeta(contestTitle);
  const effectiveWard = (wardOrDistrict ?? meta.wardOrDistrict ?? '').toLowerCase().trim();
  const base = contestTitle
    .toLowerCase()
    .replace(/\(\s*(?:vote\s+for|elect)[^)]*\)/gu, ' ')
    .replace(/\b(?:vote\s+for|elect)\s+\d+\b/gu, ' ')
    .replace(/\b(?:2|4)[- ]?(?:year|yr)s?(?:\s+term)?\b/gu, ' ')
    .replace(/\b(?:unexpired|full|short|partial)\s+term\b/gu, ' ')
    .replace(
      /\b(?:council(?: ?member|person|man|woman)s?|common\s+council(?:\s+members?)?|city\s+council(?:\s+members?)?|town\s+board(?:\s+members?)?|alderm[ae]n)\b/gu,
      'council',
    )
    .replace(/\b(?:board\s+of\s+trustees|village\s+trustees?|trustees?)\b/gu, 'trustee')
    .replace(/\b(?:city|town|village)\s+of\s+/gu, '')
    .replace(/\b(?:city|town|village)\b/gu, ' ')
    .replace(/\b(?:ward|council\s+district|district|dist\.?)\s*#?\s*0*\d{1,2}\b/gu, ' ')
    .replace(/\b0*\d{1,2}(?:st|nd|rd|th)\s+(?:ward|council\s+district|district)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${base}|${effectiveWard}`;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseSeatNumber(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (/^\d{1,2}$/u.test(cleaned)) {
    const n = Number(cleaned);
    return n >= 1 && n <= 20 ? n : null;
  }
  return NUMBER_WORDS[cleaned] ?? null;
}

/**
 * Parses Westchester County's "Offices to be Elected" text (tab-, pipe-, comma-, or space-
 * formatted table lines) into a `Map<normalizedKey, voteFor>` so multi-seat boards receive exact
 * seat counts even though the canvass book prints no vote-for line.
 */
export function parseWestchesterOfficesToBeElected(text: string): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  let currentMunicipality = '';

  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmedRaw = rawLine.trim();
    const line = cleanCell(rawLine).trim();
    if (
      line === '' ||
      /^(?:municipality|office|title|seats|vote\s+for|term|page\s+\d)/iu.test(line)
    ) {
      continue;
    }

    // Section heading naming a municipality (e.g., `TOWN OF BEDFORD`, `CITY OF NEW ROCHELLE`).
    const muniHeader = /^(?:(?:city|town|village)\s+of\s+[a-z .'-]+)$/iu.exec(line);
    if (muniHeader !== null && !/\d/u.test(line)) {
      currentMunicipality = line;
      continue;
    }

    // Delimited table row: `Municipality \t Office \t Vote For` or `Office \t Vote For` (tab or pipe).
    const parts = trimmedRaw.includes('\t')
      ? trimmedRaw
          .split('\t')
          .map((p) => cleanCell(p).trim())
          .filter((p) => p !== '')
      : trimmedRaw.includes('|')
        ? trimmedRaw
            .split('|')
            .map((p) => cleanCell(p).trim())
            .filter((p) => p !== '')
        : null;

    if (parts !== null && parts.length >= 2) {
      let seatCount: number | null = null;
      let seatIndex = -1;
      for (let i = parts.length - 1; i >= 1; i -= 1) {
        const part = parts[i] ?? '';
        const vf =
          /^(?:(?:vote\s+for|elect|seats?\s*:?)\s*)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+seats?)?$/iu.exec(
            part,
          );
        if (vf?.[1] !== undefined) {
          seatCount = parseSeatNumber(vf[1]);
          seatIndex = i;
          break;
        }
      }
      if (seatCount !== null && seatIndex >= 1) {
        const titleParts = parts
          .slice(0, seatIndex)
          .filter((p) => !/^(?:2|4)[- ]?(?:yr|year)s?(?:\s+term)?$/iu.test(p));
        const combined = titleParts.join(' ');
        const fullTitle =
          currentMunicipality !== '' &&
          !combined
            .toLowerCase()
            .includes(
              currentMunicipality.replace(/^(?:city|town|village)\s+of\s+/iu, '').toLowerCase(),
            )
            ? `${currentMunicipality} ${combined}`
            : combined;
        map.set(normalizeWestchesterContestKey(fullTitle), seatCount);
        continue;
      }
    }

    // Inline phrasing: `Town of Bedford Council Member - Vote for 2` or `Mount Vernon City Council (Elect 3)`.
    const inline =
      /^(?<title>.+?)(?:\s*[-–—,]\s*|\s*\(\s*|\s+)(?:vote\s+for|elect|seats?\s*:?)\s+(?<count>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*\)?$/iu.exec(
        line,
      );
    if (inline?.groups?.['title'] !== undefined && inline.groups['count'] !== undefined) {
      const seatCount = parseSeatNumber(inline.groups['count']);
      if (seatCount !== null) {
        const rawTitle = inline.groups['title'].trim();
        const fullTitle =
          currentMunicipality !== '' &&
          !rawTitle
            .toLowerCase()
            .includes(
              currentMunicipality.replace(/^(?:city|town|village)\s+of\s+/iu, '').toLowerCase(),
            )
            ? `${currentMunicipality} ${rawTitle}`
            : rawTitle;
        map.set(normalizeWestchesterContestKey(fullTitle), seatCount);
      }
    }
  }

  return map;
}

// --- Canvass book page parser -------------------------------------------------------------------

type FusionCandidate = {
  readonly name: string;
  votes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
};

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const key = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (key === '') return null;
  return PARTY_CODE_MAP[key] ?? null;
}

function addFusionVotes(
  map: Map<string, FusionCandidate>,
  name: string,
  party: string | null,
  votes: number,
): void {
  const key = name.toLowerCase();
  let entry = map.get(key);
  if (entry === undefined) {
    entry = { name, votes: 0, partyVotes: new Map(), partyOrder: [] };
    map.set(key, entry);
  }
  entry.votes += votes;
  if (party !== null) {
    if (!entry.partyVotes.has(party)) entry.partyOrder.push(party);
    entry.partyVotes.set(party, (entry.partyVotes.get(party) ?? 0) + votes);
  }
}

function pickFusionParty(entry: FusionCandidate): string | null {
  if (entry.partyOrder.length === 0) return null;
  const majors = entry.partyOrder.filter((p) => MAJOR_PARTIES.has(p));
  const pool = majors.length > 0 ? majors : entry.partyOrder;
  let best = pool[0] ?? null;
  let bestVotes = best === null ? -1 : (entry.partyVotes.get(best) ?? 0);
  for (const p of pool.slice(1)) {
    const v = entry.partyVotes.get(p) ?? 0;
    if (v > bestVotes) {
      best = p;
      bestVotes = v;
    }
  }
  return best;
}

const SKIP_BOILERPLATE_RE =
  /^(?:westchester\s+county\s+board\s+of\s+elections|official\s+(?:statement\s+of\s+)?canvass|statement\s+of\s+canvass|general\s+election\s*[-–—]?\s*(?:november\s+\d{1,2},?\s+\d{4}|\d{4})|november\s+\d{1,2},?\s+\d{4}|page\s+\d+(?:\s+of\s+\d+)?|election\s+district|printed\s+on|canvass\s+of\s+votes|table\s+of\s+contents|index\b)/iu;

const NON_CANDIDATE_COL_RE =
  /^(?:total|grand\s+total|whole\s+number|total\s+votes|ballots\s+cast|blank|blanks|void|voids|overvotes?|undervotes?|blank\s*&\s*void|blank\/void|unrecorded|registered|turnout|e\.?d\.?|election\s+district|district|precinct|municipality)$/iu;

const WRITE_IN_COL_RE = /^(?:write[- ]?ins?|scattering|scattered)$/iu;

const CANDIDATE_PARTY_COL_RE =
  /^(?<name>.+?)\s*(?:\((?<p1>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families)\)|[-–—]\s*(?<p2>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families)|(?:\s+(?<p3>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN)))$/iu;

const PARTY_PREFIX_COL_RE =
  /^(?<party>DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families)\s*[-–—:]?\s+(?<name>.+)$/iu;

const TOTAL_ROW_RE = /^(?:grand\s+)?totals?(?:\s+votes)?$/iu;

const ED_ROW_RE =
  /^(?:[A-Za-z .'-]+?\s+(?:ED\s*)?\d{1,3}(?:-\d{1,3})?|(?:ED|District|Ward)\s*\d{1,3}(?:-\d{1,3})?|\d{1,3}-\d{1,3})$/iu;

type ParsedColHeader =
  | { readonly kind: 'candidate'; readonly name: string; readonly party: string | null }
  | { readonly kind: 'writein' }
  | { readonly kind: 'skip' };

function classifyColumnHeader(raw: string): ParsedColHeader {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || NON_CANDIDATE_COL_RE.test(cleaned)) return { kind: 'skip' };
  if (WRITE_IN_COL_RE.test(cleaned)) return { kind: 'writein' };
  const suffix = CANDIDATE_PARTY_COL_RE.exec(cleaned);
  if (suffix?.groups?.['name'] !== undefined) {
    const party = normalizeParty(suffix.groups['p1'] ?? suffix.groups['p2'] ?? suffix.groups['p3']);
    const name = cleanCell(suffix.groups['name']);
    if (name !== '' && !NON_CANDIDATE_COL_RE.test(name)) {
      return { kind: 'candidate', name, party };
    }
  }
  const prefix = PARTY_PREFIX_COL_RE.exec(cleaned);
  if (prefix?.groups?.['name'] !== undefined) {
    const party = normalizeParty(prefix.groups['party']);
    const name = cleanCell(prefix.groups['name']);
    if (name !== '' && !NON_CANDIDATE_COL_RE.test(name)) {
      return { kind: 'candidate', name, party };
    }
  }
  return { kind: 'candidate', name: cleaned, party: null };
}

function parseIntCell(raw: string): number | null {
  const trimmed = raw.trim().replaceAll(',', '');
  if (!/^\d+$/u.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Normalizes a Westchester contest heading while explicitly preserving ward/district labels for
 * Mount Vernon, New Rochelle, and Yonkers (and any other warded contest).
 */
function formatWestchesterContestTitle(
  rawHeading: string,
  wardFromSubhead: string | null,
): { readonly contestName: string; readonly districtText: string | null } {
  const cleaned = cleanCell(rawHeading).replace(/\s+/gu, ' ').trim();
  const meta = parseNyContestMeta(cleaned);
  const wardOrDistrict = meta.wardOrDistrict ?? wardFromSubhead;
  if (
    wardOrDistrict !== null &&
    WARD_PRESERVE_CITY_RE.test(cleaned) &&
    !cleaned.toLowerCase().includes(wardOrDistrict.toLowerCase())
  ) {
    return {
      contestName: `${cleaned} - ${wardOrDistrict}`,
      districtText: wardOrDistrict,
    };
  }
  return {
    contestName: cleaned,
    districtText: wardOrDistrict,
  };
}

type OpenContest = {
  readonly key: string;
  readonly contestName: string;
  readonly districtText: string | null;
  readonly fusion: Map<string, FusionCandidate>;
  writeInTotal: number;
  hasExplicitTotalRow: boolean;
  readonly edSumFusion: Map<string, FusionCandidate>;
  edWriteInSum: number;
  readonly explicitTotalFusion: Map<string, FusionCandidate>;
  explicitWriteInTotal: number;
};

function getOrCreateContest(
  contests: Map<string, OpenContest>,
  contestName: string,
  districtText: string | null,
): OpenContest {
  const key = `${contestName.toLowerCase()}|${(districtText ?? '').toLowerCase()}`;
  let existing = contests.get(key);
  if (existing === undefined) {
    existing = {
      key,
      contestName,
      districtText,
      fusion: new Map(),
      writeInTotal: 0,
      hasExplicitTotalRow: false,
      edSumFusion: new Map(),
      edWriteInSum: 0,
      explicitTotalFusion: new Map(),
      explicitWriteInTotal: 0,
    };
    contests.set(key, existing);
  }
  return existing;
}

export type ParseWestchesterCanvassOptions = {
  readonly electionDate?: string | null;
  readonly electionLabel?: string | null;
  /** Map from `normalizeWestchesterContestKey(...)` to seat count from Offices-to-be-Elected. */
  readonly voteForByContest?: ReadonlyMap<string, number>;
  /** Raw Offices-to-be-Elected text (parsed automatically if `voteForByContest` is omitted). */
  readonly officesToBeElectedText?: string | null;
  /** Maximum PDF pages when parsing PDF bytes (defaults to `WESTCHESTER_MAX_PAGES = 1200`). */
  readonly maxPages?: number;
};

export type WestchesterCanvassParseResult = {
  readonly official: boolean;
  readonly pagesProcessed: number;
  readonly tallies: readonly ContestTally[];
};

/**
 * Parses page-per-contest text pages from a Westchester County official canvass book (2023 or
 * 2025). Supports both:
 * 1. Tabular ED-by-party-line pages (candidate+party columns, ED vote rows, and `Total` row)
 * 2. Line-per-party-line summary blocks (`Candidate Name (DEM)  1,240`)
 *
 * Sums fusion party lines for the same candidate across DEM, REP, CON, WFP, etc., attaches
 * `vote_for` counts from the county Offices-to-be-Elected table, and preserves ward/district
 * labels for Mount Vernon, New Rochelle, and Yonkers.
 */
export function parseWestchesterCanvassPages(
  pageTexts: readonly string[],
  options?: ParseWestchesterCanvassOptions,
): WestchesterCanvassParseResult {
  const fullTextHead = pageTexts.slice(0, 5).join('\n');
  if (UNOFFICIAL_RE.test(fullTextHead)) {
    throw new ResultsFormatError(SOURCE_ID, 'Westchester canvass book is marked unofficial');
  }

  const voteForMap =
    options?.voteForByContest ??
    (options?.officesToBeElectedText
      ? parseWestchesterOfficesToBeElected(options.officesToBeElectedText)
      : new Map<string, number>());

  const electionDate = options?.electionDate ?? null;
  const yearFromText = /\b(20\d{2})\b/u.exec(fullTextHead)?.[1];
  const electionLabel =
    options?.electionLabel ??
    (electionDate !== null
      ? `${electionDate.slice(0, 4)} General Election`
      : yearFromText !== undefined
        ? `${yearFromText} General Election`
        : 'General Election');

  const contests = new Map<string, OpenContest>();
  let activeContest: OpenContest | null = null;

  for (const pageText of pageTexts) {
    const rawLines = pageText
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter((l) => l !== '');
    if (rawLines.length === 0) continue;

    // Identify the contest heading on this page (and any separate ward/district subheading).
    let pageHeading: string | null = null;
    let wardSubhead: string | null = null;
    let colHeaders: ParsedColHeader[] | null = null;
    let headerLineIdx = -1;

    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i] ?? '';
      const cells = line
        .split('\t')
        .map((c) => c.trim())
        .filter((c) => c !== '');
      if (cells.length === 0) continue;

      if (cells.length === 1) {
        const solo = cells[0] ?? '';
        if (SKIP_BOILERPLATE_RE.test(solo)) continue;
        // Separate ward/district subheading line (e.g. `Ward 2`, `Council District 3`, `District 1`).
        const wardOnly = /^(?:council\s+)?(?:ward|district)\s*#?\s*\d{1,2}$/iu.exec(solo);
        if (wardOnly !== null) {
          wardSubhead = parseNyContestMeta(solo).wardOrDistrict;
          continue;
        }
        // Check for single-line summary vote row: `Jane Doe (DEM) 1,240`.
        const inlineVote = /^(?<cand>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/u.exec(solo);
        if (
          inlineVote?.groups?.['cand'] !== undefined &&
          inlineVote.groups['votes'] !== undefined &&
          pageHeading !== null
        ) {
          const candLabel = cleanCell(inlineVote.groups['cand']);
          if (
            !NON_CANDIDATE_COL_RE.test(candLabel) &&
            !/\b(?:ward|district|dist\.?)$/iu.test(candLabel)
          ) {
            break;
          }
        }
        if (pageHeading === null && !/^\d/u.test(solo) && solo.length <= 160) {
          pageHeading = solo;
        }
        continue;
      }

      // Multi-cell line: detect column header row (starts with `Election District` / `ED` / `District` or has candidate-party columns).
      const firstCell = cells[0] ?? '';
      const restCells = cells.slice(1);
      const numericRest = restCells.filter((c) => parseIntCell(c) !== null).length;
      if (numericRest === 0 && restCells.length >= 1) {
        const looksLikeTableHeader =
          /^(?:election\s+district|e\.?d\.?|district|municipality|precinct|candidate)$/iu.test(
            firstCell,
          ) || restCells.some((c) => CANDIDATE_PARTY_COL_RE.test(c) || WRITE_IN_COL_RE.test(c));
        if (looksLikeTableHeader) {
          colHeaders = restCells.map(classifyColumnHeader);
          headerLineIdx = i;
          break;
        }
      }
      // Two-cell key-value summary row (`Candidate (DEM)\t1,240`) with no ED header.
      if (cells.length === 2 && parseIntCell(cells[1] ?? '') !== null) {
        break;
      }
    }

    if (pageHeading !== null) {
      if (BALLOT_QUESTION_RE.test(pageHeading)) {
        activeContest = null;
        continue;
      }
      const { contestName, districtText } = formatWestchesterContestTitle(pageHeading, wardSubhead);
      activeContest = getOrCreateContest(contests, contestName, districtText);
    } else if (wardSubhead !== null && activeContest !== null) {
      const { contestName, districtText } = formatWestchesterContestTitle(
        activeContest.contestName,
        wardSubhead,
      );
      activeContest = getOrCreateContest(contests, contestName, districtText);
    }

    if (activeContest === null) continue;

    // Mode A: Tabular ED-by-party-line page.
    if (colHeaders !== null && headerLineIdx >= 0) {
      for (let i = headerLineIdx + 1; i < rawLines.length; i += 1) {
        const line = rawLines[i] ?? '';
        const cells = line.split('\t').map((c) => c.trim());
        if (cells.length < 2) continue;
        const rowLabel = cleanCell(cells[0] ?? '');
        if (rowLabel === '' || SKIP_BOILERPLATE_RE.test(rowLabel)) continue;

        const nums = cells.slice(1).map(parseIntCell);
        if (!nums.some((n) => n !== null)) continue;

        const isTotalRow = TOTAL_ROW_RE.test(rowLabel);
        const isEdRow =
          !isTotalRow && (ED_ROW_RE.test(rowLabel) || !NON_CANDIDATE_COL_RE.test(rowLabel));
        if (!isTotalRow && !isEdRow) continue;

        for (let c = 0; c < colHeaders.length && c < nums.length; c += 1) {
          const header = colHeaders[c];
          const val = nums[c];
          if (header === undefined || val === null || val === undefined) continue;
          if (header.kind === 'skip') continue;
          if (isTotalRow) {
            activeContest.hasExplicitTotalRow = true;
            if (header.kind === 'writein') {
              activeContest.explicitWriteInTotal += val;
            } else {
              addFusionVotes(activeContest.explicitTotalFusion, header.name, header.party, val);
            }
          } else if (header.kind === 'writein') {
            activeContest.edWriteInSum += val;
          } else {
            addFusionVotes(activeContest.edSumFusion, header.name, header.party, val);
          }
        }
      }
      continue;
    }

    // Mode B: Summary party-line rows (`Candidate Name (DEM)  1,240` or `Candidate Name (DEM)\t1,240`).
    for (const line of rawLines) {
      if (SKIP_BOILERPLATE_RE.test(line) || line === pageHeading) continue;
      let label: string | null = null;
      let votes: number | null = null;
      if (line.includes('\t')) {
        const parts = line
          .split('\t')
          .map((p) => p.trim())
          .filter((p) => p !== '');
        if (parts.length >= 2) {
          const maybeVotes = parseIntCell(parts[parts.length - 1] ?? '');
          if (maybeVotes !== null) {
            label = parts.slice(0, -1).join(' ');
            votes = maybeVotes;
          }
        }
      } else {
        const m = /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/u.exec(line);
        if (m?.groups?.['label'] !== undefined && m.groups['votes'] !== undefined) {
          label = m.groups['label'];
          votes = parseIntCell(m.groups['votes']);
        }
      }
      if (label === null || votes === null) continue;
      const col = classifyColumnHeader(label);
      if (col.kind === 'skip') continue;
      activeContest.hasExplicitTotalRow = true;
      if (col.kind === 'writein') {
        activeContest.explicitWriteInTotal += votes;
      } else {
        addFusionVotes(activeContest.explicitTotalFusion, col.name, col.party, votes);
      }
    }
  }

  const tallies: ContestTally[] = [];
  for (const contest of contests.values()) {
    const sourceMap = contest.hasExplicitTotalRow
      ? contest.explicitTotalFusion
      : contest.edSumFusion;
    const writeInTotal = contest.hasExplicitTotalRow
      ? contest.explicitWriteInTotal
      : contest.edWriteInSum;

    const voteFor = resolveWestchesterVoteFor(
      contest.contestName,
      contest.districtText,
      voteForMap,
    );

    const acc = new ContestAccumulator(contest.contestName, {
      districtText: contest.districtText,
      partyText: null,
      electionLabel,
    });
    for (const entry of sourceMap.values()) {
      acc.add({
        choice: entry.name,
        namedWriteIn: null,
        partyText: pickFusionParty(entry),
        votes: entry.votes,
        place: COUNTY_NAME,
        magnitude: voteFor,
      });
    }
    acc.writeInTotal += writeInTotal;
    const built = acc.tally(SOURCE_ID, COUNTY_NAME);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'no certified contests were parsed from Westchester canvass book',
    );
  }

  return {
    official: true,
    pagesProcessed: pageTexts.length,
    tallies: sortTallies(tallies),
  };
}

/**
 * Resolves `vote_for` (`magnitude`) for a Westchester canvass contest:
 * 1. Exact key match (including ward/district) in the county Offices-to-be-Elected map.
 * 2. Fallback to municipality+office key without ward if the offices file lists one row per office.
 * 3. Inline Vote-For count if printed.
 * 4. `1` for unambiguously single-seat executive/officer roles or single-member ward seats.
 * 5. `null` for multi-seat boards when no offices-to-be-elected count was supplied (never guess!).
 */
export function resolveWestchesterVoteFor(
  contestName: string,
  districtText: string | null,
  voteForMap: ReadonlyMap<string, number>,
): number | null {
  const exactKey = normalizeWestchesterContestKey(contestName, districtText);
  const exact = voteForMap.get(exactKey);
  if (exact !== undefined) return exact;

  const baseKey = normalizeWestchesterContestKey(contestName, '');
  const base = voteForMap.get(baseKey);
  if (base !== undefined) return base;

  const meta = parseNyContestMeta(contestName);
  if (meta.voteFor !== null) return meta.voteFor;

  if (SINGLE_SEAT_OFFICE_RE.test(contestName)) return 1;
  if (districtText !== null && /^(?:Ward|District)\s+\d+$/u.test(districtText)) return 1;
  return null;
}

/**
 * Attaches or updates `magnitude` (`vote_for`) on already-parsed Westchester tallies from a
 * county Offices-to-be-Elected seat-count map.
 */
export function attachWestchesterVoteFor(
  tallies: readonly ContestTally[],
  voteForMap: ReadonlyMap<string, number>,
): readonly ContestTally[] {
  return tallies.map((tally) => ({
    ...tally,
    magnitude: resolveWestchesterVoteFor(tally.contestName, tally.districtText, voteForMap),
  }));
}

/**
 * Extracts and parses a Westchester County official canvass book PDF (handling up to
 * `WESTCHESTER_MAX_PAGES = 1200` pages without 400-page truncation).
 */
export async function parseWestchesterCanvassPdf(
  raw: Uint8Array,
  options?: ParseWestchesterCanvassOptions,
): Promise<WestchesterCanvassParseResult> {
  const extracted = await extractCanvassBookPages(raw, {
    maxPages: options?.maxPages ?? WESTCHESTER_MAX_PAGES,
  });
  return parseWestchesterCanvassPages(extracted.pageTexts, options);
}

/**
 * Discovers Westchester County General Election canvass book PDF links from the county's
 * election-results page, merged with the verified 2023 and 2025 canvass book URLs.
 */
export function parseWestchesterCanvassLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const links = new Map<string, string>(
    Object.entries(WESTCHESTER_CANVASS_BOOKS).map(([date, entry]) => [date, entry.canvassUrl]),
  );
  const $ = load(html);
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== WESTCHESTER_HOST) {
      return;
    }
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (/\b(?:primary|village|special)\b/iu.test(combined)) return;
    if (!/\bcanvass?\b/iu.test(combined)) return;
    const yearMatch = /\b(202[35])\b/u.exec(combined);
    if (!yearMatch?.[1]) return;
    const date = yearMatch[1] === '2023' ? '2023-11-07' : '2025-11-04';
    if (!links.has(date)) {
      links.set(date, resolved.toString());
    }
  });
  return links;
}

export const nyWestchesterCanvassResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official Canvass',
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const known = new Set<string>(Object.keys(WESTCHESTER_CANVASS_BOOKS));
    const page = await fetchPage(ctx, nyWestchesterCanvassResults, WESTCHESTER_RESULTS_INDEX_URL);
    if (page !== null) {
      for (const date of parseWestchesterCanvassLinks(
        decodeText(page.bytes),
        page.finalUrl,
      ).keys()) {
        known.add(date);
      }
    }
    return [...known].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    let url = WESTCHESTER_CANVASS_BOOKS[date]?.canvassUrl;
    if (url === undefined) {
      const page = await fetchPage(ctx, nyWestchesterCanvassResults, WESTCHESTER_RESULTS_INDEX_URL);
      if (page === null) return null;
      url = parseWestchesterCanvassLinks(decodeText(page.bytes), page.finalUrl).get(date);
    }
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `westchester-canvass-${date}.pdf`,
    );
    return downloadExport(ctx, nyWestchesterCanvassResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseWestchesterCanvassPdf(raw, { electionDate: date })).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseWestchesterCanvassPdf(raw, { electionDate: stored.date })).official;
    } catch {
      return false;
    }
  },
};
