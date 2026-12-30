// Los Angeles Neighborhood Council election canvass and board affirmation reader.
// Reads the City Clerk's official Neighborhood Council election results index (which lists
// 87 councils across 12 regions: 66 with contested/voted canvass PDFs and 21 seated by Board
// Affirmation without a vote), pairs the 21 affirmed councils strictly against the City Clerk's
// Certified Candidate Lists page, and parses both PDF document formats into advisory DirectoryRows.
//
// Voted canvass winners carry `selection: 'elected'` and `electionMethod: 'Vote'`; affirmed
// councils without a vote carry `selection: null`, `role: 'Affirmed'`, and
// `electionMethod: 'Board Affirmation (Unopposed)'` so affirmed members are never mislabelled as
// elected by vote.
import { load } from 'cheerio';
import { extractPdfLines } from '../../crawlers/text-pdf.ts';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import { NonCensusUnitEntrySchema, type NonCensusUnitEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const LA_NC_RESULTS_URL =
  'https://clerk.lacity.gov/clerk-services/elections/neighborhood-council-elections/2025-nc-election-results';

export const LA_NC_CERTIFIED_URL =
  'https://clerk.lacity.gov/clerk-services/elections/neighborhood-council-elections/2025-list-certified-candidates';

/** Minimum number of councils expected on a healthy LA City Clerk results index page. */
export const LA_NC_MIN_EXPECTED_COUNCILS = 60;

const HTML_MAX_BYTES = 2_000_000;
const PDF_MAX_BYTES = 10_000_000;

export const LA_NEIGHBORHOOD_COUNCILS: DirectorySource = {
  key: 'la-neighborhood-councils',
  state: 'CA',
  name: 'Los Angeles Neighborhood Council Election Results and Board Affirmations',
  publisher: 'City of Los Angeles, Office of the City Clerk',
  url: LA_NC_RESULTS_URL,
  hosts: ['clerk.lacity.gov', 'cityclerk.lacity.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'electionMethod',
    'electionYears',
    'asOf',
  ],
  notes:
    'Reads the Los Angeles City Clerk Neighborhood Council official canvass PDFs (starred winners) and pairs the Board Affirmation councils strictly against the Certified Candidate Lists PDFs. Advisory bodies only; affirmed members are marked Board Affirmation (Unopposed) rather than elected by vote.',
};

export type LaNcVotedLink = {
  readonly councilName: string;
  readonly slug: string;
  readonly region: string | null;
  readonly pdfUrl: string;
};

export type LaNcAffirmedEntry = {
  readonly councilName: string;
  readonly slug: string;
  readonly region: string | null;
};

export type LaNcResultsIndex = {
  readonly voted: readonly LaNcVotedLink[];
  readonly affirmed: readonly LaNcAffirmedEntry[];
  readonly totalCouncils: number;
};

export type LaNcCertifiedLink = {
  readonly councilName: string;
  readonly slug: string;
  readonly pdfUrl: string;
  readonly hasAffirmationNote: boolean;
};

export type LaNcPdfParseResult = {
  readonly councilTitle: string | null;
  readonly electionDate: string | null;
  readonly electionYear: number | null;
  readonly rows: readonly DirectoryRow[];
  readonly contests: number;
  readonly seatsTotal: number;
  readonly countMismatches: readonly string[];
  readonly unread: readonly string[];
};

const MONTH_INDEX: Readonly<Record<string, number>> = Object.freeze({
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
});

const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
  'y',
]);

const ROMAN_SUFFIXES = new Set(['II', 'III', 'IV', 'V', 'VI']);

/** Normalizes a Los Angeles Neighborhood Council display name for cross-page matching. */
export function normalizeLaCouncilName(raw: string): string {
  return words(raw)
    .replace(/\s*\(?\s*board\s+affirmation\s*\)?\s*$/iu, '')
    .replace(/\*\s*$/u, '')
    .replace(/\s+neighborhood\s+council(?:\s*\([^)]+\))?$/iu, '')
    .trim();
}

/** Deterministic URL-safe slug for a Los Angeles Neighborhood Council name. */
export function laCouncilSlug(name: string): string {
  return normalizeLaCouncilName(name)
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/** Stable namespaced unit key for `data/added-units.yaml` (`la-nc:<slug>`). */
export function laNcUnitKey(slug: string): string {
  return `la-nc:${slug}`;
}

/** Canonical display name ending with `Neighborhood Council`. */
export function laCouncilFullName(name: string): string {
  const base = normalizeLaCouncilName(name);
  if (/neighborhood\s+council$/iu.test(base)) return base;
  return `${base} Neighborhood Council`;
}

/** Converts a Los Angeles Neighborhood Council into a validated `data/added-units.yaml` entry. */
export function laNcNonCensusUnitEntry(
  council: {
    readonly name: string;
    readonly slug?: string;
    readonly sourceUrl?: string;
    readonly affirmed?: boolean;
  },
  opts: { readonly verifiedOn?: string; readonly parent?: string } = {},
): NonCensusUnitEntry {
  const slug = council.slug ?? laCouncilSlug(council.name);
  const fullName = laCouncilFullName(council.name);
  return NonCensusUnitEntrySchema.parse({
    key: laNcUnitKey(slug),
    name: fullName,
    kind: 'special_district',
    state: 'CA',
    parent: opts.parent ?? 'state:CA',
    source_url: council.sourceUrl ?? LA_NC_RESULTS_URL,
    class: 'neighborhood-council-advisory',
    ...(opts.verifiedOn !== undefined ? { verified_on: opts.verifiedOn } : {}),
    notes:
      council.affirmed === true
        ? 'Advisory neighborhood council in the City of Los Angeles (2025 board affirmation without a vote).'
        : 'Advisory neighborhood council in the City of Los Angeles.',
  });
}

function titleCaseNameWord(token: string, index: number): string {
  const trailingComma = token.endsWith(',') ? ',' : '';
  const core = trailingComma !== '' ? token.slice(0, -1) : token;
  if (core === '') return token;

  const upper = core.toUpperCase();
  if (ROMAN_SUFFIXES.has(upper)) return `${upper}${trailingComma}`;
  if (upper === 'JR.' || upper === 'JR') return `Jr.${trailingComma}`;
  if (upper === 'SR.' || upper === 'SR') return `Sr.${trailingComma}`;
  if (/^[A-Z]\.$/u.test(upper)) return `${upper}${trailingComma}`;
  if (/^[A-Z]$/u.test(upper) && index > 0) return `${upper}.${trailingComma}`;

  const lower = core.toLowerCase();
  if (index > 0 && LOWER_PARTICLES.has(lower)) {
    return `${lower}${trailingComma}`;
  }

  // Handle hyphenated and apostrophe names (O'Connor, Smith-Jones, D'Angelo).
  const formatted = lower
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub === '' ? '' : sub.charAt(0).toUpperCase() + sub.slice(1)))
        .join("'"),
    )
    .join('-');

  return `${formatted}${trailingComma}`;
}

/** Converts ALL-CAPS ballot names from LA City Clerk PDFs into standard title case. */
export function normalizeBallotPersonName(raw: string): string {
  const cleaned = words(raw)
    .replace(/^\*+\s*/u, '')
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .trim();
  if (cleaned === '') return '';
  // Preserve already mixed-case names; only re-case ALL-CAPS strings.
  const letters = cleaned.replace(/[^A-Za-z]/gu, '');
  if (letters !== '' && letters !== letters.toUpperCase()) {
    return cleaned;
  }
  return cleaned
    .split(' ')
    .map((tok, i) => {
      const quoted = /^"([^"]+)"$/u.exec(tok);
      if (quoted?.[1] !== undefined) {
        return `"${titleCaseNameWord(quoted[1], 0)}"`;
      }
      return titleCaseNameWord(tok, i);
    })
    .join(' ');
}

function parseLongDate(line: string): string | null {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/iu.exec(
      line,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTH_INDEX[m[1].toLowerCase()];
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month === undefined || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseShortCreatedDate(line: string): string | null {
  const m = /\bCreated\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/iu.exec(line);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const rawYear = Number(m[3]);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeClerkHref(raw: string): string | null {
  const trimmed = words(raw);
  if (trimmed === '') return null;
  const withScheme = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return officialUrl(withScheme);
}

/**
 * Parses the LA City Clerk Neighborhood Council Election Results HTML page into voted canvass
 * links (66 councils) and Board Affirmation councils without a vote (21 councils).
 */
export function parseLaNcResultsIndex(html: string): LaNcResultsIndex {
  const $ = load(html);
  const voted: LaNcVotedLink[] = [];
  const affirmed: LaNcAffirmedEntry[] = [];
  const seenVoted = new Set<string>();
  const seenAffirmed = new Set<string>();

  const parseBlock = (region: string | null, blockHtml: string) => {
    const fragments = blockHtml.split(/<br\s*\/?>/iu);
    for (const frag of fragments) {
      const $frag = load(`<div>${frag}</div>`);
      const text = words($frag.text());
      if (text === '') continue;

      const anchor = $frag('a[href]').first();
      const href = anchor.attr('href');
      if (href !== undefined && /Official_Results_.*\.pdf$/iu.test(href)) {
        const pdfUrl = normalizeClerkHref(href);
        const councilName = normalizeLaCouncilName(anchor.text());
        const slug = laCouncilSlug(councilName);
        if (pdfUrl !== null && slug !== '' && !seenVoted.has(slug)) {
          seenVoted.add(slug);
          voted.push({ councilName, slug, region, pdfUrl });
        }
        continue;
      }

      if (/board\s+affirmation/iu.test(text)) {
        const councilName = normalizeLaCouncilName(text);
        const slug = laCouncilSlug(councilName);
        if (slug !== '' && !seenAffirmed.has(slug) && !seenVoted.has(slug)) {
          seenAffirmed.add(slug);
          affirmed.push({ councilName, slug, region });
        }
      }
    }
  };

  const regionCards = $('.paragraph--type--graphic-menu-item').toArray();
  if (regionCards.length > 0) {
    for (const card of regionCards) {
      const regionTitle = words($(card).find('.menu-item-title').first().text());
      const region = /^Region\s+\d+$/iu.test(regionTitle) ? regionTitle : null;
      $(card)
        .find('.field--name-field-description p')
        .each((_, p) => {
          parseBlock(region, $(p).html() ?? '');
        });
    }
  } else {
    $('.field--name-field-description p').each((_, p) => {
      parseBlock(null, $(p).html() ?? '');
    });
  }

  return {
    voted,
    affirmed,
    totalCouncils: voted.length + affirmed.length,
  };
}

/**
 * Parses the LA City Clerk Certified Candidate Lists HTML page into a map keyed by council slug.
 * Callers must only consume entries for councils marked as Board Affirmation on the results page.
 */
export function parseLaNcCertifiedIndex(html: string): ReadonlyMap<string, LaNcCertifiedLink> {
  const $ = load(html);
  const out = new Map<string, LaNcCertifiedLink>();

  $('.card-description p, main p').each((_, p) => {
    const pHtml = $(p).html() ?? '';
    const fragments = pHtml.split(/<br\s*\/?>/iu);
    for (const frag of fragments) {
      const $frag = load(`<div>${frag}</div>`);
      const anchor = $frag('a[href]').first();
      const href = anchor.attr('href');
      if (href === undefined || !/Certified_\d{4}_NC_List\.pdf$/iu.test(href)) continue;
      const pdfUrl = normalizeClerkHref(href);
      const councilName = normalizeLaCouncilName(anchor.text());
      const slug = laCouncilSlug(councilName);
      if (pdfUrl === null || slug === '' || out.has(slug)) continue;
      const hasAffirmationNote = /board\s+affirmation/iu.test($frag.text());
      out.set(slug, { councilName, slug, pdfUrl, hasAffirmationNote });
    }
  });

  return out;
}

const CANVASS_SKIP_LINE =
  /^(?:\d{2}\/\d{2}\/\d{4},|SUMMARY OF OFFICIAL RESULTS|20\d{2}\s+NEIGHBORHOOD COUNCIL ELECTION|CANVASS OF VOTES|CANDIDATE\s*\(\*\s*Elected\)|.*Page\s+\d+\s+of\s+\d+)$/iu;

/**
 * Parses text extracted from an LA City Clerk Official Results Canvass PDF (`extractPdfLines`).
 * Keeps only candidates starred with `*` as elected winners (`selection: 'elected'`).
 */
export function parseLaNcCanvassPdf(
  text: string,
  meta: { readonly councilName: string; readonly sourceUrl: string; readonly readOn: string },
): LaNcPdfParseResult {
  const lines = text
    .split(/\f|\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');

  let councilTitle: string | null = null;
  let electionDate: string | null = null;
  let electionYear: number | null = null;

  for (const line of lines.slice(0, 12)) {
    const yearMatch = /\b(20\d{2})\s+NEIGHBORHOOD COUNCIL ELECTION\b/iu.exec(line);
    if (yearMatch?.[1] !== undefined) {
      electionYear = Number(yearMatch[1]);
    }
    if (councilTitle === null && /NEIGHBORHOOD COUNCIL\s*\([A-Z0-9-]+\)$/iu.test(line)) {
      councilTitle = line;
    }
    if (electionDate === null) {
      const d = parseLongDate(line);
      if (d !== null) {
        electionDate = d;
        electionYear ??= Number(d.slice(0, 4));
      }
    }
  }

  const fullName = laCouncilFullName(meta.councilName);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let contests = 0;
  let seatsTotal = 0;
  let currentSeat: string | null = null;
  let currentVoteFor = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (CANVASS_SKIP_LINE.test(line)) continue;

    const voteForMatch = /^\(Vote For (\d+)\)$/iu.exec(line);
    if (voteForMatch?.[1] !== undefined) {
      const prev = lines[i - 1] ?? '';
      currentSeat = words(prev);
      currentVoteFor = Number(voteForMatch[1]);
      contests += 1;
      seatsTotal += currentVoteFor;
      continue;
    }

    if (currentSeat === null) continue;

    // Candidate line: `* RAYMOND DURAN\t31` or non-winner `JORDAN HALEM\t5`
    const candMatch = /^(\*\s*)?(.+?)\t([\d,]+)$/u.exec(line);
    if (candMatch === null) continue;

    const elected = candMatch[1] !== undefined;
    if (!elected) continue;

    const rawCandidate = words(candMatch[2] ?? '');
    const votes = candMatch[3] ?? '';
    const formattedName = normalizeBallotPersonName(rawCandidate);
    const holder = holderName(formattedName);
    if (holder === null) {
      unread.push(`${fullName} | ${currentSeat} | ${rawCandidate}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: LA_NEIGHBORHOOD_COUNCILS.key,
        unit: {
          state: 'CA',
          name: fullName,
          kind: 'special_district',
          county: null,
          key: laNcUnitKey(laCouncilSlug(meta.councilName)),
        },
        officeTitle: 'Neighborhood Council Board Member (Advisory)',
        bodyName: `${fullName} (Advisory)`,
        seat: currentSeat,
        holder,
        selection: 'elected',
        electionMethod: 'Vote',
        electionYears: electionYear !== null ? [electionYear] : [],
        sourceUrl: meta.sourceUrl,
        quote: words(
          `${fullName} | ${currentSeat} (Vote For ${String(currentVoteFor)}) | * ${rawCandidate} (${votes} votes)`,
        ),
        readOn: meta.readOn,
        asOf: electionDate,
      }),
    );
  }

  const cleaned = cleanRows(rows);
  return {
    councilTitle,
    electionDate,
    electionYear,
    rows: cleaned.rows,
    contests,
    seatsTotal,
    countMismatches: [],
    unread,
  };
}

const AFFIRMED_SKIP_LINE =
  /^(?:BOARD AFFIRMATION\*?|Ballot Name\tCertified Date|\* In accordance with|and canceled\.|Page\s+\d+\s+of\s+\d+)$/iu;

/**
 * Parses text extracted from an LA City Clerk Board Affirmation Certified Candidate List PDF.
 * Refuses files lacking the `BOARD AFFIRMATION` banner, verifies parsed candidate counts against
 * each seat's `N Certified Candidate(s)` header, and marks every member as affirmed/unopposed
 * (`selection: null`, `role: 'Affirmed'`, `electionMethod: 'Board Affirmation (Unopposed)'`).
 */
export function parseLaNcAffirmedPdf(
  text: string,
  meta: { readonly councilName: string; readonly sourceUrl: string; readonly readOn: string },
): LaNcPdfParseResult | null {
  if (!/BOARD AFFIRMATION/iu.test(text)) {
    return null;
  }

  const lines = text
    .split(/\f|\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');

  let councilTitle: string | null = null;
  let createdDate: string | null = null;
  let electionYear: number | null = null;

  for (const line of lines.slice(0, 8)) {
    if (councilTitle === null && /NEIGHBORHOOD COUNCIL/iu.test(line)) {
      councilTitle = words(line.split('\t')[0] ?? line);
    }
    if (createdDate === null) {
      const d = parseShortCreatedDate(line);
      if (d !== null) {
        createdDate = d;
        electionYear = Number(d.slice(0, 4));
      }
    }
  }

  const fullName = laCouncilFullName(meta.councilName);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const countMismatches: string[] = [];
  let contests = 0;
  let seatsTotal = 0;

  let currentSeat: string | null = null;
  let expectedCount = 0;
  let actualCount = 0;

  const finalizeSeat = () => {
    if (currentSeat !== null && actualCount !== expectedCount) {
      countMismatches.push(
        `${fullName} | ${currentSeat}: expected ${String(expectedCount)}, found ${String(actualCount)}`,
      );
    }
  };

  for (const line of lines) {
    if (AFFIRMED_SKIP_LINE.test(line)) continue;
    if (/^.+NEIGHBORHOOD COUNCIL.*\tCreated\s+/iu.test(line)) continue;

    const seatMatch = /^(.+?)\t(\d+)\s+Certified Candidate\(s\)$/iu.exec(line);
    if (seatMatch?.[1] !== undefined && seatMatch[2] !== undefined) {
      finalizeSeat();
      currentSeat = words(seatMatch[1]);
      expectedCount = Number(seatMatch[2]);
      actualCount = 0;
      contests += 1;
      seatsTotal += expectedCount;
      continue;
    }

    if (currentSeat === null) continue;

    // Candidate line: `ROSALINDA TINAJERO\t1/21/2025`
    const candMatch = /^(.+?)\t(\d{1,2}\/\d{1,2}\/\d{4})$/u.exec(line);
    if (candMatch === null) continue;

    const rawCandidate = words(candMatch[1] ?? '');
    const certDate = candMatch[2] ?? '';
    actualCount += 1;

    if (electionYear === null) {
      const y = Number(certDate.split('/')[2]);
      if (Number.isInteger(y) && y >= 2020) electionYear = y;
    }

    const formattedName = normalizeBallotPersonName(rawCandidate);
    const holder = holderName(formattedName);
    if (holder === null) {
      unread.push(`${fullName} | ${currentSeat} | ${rawCandidate}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: LA_NEIGHBORHOOD_COUNCILS.key,
        unit: {
          state: 'CA',
          name: fullName,
          kind: 'special_district',
          county: null,
          key: laNcUnitKey(laCouncilSlug(meta.councilName)),
        },
        officeTitle: 'Neighborhood Council Board Member (Advisory)',
        bodyName: `${fullName} (Advisory)`,
        seat: currentSeat,
        holder,
        role: 'Affirmed',
        selection: null,
        electionMethod: 'Board Affirmation (Unopposed)',
        electionYears: electionYear !== null ? [electionYear] : [],
        sourceUrl: meta.sourceUrl,
        quote: words(
          `${fullName} | Board Affirmation | ${currentSeat} | ${rawCandidate} (Certified ${certDate})`,
        ),
        readOn: meta.readOn,
        asOf: createdDate,
      }),
    );
  }
  finalizeSeat();

  const cleaned = cleanRows(rows);
  return {
    councilTitle,
    electionDate: createdDate,
    electionYear,
    rows: cleaned.rows,
    contests,
    seatsTotal,
    countMismatches,
    unread,
  };
}

export type LaNcPdfLineReader = (bytes: Uint8Array) => Promise<string>;
const defaultPdfLines: LaNcPdfLineReader = async (bytes) => (await extractPdfLines(bytes)).text;

function preserveOrFail(
  fallback: DirectoryRead,
  lastGood: readonly DirectoryRow[] | null | undefined,
): DirectoryRead {
  if (lastGood !== null && lastGood !== undefined && lastGood.length > 0) {
    return {
      kind: 'ok',
      directory: LA_NEIGHBORHOOD_COUNCILS.key,
      rows: lastGood,
      counts: countsOf(lastGood, 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  return fallback;
}

/**
 * Fetches the LA City Clerk Neighborhood Council results index and certified candidate lists,
 * reads all voted canvass PDFs and affirmed board PDFs, and preserves `deps.lastGood` on read
 * failure or unexpected council-count drops below `LA_NC_MIN_EXPECTED_COUNCILS`.
 */
async function streamLaTransientBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly contentType: string | null }
  | FetchFailure
> {
  const chunks: Uint8Array[] = [];
  let contentType: string | null = null;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      maxBytes,
      state: 'CA',
      transientStream: true,
    },
    async (body, meta) => {
      contentType = meta.contentType;
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return failureOf(url, result);
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  return {
    kind: 'ok',
    bytes: Buffer.concat(chunks),
    contentType,
  };
}

export async function readLaNeighborhoodCouncils(
  ctx: RunContext,
  deps: {
    readonly pdfLines?: LaNcPdfLineReader;
    readonly lastGood?: readonly DirectoryRow[] | null;
    readonly minCouncils?: number;
  } = {},
): Promise<DirectoryRead> {
  const directory = LA_NEIGHBORHOOD_COUNCILS.key;
  const readLines = deps.pdfLines ?? defaultPdfLines;
  const minCouncils = deps.minCouncils ?? LA_NC_MIN_EXPECTED_COUNCILS;

  const resPage = await streamLaTransientBytes(ctx, LA_NC_RESULTS_URL, HTML_MAX_BYTES);
  if (resPage.kind !== 'ok') {
    return preserveOrFail(readFailure(directory, resPage), deps.lastGood);
  }

  const index = parseLaNcResultsIndex(decodeHtml(resPage.bytes, resPage.contentType));
  if (index.totalCouncils < minCouncils) {
    return preserveOrFail({ kind: 'format', directory, url: LA_NC_RESULTS_URL }, deps.lastGood);
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unread: string[] = [];
  let documents = 1;
  let droppedContact = 0;

  // 1. Read voted canvass PDFs (starred winners).
  for (const council of index.voted) {
    const file = await streamLaTransientBytes(ctx, council.pdfUrl, PDF_MAX_BYTES);
    if (file.kind === 'deferred')
      return preserveOrFail(readFailure(directory, file), deps.lastGood);
    if (file.kind === 'refused') {
      refused.push(council.pdfUrl);
      continue;
    }
    if (file.kind === 'fetch_error') {
      failed.push(council.pdfUrl);
      continue;
    }
    documents += 1;
    let text: string;
    try {
      text = await readLines(file.bytes);
    } catch {
      failed.push(council.pdfUrl);
      continue;
    }
    const parsed = parseLaNcCanvassPdf(text, {
      councilName: council.councilName,
      sourceUrl: council.pdfUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  // 2. Read certified candidate PDFs strictly for councils marked Board Affirmation on results page.
  if (index.affirmed.length > 0) {
    const certPage = await streamLaTransientBytes(ctx, LA_NC_CERTIFIED_URL, HTML_MAX_BYTES);
    if (certPage.kind === 'ok') {
      documents += 1;
      const certMap = parseLaNcCertifiedIndex(decodeHtml(certPage.bytes, certPage.contentType));
      for (const council of index.affirmed) {
        const cert = certMap.get(council.slug);
        if (cert === undefined) {
          failed.push(`${LA_NC_CERTIFIED_URL}#${council.slug}`);
          continue;
        }
        const file = await streamLaTransientBytes(ctx, cert.pdfUrl, PDF_MAX_BYTES);
        if (file.kind === 'deferred') {
          return preserveOrFail(readFailure(directory, file), deps.lastGood);
        }
        if (file.kind === 'refused') {
          refused.push(cert.pdfUrl);
          continue;
        }
        if (file.kind === 'fetch_error') {
          failed.push(cert.pdfUrl);
          continue;
        }
        documents += 1;
        let text: string;
        try {
          text = await readLines(file.bytes);
        } catch {
          failed.push(cert.pdfUrl);
          continue;
        }
        const parsed = parseLaNcAffirmedPdf(text, {
          councilName: council.councilName,
          sourceUrl: cert.pdfUrl,
          readOn: ctx.today,
        });
        if (parsed === null) {
          failed.push(cert.pdfUrl);
          continue;
        }
        allRows.push(...parsed.rows);
        unread.push(...parsed.unread, ...parsed.countMismatches);
      }
    } else if (certPage.kind === 'refused') {
      refused.push(LA_NC_CERTIFIED_URL);
    } else if (certPage.kind === 'fetch_error') {
      failed.push(LA_NC_CERTIFIED_URL);
    }
  }

  const cleaned = cleanRows(allRows);
  droppedContact += cleaned.droppedContact;

  if (cleaned.rows.length === 0) {
    return preserveOrFail({ kind: 'format', directory, url: LA_NC_RESULTS_URL }, deps.lastGood);
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
