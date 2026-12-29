// Maryland State Board of Elections municipal election results reader (`md-municipal-results`).
//
// Reads the state's municipal election index pages and archive:
// - 2026 index: https://elections.maryland.gov/elections/municipal/2026/index.html
// - 2027 index: https://elections.maryland.gov/elections/municipal/2027/index.html
// - 2020–2025 archive: https://elections.maryland.gov/elections/archive/municipal_results_archive.html
//
// Enforces five key guards:
// 1. Archive files MUST resolve strictly under `/elections/archive/municipal_results/` (other
//    paths on elections.maryland.gov answer HTTP 200 with an HTML placeholder page instead of a file).
// 2. Structured state `Municipal Election Results` forms are parsed by deterministic rules ONLY
//    from the results table (NEVER from letterhead, which often prints the outgoing council).
// 3. `Canceled` / unopposed-cancellation notices seat named unopposed candidates without a vote
//    (`unopposedNoVotes: true`).
// 4. Tied contests (for example an 8-to-8 tie at the seat cutoff) are held open (`holdWinner: true`).
// 5. Archive results from 2020–2023 are checked against municipal term length so expired winners
//    never seat, while primary (Frederick), runoff/second-vote (Boonsboro), and special (Ocean
//    City) papers remain distinct via `electionLabel` and election kind.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  sortTallies,
  withZip,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const MD_MUNICIPAL_SOURCE_ID = 'md-municipal-results' as const;
export const SOURCE_IDS = [MD_MUNICIPAL_SOURCE_ID] as const;

export const MD_MUNICIPAL_2026_INDEX_URL =
  'https://elections.maryland.gov/elections/municipal/2026/index.html';
export const MD_MUNICIPAL_2027_INDEX_URL =
  'https://elections.maryland.gov/elections/municipal/2027/index.html';
export const MD_MUNICIPAL_ARCHIVE_INDEX_URL =
  'https://elections.maryland.gov/elections/archive/municipal_results_archive.html';

export const MD_MUNICIPAL_INDEX_URLS: readonly string[] = Object.freeze([
  MD_MUNICIPAL_2026_INDEX_URL,
  MD_MUNICIPAL_2027_INDEX_URL,
  MD_MUNICIPAL_ARCHIVE_INDEX_URL,
]);

export type MdMunicipalPaperKind = 'general' | 'primary' | 'runoff' | 'special' | 'canceled';

export type MdMunicipalDocumentFormat = 'pdf' | 'docx' | 'doc';

export type MdMunicipalIndexLink = {
  readonly municipality: string;
  readonly year: number;
  readonly electionDate: string | null;
  readonly kind: MdMunicipalPaperKind;
  readonly format: MdMunicipalDocumentFormat;
  readonly url: string;
  readonly linkText: string;
  readonly isArchive: boolean;
};

const ALLOWED_ARCHIVE_PATH_PREFIX = '/elections/archive/municipal_results/';
const ALLOWED_CURRENT_PATH_RE = /^\/elections\/municipal\/20\d{2}\//iu;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

/**
 * Validates that a municipal results file URL on `elections.maryland.gov` sits in an allowed
 * folder: archive files MUST sit strictly under `/elections/archive/municipal_results/`.
 */
export function isAllowedMdMunicipalFileUrl(rawUrl: string, isArchive: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'elections.maryland.gov') {
    return false;
  }
  if (isArchive) {
    return parsed.pathname.toLowerCase().startsWith(ALLOWED_ARCHIVE_PATH_PREFIX);
  }
  return (
    ALLOWED_CURRENT_PATH_RE.test(parsed.pathname) ||
    parsed.pathname.toLowerCase().startsWith(ALLOWED_ARCHIVE_PATH_PREFIX)
  );
}

/** Classifies a Maryland municipal results link or title as general, primary, runoff, special, or canceled. */
export function classifyMdMunicipalPaperKind(text: string): MdMunicipalPaperKind {
  const normalized = text.replace(/[_-]+/gu, ' ');
  if (/\bcancell?ed\b|\bunopposed\b|\bno\s+election\b/iu.test(normalized)) return 'canceled';
  if (/\brun\s*off\b|\bsecond\s+vote\b|\btie\s*breaker\b/iu.test(normalized)) return 'runoff';
  if (/\bprimary\b/iu.test(normalized)) return 'primary';
  if (/\bspecial\b/iu.test(normalized)) return 'special';
  return 'general';
}

function electionLabelForKind(kind: MdMunicipalPaperKind): string {
  switch (kind) {
    case 'primary':
      return 'Municipal Primary Election';
    case 'runoff':
      return 'Municipal Runoff Election';
    case 'special':
      return 'Municipal Special Election';
    case 'canceled':
      return 'Municipal Election (Canceled - Unopposed)';
    case 'general':
      return 'Municipal General Election';
  }
}

function formatFromPath(pathname: string): MdMunicipalDocumentFormat | null {
  const lower = pathname.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.doc')) return 'doc';
  return null;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Extracts an ISO election date from link text, surrounding row text, or a filename. */
export function parseMdMunicipalDate(text: string, fallbackYear?: number): string | null {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[1] && iso[2] && iso[3]) {
    return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const named =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sep|Sept|October|Oct|November|Nov|December|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/iu.exec(
      text,
    );
  if (named?.[1] && named[2]) {
    const month = MONTHS[named[1].toLowerCase()];
    const year = named[3] ? Number(named[3]) : fallbackYear;
    if (month !== undefined && year !== undefined) {
      return toIsoDate(year, month, Number(named[2]));
    }
  }
  const slash = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3]) {
    const year = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
    return toIsoDate(year, Number(slash[1]), Number(slash[2]));
  }
  return null;
}

function cleanMunicipalityName(raw: string): string {
  return raw
    .replace(/\.(?:pdf|docx?|html?)$/iu, '')
    .replace(/[_]+/gu, ' ')
    .replace(
      /\b(?:January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sep|Sept|October|Oct|November|Nov|December|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?\b/giu,
      ' ',
    )
    .replace(
      /\b(?:municipal|election|results?|official|certified|cancell?ed|primary|general|run-?off|special|notice|summary|final|20\d{2})\b/giu,
      ' ',
    )
    .replace(/^(?:town|city|village)\s+of\s+/iu, '')
    .replace(/\s*[-–—(),/]+\s*$/gu, '')
    .replace(/^\s*[-–—(),/]+\s*/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Extracts validated municipal result links from a Maryland 2026/2027 index page or the
 * 2020–2025 municipal archive index page. Strictly rejects archive links outside
 * `/elections/archive/municipal_results/`.
 */
export function parseMdMunicipalIndexHtml(
  html: string,
  pageUrl: string,
): readonly MdMunicipalIndexLink[] {
  const $ = load(html);
  const isArchive = /\/archive\/municipal_results_archive\.html/iu.test(pageUrl);
  const pageYearMatch = /\/municipal\/(20\d{2})\//iu.exec(pageUrl);
  const pageYear = pageYearMatch?.[1] ? Number(pageYearMatch[1]) : null;

  const seen = new Set<string>();
  const out: MdMunicipalIndexLink[] = [];

  $('a[href]').each((_, anchor) => {
    const href = ($(anchor).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    const format = formatFromPath(resolved.pathname);
    if (format === null) return;
    if (!isAllowedMdMunicipalFileUrl(resolved.href, isArchive)) return;
    if (seen.has(resolved.href)) return;
    seen.add(resolved.href);

    const linkText = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const tr = $(anchor).closest('tr');
    const rowText =
      tr.length > 0
        ? tr
            .find('td, th')
            .map((_, el) => $(el).text().replace(/\s+/gu, ' ').trim())
            .get()
            .join(' ')
        : $(anchor).closest('li, p').text().replace(/\s+/gu, ' ').trim();
    const pathYearMatch = /\/(20\d{2})\//u.exec(resolved.pathname);
    const filename = decodeURIComponent(resolved.pathname.split('/').at(-1) ?? '');
    const fileYearMatch = /\b(20\d{2})\b/u.exec(`${filename} ${rowText}`);
    const year =
      (pathYearMatch?.[1] ? Number(pathYearMatch[1]) : null) ??
      pageYear ??
      (fileYearMatch?.[1] ? Number(fileYearMatch[1]) : null);
    if (year === null || year < 2020) return;

    const combined = `${filename} ${linkText} ${rowText}`;
    const kind = classifyMdMunicipalPaperKind(combined);
    const electionDate =
      parseMdMunicipalDate(rowText, year) ?? parseMdMunicipalDate(filename, year);

    const firstCell = $(anchor)
      .closest('tr')
      .find('td, th')
      .first()
      .text()
      .replace(/\s+/gu, ' ')
      .trim();
    const municipality =
      cleanMunicipalityName(firstCell !== '' && firstCell !== linkText ? firstCell : linkText) ||
      cleanMunicipalityName(filename);
    if (municipality === '') return;

    out.push({
      municipality,
      year,
      electionDate,
      kind,
      format,
      url: resolved.href,
      linkText: linkText || filename,
      isArchive,
    });
  });

  return out;
}

/**
 * Checks whether a historical municipal election result (especially 2020–2023 archive results) is
 * still within its term length on `asOfDate`. Refuses expired winners so old archive results never
 * overwrite or seat current offices.
 */
export function isMdMunicipalResultCurrent(input: {
  readonly electionDate: string;
  readonly termYears: number | null;
  readonly asOfDate: string;
}): boolean {
  const electionYear = Number(input.electionDate.slice(0, 4));
  const asOfYear = Number(input.asOfDate.slice(0, 4));
  if (!Number.isInteger(electionYear) || !Number.isInteger(asOfYear)) return false;
  // Without a verified term length, archive results from 2020–2023 cannot safely be assumed active
  // in late 2026 or later (most Maryland town terms are 2 or 4 years).
  if (input.termYears === null) {
    return electionYear >= asOfYear - 1;
  }
  const expiresIso = `${String(electionYear + input.termYears)}${input.electionDate.slice(4)}`;
  return expiresIso > input.asOfDate;
}

/** True when a contest has an unresolved tie at the winning seat cutoff (e.g., 8 to 8 for 1 seat). */
export function hasMdCutoffTie(
  candidates: readonly { readonly votes: number }[],
  magnitude: number | null,
): boolean {
  const seats = magnitude !== null && magnitude >= 1 ? magnitude : 1;
  if (candidates.length <= seats) return false;
  const sorted = [...candidates].map((c) => c.votes).sort((a, b) => b - a);
  const cutoffVotes = sorted[seats - 1];
  const runnerUpVotes = sorted[seats];
  if (cutoffVotes === undefined || runnerUpVotes === undefined) return false;
  return cutoffVotes > 0 && cutoffVotes === runnerUpVotes;
}

const RESULTS_TABLE_ANCHOR_RE =
  /\b(?:municipal\s+election\s+results|official\s+(?:election\s+)?results|certified\s+(?:election\s+)?results|election\s+results\s+summary|summary\s+of\s+votes|office\s+candidate\s+votes|contest\s+candidates?\s+(?:votes|total)|results\s+of\s+(?:the\s+)?(?:municipal\s+)?election)\b/iu;

const CONTEST_HEADING_RE =
  /^(?:(?:Office|Contest|Position)\s*[:–—-]\s*)?(?<title>(?:For\s+)?(?:Mayor|President\s+of\s+(?:the\s+)?Council|Council\s*(?:Member|Person|man|woman|or)s?|Town\s+Council(?:member)?s?|City\s+Council(?:member)?s?|Board\s+of\s+(?:Aldermen|Commissioners)|Alderm(?:an|en)|Commissioner(?:s)?|Burgess|Treasurer|Clerk(?:-Treasurer)?)(?:\s*[-–—,]\s*.*|\s+(?:Ward|District|At[- ]Large)\b.*|\s*\([^)]*\))?)$/iu;

const VOTE_FOR_RE =
  /\b(?:vote\s+for(?:\s+up\s+to)?|elect|choose)\s+(?<n>\d{1,2}|one|two|three|four|five|six|seven|eight)\b/iu;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};

function parseVoteForCount(line: string): number | null {
  const m = VOTE_FOR_RE.exec(line);
  const raw = m?.groups?.['n']?.toLowerCase();
  if (!raw) return null;
  if (/^\d+$/u.test(raw)) {
    const n = Number(raw);
    return n > 0 ? n : null;
  }
  return NUMBER_WORDS[raw] ?? null;
}

const CANDIDATE_VOTES_LINE_RE =
  /^(?<name>[A-Za-z][A-Za-z .,'"-]+?)(?:\s*\((?<party>Dem|Rep|Democratic|Republican|Non-?Partisan|NP|Ind|Independent|Write-?In)\))?\s*[:–—\t ]+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s*(?:votes?|\d{1,3}(?:\.\d+)?%))?$/iu;

const WRITEIN_LINE_RE =
  /^(?:Write-?Ins?(?:\s+Total)?|Other\s+Write-?Ins?|Scattered)\s*[:–—\t ]+(?<votes>\d{1,3}(?:,\d{3})*|\d+)/iu;

const TOTAL_LINE_RE =
  /^(?:Total(?:\s+Votes(?:\s+Cast)?)?|Contest\s+Total)\s*[:–—\t ]+(?<votes>\d{1,3}(?:,\d{3})*|\d+)/iu;

const SKIP_TABLE_HEADER_RE =
  /^(?:Candidate(?:\s+Name)?|Office|Contest)\s+(?:Votes|Total|Party|Percent)/iu;

const CANCELED_UNOPPOSED_PATTERNS: readonly RegExp[] = [
  /(?:declared\s+elected\s+without\s+(?:a\s+)?vote|elected\s+without\s+(?:a\s+)?vote|seated\s+without\s+(?:a\s+)?vote|declared\s+elected\s+by\s+acclamation|elected\s+by\s+acclamation|certified\s+as\s+elected|declared\s+elected)\s*[:–—-]?\s*(?<rest>.+)$/iu,
  /unopposed\s+candidate(?:s)?\s*[:–—-]\s*(?<rest>.+)$/iu,
];

export type ParseMdMunicipalOptions = {
  readonly municipality: string;
  readonly electionDate: string;
  readonly kind: MdMunicipalPaperKind;
  readonly termYears?: number | null;
  readonly asOfDate?: string;
};

export type MdMunicipalParseResult = {
  readonly tallies: readonly ContestTally[];
  readonly skippedExpired: boolean;
  readonly heldTieCount: number;
  readonly kind: MdMunicipalPaperKind;
};

/**
 * Parses lines from a Maryland state `Municipal Election Results` form or `Canceled` unopposed
 * notice into `ContestTally` records.
 *
 * Strictly ignores letterhead lines prior to the results table anchor so outgoing officials listed
 * on town stationery are never seated. Holds tied contests open (`holdWinner: true`).
 */
export function parseMdMunicipalFormLines(
  rawLines: readonly string[],
  opts: ParseMdMunicipalOptions,
): MdMunicipalParseResult {
  if (
    opts.asOfDate !== undefined &&
    !isMdMunicipalResultCurrent({
      electionDate: opts.electionDate,
      termYears: opts.termYears ?? null,
      asOfDate: opts.asOfDate,
    })
  ) {
    return { tallies: [], skippedExpired: true, heldTieCount: 0, kind: opts.kind };
  }

  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  const electionLabel = electionLabelForKind(opts.kind);

  // Canceled / unopposed notice path (e.g. Denton seating unopposed candidates without a vote).
  if (opts.kind === 'canceled') {
    const tallies: ContestTally[] = [];
    let currentOffice = 'Town Council';
    for (const line of lines) {
      const heading = CONTEST_HEADING_RE.exec(line);
      if (heading?.groups?.['title']) {
        currentOffice = heading.groups['title'].replace(/^For\s+/iu, '').trim();
        continue;
      }
      let unopposedRest: string | null = null;
      for (const pat of CANCELED_UNOPPOSED_PATTERNS) {
        const m = pat.exec(line);
        if (m?.groups?.['rest']) {
          unopposedRest = m.groups['rest'];
          break;
        }
      }
      if (unopposedRest !== null) {
        const names = unopposedRest
          .split(/;|,|\band\b/iu)
          .map((s) =>
            s
              .replace(/\([^)]*\)/gu, '')
              .replace(/[.]+$/u, '')
              .trim(),
          )
          .filter((s) =>
            /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z'-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?$/u.test(
              s,
            ),
          );
        if (names.length > 0) {
          tallies.push({
            contestName: `${opts.municipality} ${currentOffice}`,
            jurisdictionText: opts.municipality,
            districtText: null,
            partyText: null,
            electionLabel,
            magnitude: names.length,
            candidates: names.map((name) => ({
              name,
              partyText: null,
              votes: 0,
              writeIn: false,
              isWinner: true,
            })),
            writeInTotal: 0,
            unopposedNoVotes: true,
          });
        }
      }
    }
    return {
      tallies: sortTallies(tallies),
      skippedExpired: false,
      heldTieCount: 0,
      kind: opts.kind,
    };
  }

  // Locate the results-table anchor: NEVER read names from letterhead above it!
  const anchorIdx = lines.findIndex((line) => RESULTS_TABLE_ANCHOR_RE.test(line));
  if (anchorIdx === -1) {
    return { tallies: [], skippedExpired: false, heldTieCount: 0, kind: opts.kind };
  }

  const bodyLines = lines.slice(anchorIdx + 1);
  const tallies: ContestTally[] = [];
  let heldTieCount = 0;

  let current: {
    contestName: string;
    magnitude: number | null;
    printedTotal: number | null;
    acc: ContestAccumulator;
  } | null = null;

  const flush = (): void => {
    if (current === null) return;
    const rawTally = current.acc.tally(MD_MUNICIPAL_SOURCE_ID, opts.municipality);
    const totalComputed =
      rawTally.candidates.reduce((sum, c) => sum + c.votes, 0) + rawTally.writeInTotal;
    const mismatch = current.printedTotal !== null && totalComputed !== current.printedTotal;
    const tied = hasMdCutoffTie(rawTally.candidates, rawTally.magnitude);
    if (tied) heldTieCount += 1;
    if (rawTally.candidates.length > 0 || rawTally.writeInTotal > 0) {
      tallies.push({
        ...rawTally,
        ...(mismatch ? { totalsDisagree: true, holdWinner: true } : {}),
        ...(tied ? { holdWinner: true } : {}),
      });
    }
    current = null;
  };

  for (const line of bodyLines) {
    if (SKIP_TABLE_HEADER_RE.test(line)) continue;
    if (
      /^(?:Certified\s+by|Board\s+of\s+Supervisors\s+of\s+Elections|Respectfully\s+submitted|Sincerely)/iu.test(
        line,
      )
    ) {
      flush();
      break;
    }

    const totalMatch = TOTAL_LINE_RE.exec(line);
    if (totalMatch?.groups?.['votes'] && current !== null) {
      current.printedTotal = Number(totalMatch.groups['votes'].replaceAll(',', ''));
      flush();
      continue;
    }

    const headingMatch = CONTEST_HEADING_RE.exec(line);
    if (headingMatch?.groups?.['title']) {
      flush();
      const rawTitle = headingMatch.groups['title'].replace(/^For\s+/iu, '').trim();
      const mag = parseVoteForCount(rawTitle);
      const cleanTitle = rawTitle
        .replace(/\s*\(\s*(?:vote\s+for|elect|choose)[^)]*\)/giu, '')
        .replace(/\s*[-–—]\s*(?:vote\s+for|elect|choose).*$/iu, '')
        .trim();
      const partyText =
        opts.kind === 'primary'
          ? /\bRepublican\b/iu.test(cleanTitle)
            ? 'Republican'
            : /\bDemocratic\b/iu.test(cleanTitle)
              ? 'Democratic'
              : null
          : null;
      current = {
        contestName: `${opts.municipality} ${cleanTitle}`,
        magnitude: mag,
        printedTotal: null,
        acc: new ContestAccumulator(`${opts.municipality} ${cleanTitle}`, {
          districtText: null,
          partyText,
          electionLabel,
        }),
      };
      continue;
    }

    // Standalone "Vote for N" line directly under a contest heading.
    const standaloneMag = parseVoteForCount(line);
    if (standaloneMag !== null && current !== null && current.acc.candidates.size === 0) {
      current.magnitude = standaloneMag;
      continue;
    }

    if (current === null) continue;

    const writeInMatch = WRITEIN_LINE_RE.exec(line);
    if (writeInMatch?.groups?.['votes']) {
      current.acc.writeInTotal += Number(writeInMatch.groups['votes'].replaceAll(',', ''));
      continue;
    }

    const candMatch = CANDIDATE_VOTES_LINE_RE.exec(line);
    if (candMatch?.groups?.['name'] && candMatch.groups['votes']) {
      const name = candMatch.groups['name'].trim();
      if (/^(?:over\s*votes?|under\s*votes?|blanks?|ballots?\s+cast|total)$/iu.test(name)) continue;
      const party = candMatch.groups['party']?.trim() ?? null;
      const isWriteIn = party !== null && /^write-?in$/iu.test(party);
      current.acc.add({
        choice: name,
        namedWriteIn: isWriteIn ? name : null,
        partyText: isWriteIn ? null : party,
        votes: Number(candMatch.groups['votes'].replaceAll(',', '')),
        place: opts.municipality,
        magnitude: current.magnitude,
      });
    }
  }

  flush();

  return {
    tallies: sortTallies(tallies),
    skippedExpired: false,
    heldTieCount,
    kind: opts.kind,
  };
}

/** Extracts plain text lines from a PDF byte buffer (returns empty array for image-only scans). */
async function extractPdfLines(raw: Uint8Array): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(MD_MUNICIPAL_SOURCE_ID, 'municipal PDF is not readable');
  }
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; text: string }[]>();
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      const yKey = Math.round(y / 3) * 3;
      const bucket = rows.get(yKey) ?? [];
      bucket.push({ x, text });
      rows.set(yKey, bucket);
    }
    for (const [, bucket] of [...rows.entries()].sort((a, b) => b[0] - a[0])) {
      lines.push(
        bucket
          .sort((a, b) => a.x - b.x)
          .map((g) => g.text)
          .join(' ')
          .replace(/\s+/gu, ' ')
          .trim(),
      );
    }
  }
  return lines;
}

/** Extracts text lines from a `.docx` file's `word/document.xml` (table rows joined with spaces). */
export async function extractDocxLines(raw: Uint8Array): Promise<readonly string[]> {
  return withZip(MD_MUNICIPAL_SOURCE_ID, raw, async (zip) => {
    if (!zip.names.includes('word/document.xml')) {
      throw new ResultsFormatError(MD_MUNICIPAL_SOURCE_ID, 'DOCX missing word/document.xml');
    }
    const xml = decodeText(new Uint8Array(await zip.read('word/document.xml')));
    const lines: string[] = [];
    // Extract table rows first (`<w:tr>`) and paragraphs (`<w:p>`) cleanly.
    const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>|<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu;
    let m: RegExpExecArray | null;
    while ((m = rowRe.exec(xml)) !== null) {
      const chunk = m[1] ?? m[2] ?? '';
      const texts: string[] = [];
      for (const t of chunk.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gu)) {
        if (t[1]) texts.push(t[1]);
      }
      const joined = texts
        .join(' ')
        .replace(/&amp;/gu, '&')
        .replace(/&lt;/gu, '<')
        .replace(/&gt;/gu, '>')
        .replace(/&apos;/gu, "'")
        .replace(/&quot;/gu, '"')
        .replace(/\s+/gu, ' ')
        .trim();
      if (joined !== '') lines.push(joined);
    }
    return lines;
  });
}

function isHtmlPlaceholder(raw: Uint8Array): boolean {
  const head = decodeText(raw.subarray(0, 512)).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

const linksByRun = new WeakMap<RunContext, Promise<readonly MdMunicipalIndexLink[]>>();

function runIndexLinks(ctx: RunContext): Promise<readonly MdMunicipalIndexLink[]> {
  let promise = linksByRun.get(ctx);
  if (promise === undefined) {
    promise = (async () => {
      const all: MdMunicipalIndexLink[] = [];
      for (const url of MD_MUNICIPAL_INDEX_URLS) {
        const page = await fetchPage(ctx, SOURCE, url);
        if (page === null) continue;
        all.push(...parseMdMunicipalIndexHtml(decodeText(page.bytes), page.finalUrl));
      }
      return all;
    })();
    linksByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: MD_MUNICIPAL_SOURCE_ID,
  state: 'MD',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  certifiedLabel: 'Official',
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const links = await runIndexLinks(ctx);
    const dates = new Set<string>();
    for (const link of links) {
      if (link.electionDate !== null) dates.add(link.electionDate);
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const links = (await runIndexLinks(ctx)).filter((l) => l.electionDate === date);
    if (links.length === 0) return null;
    let last: StoredExport | null = null;
    for (const link of links) {
      const slug = link.municipality.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
      const fileName = `${date}-${slug}-${link.kind}.${link.format}`;
      try {
        const stored = await downloadExport(ctx, SOURCE, {
          date,
          url: link.url,
          fileName,
          previous: previous?.url === link.url ? previous : null,
        });
        if (stored !== null) last = stored;
      } catch (err) {
        if (err instanceof ResultsFetchError) continue;
        throw err;
      }
    }
    return last;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    if (isHtmlPlaceholder(raw)) {
      throw new ResultsFormatError(
        MD_MUNICIPAL_SOURCE_ID,
        `expected municipal document but received HTML placeholder for ${stored.url}`,
      );
    }
    const lowerUrl = stored.url.toLowerCase();
    const filename = decodeURIComponent(stored.url.split('/').at(-1) ?? stored.objectKey);
    const kind = classifyMdMunicipalPaperKind(`${filename} ${stored.objectKey}`);
    const municipality = cleanMunicipalityName(filename) || 'Maryland Municipality';

    let lines: readonly string[];
    if (lowerUrl.endsWith('.docx') || stored.objectKey.toLowerCase().endsWith('.docx')) {
      lines = await extractDocxLines(raw);
    } else if (lowerUrl.endsWith('.pdf') || stored.objectKey.toLowerCase().endsWith('.pdf')) {
      lines = await extractPdfLines(raw);
      // Image-only scanned PDF: return empty tallies rather than failing the whole state.
      if (lines.length === 0) return [];
    } else {
      return [];
    }

    const parsed = parseMdMunicipalFormLines(lines, {
      municipality,
      electionDate: stored.date,
      kind,
    });
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    if (isHtmlPlaceholder(raw)) {
      throw new ResultsFormatError(
        MD_MUNICIPAL_SOURCE_ID,
        'received HTML placeholder instead of file',
      );
    }
    const lines = await extractPdfLines(raw);
    if (lines.length === 0) return [];
    return parseMdMunicipalFormLines(lines, {
      municipality: 'Maryland Municipality',
      electionDate: date,
      kind: 'general',
    }).tallies;
  },
};

export const mdMunicipalResults: StateResultsSource = SOURCE;
