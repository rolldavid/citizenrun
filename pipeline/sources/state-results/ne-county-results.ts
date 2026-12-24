// Nebraska 87-county election results reader (`countyelectionresults.nebraska.gov` and county
// HTML/PDF summary exports for 2022-2026): discovers official county result links from the state
// county-results index, parses county HTML summary tables directly, and delegates PDF statements
// to the universal county canvass PDF parser while preserving REP/DEM party marks and skipping
// unofficial or blank files.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import {
  evaluateCanvassCertification,
  extractContestFlags,
  normalizePartyCode,
  parseCountyCanvassPdf,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

export const SOURCE_IDS = ['ne-county-results'] as const;

export const NE_COUNTY_SOURCE_ID = 'ne-county-results' as const;
export const NE_COUNTY_INDEX_URL = 'https://countyelectionresults.nebraska.gov/';
export const NE_COUNTY_INDEX_HOST = 'countyelectionresults.nebraska.gov';
export const NE_MIN_YEAR = 2022;
export const NE_MAX_YEAR = 2026;
export const NE_GENERAL_YEARS = [2022, 2024, 2026] as const;

export type NeElectionKind = 'general' | 'primary' | 'special';
export type NeLinkFormat = 'pdf' | 'html';
export type NeOfficialStatus = 'official' | 'unofficial' | 'unknown';

export type NeCountyResultLink = {
  readonly county: string;
  readonly countySlug: string;
  readonly year: number;
  readonly electionKind: NeElectionKind;
  readonly electionDate: string | null;
  readonly format: NeLinkFormat;
  readonly url: string;
  readonly status: NeOfficialStatus;
  readonly updatedAt: string | null;
};

export type NeCountyIndexOptions = {
  readonly minYear?: number | undefined;
  readonly maxYear?: number | undefined;
  readonly defaultYear?: number | undefined;
  readonly includeUnofficial?: boolean | undefined;
  readonly allowedHosts?: readonly string[] | undefined;
};

export type NeCountyParseOptions = {
  readonly county: string;
  readonly electionLabel?: string | null | undefined;
  readonly requireExplicitCertification?: boolean | undefined;
  readonly requirePrintedTotal?: boolean | undefined;
  readonly skipBallotQuestions?: boolean | undefined;
};

export type NeCountyParseStatus =
  'ok' | 'skipped_blank_file' | 'skipped_unofficial' | 'skipped_scan_no_text';

export type NeCountyParseResult = {
  readonly county: string;
  readonly format: NeLinkFormat;
  readonly status: NeCountyParseStatus;
  readonly certification: CanvassCertificationCheck | null;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly skippedBallotQuestions: number;
};

/** Nebraska statewide primary day: first Tuesday after the second Monday in May. */
export function nePrimaryDay(year: number): string {
  const may1 = new Date(Date.UTC(year, 4, 1));
  const firstMondayOffset = (1 - may1.getUTCDay() + 7) % 7;
  const secondMonday = 1 + firstMondayOffset + 7;
  return `${String(year)}-05-${String(secondMonday + 1).padStart(2, '0')}`;
}

/** Statutory ISO date for a Nebraska even-year general or primary election. */
export function neElectionDate(year: number, kind: NeElectionKind): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (kind === 'general') return novemberElectionDay(year);
  if (kind === 'primary') return nePrimaryDay(year);
  return null;
}

/** Normalizes a Nebraska county display name (`"Adams"` -> `"Adams County"`). */
export function normalizeNeCountyName(raw: string): string {
  const cleaned = cleanCell(raw)
    .replace(/\s+/gu, ' ')
    .replace(/\s*[-–—:|].*$/u, '')
    .trim();
  if (cleaned === '') return '';
  const base = cleaned.replace(/\s+County$/iu, '').trim();
  return base === '' ? '' : `${base} County`;
}

/** Canonical slug for `/election_files/<CountySlug>/...` paths (`"Scotts Bluff County"` -> `"ScottsBluff"`). */
export function neCountySlug(county: string): string {
  const base = normalizeNeCountyName(county).replace(/\s+County$/iu, '');
  return base.replace(/[^A-Za-z0-9]/gu, '');
}

const YEAR_TOKEN_RE = /\b(202[0-9])\b/u;
const PATH_COUNTY_RE = /\/election_files\/([^/]+)\//iu;
const UPDATED_AT_RE =
  /\b(\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?Z?)?)\b/iu;

function detectLinkFormat(pathname: string, linkText: string): NeLinkFormat | null {
  const lowerPath = pathname.toLowerCase();
  if (lowerPath.endsWith('.pdf')) return 'pdf';
  if (
    lowerPath.endsWith('.html') ||
    lowerPath.endsWith('.htm') ||
    lowerPath.endsWith('.php') ||
    lowerPath.endsWith('.aspx')
  ) {
    return 'html';
  }
  if (/\bpdf\b/iu.test(linkText)) return 'pdf';
  if (/\bhtml\b/iu.test(linkText)) return 'html';
  return null;
}

function detectElectionKind(text: string): NeElectionKind {
  if (/\bprimary\b|\bpri(?:2[2-6])\b/iu.test(text)) return 'primary';
  if (/\bspecial\b|\brecall\b/iu.test(text)) return 'special';
  return 'general';
}

function detectOfficialStatus(text: string): NeOfficialStatus {
  if (/\b(?:unofficial|preliminary|incomplete|draft)\b/iu.test(text)) return 'unofficial';
  if (/\b(?:official|certified|final)\b/iu.test(text)) return 'official';
  return 'unknown';
}

function extractYear(text: string, fallbackYear: number | null): number | null {
  const explicit = YEAR_TOKEN_RE.exec(text);
  if (explicit?.[1] !== undefined) return Number(explicit[1]);
  const shortCode = /\b(?:GN|GEN|PR|PRI)(2[2-6])\b/iu.exec(text);
  if (shortCode?.[1] !== undefined) return 2000 + Number(shortCode[1]);
  return fallbackYear;
}

function splitCamelCounty(slug: string): string {
  return slug
    .replace(/([a-z])([A-Z])/gu, '$1 $2')
    .replace(/[_-]+/gu, ' ')
    .trim();
}

function isAllowedHost(
  hostname: string,
  pageHost: string,
  allowedHosts?: readonly string[],
): boolean {
  const lower = hostname.toLowerCase();
  if (lower === pageHost.toLowerCase() || lower === NE_COUNTY_INDEX_HOST) return true;
  if (allowedHosts !== undefined) {
    return allowedHosts.some((host) => host.toLowerCase() === lower);
  }
  // Allow official Nebraska county domains (`*countyne.gov`, `*.ne.gov`).
  return /(?:countyne\.gov|\.ne\.gov)$/iu.test(lower);
}

/**
 * Parses a Nebraska county results index page (`countyelectionresults.nebraska.gov` or a county
 * past-results page) and returns all matching 2022-2026 HTML and PDF result links.
 * Skips unofficial, preliminary, blank, and untrusted links by default.
 */
export function parseNeCountyIndexHtml(
  html: string,
  pageUrl: string = NE_COUNTY_INDEX_URL,
  options?: NeCountyIndexOptions,
): readonly NeCountyResultLink[] {
  const minYear = options?.minYear ?? NE_MIN_YEAR;
  const maxYear = options?.maxYear ?? NE_MAX_YEAR;
  const includeUnofficial = options?.includeUnofficial === true;
  const $ = load(html);

  const pageHeadingText = cleanCell($('h1, h2, title').text());
  const pageDefaultYear = options?.defaultYear ?? extractYear(pageHeadingText, null);
  const pageHost = new URL(pageUrl).hostname;

  const seen = new Set<string>();
  const links: NeCountyResultLink[] = [];

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (
      rawHref === '' ||
      rawHref.startsWith('#') ||
      /^javascript:/iu.test(rawHref) ||
      /^mailto:/iu.test(rawHref)
    ) {
      return;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:') return;
    if (!isAllowedHost(resolved.hostname, pageHost, options?.allowedHosts)) return;

    const anchorText = cleanCell($(anchor).text()).replace(/\s+/gu, ' ');
    const format = detectLinkFormat(resolved.pathname, anchorText);
    if (format === null) return;

    const row = $(anchor).closest('tr');
    const rowText =
      row.length > 0
        ? cleanCell(row.text()).replace(/\s+/gu, ' ')
        : cleanCell($(anchor).closest('li, p, div').text()).replace(/\s+/gu, ' ');

    const decodedPath = decodeURIComponent(resolved.pathname);
    const combinedContext = `${rowText} ${anchorText} ${decodedPath}`;
    const status = detectOfficialStatus(combinedContext);
    if (!includeUnofficial && status === 'unofficial') return;

    const year = extractYear(`${anchorText} ${decodedPath}`, extractYear(rowText, pageDefaultYear));
    if (year === null || year < minYear || year > maxYear) return;

    let rawCounty = '';
    if (row.length > 0) {
      const firstCell = cleanCell(row.children('td, th').first().text()).replace(/\s+/gu, ' ');
      if (
        firstCell !== '' &&
        !/^(?:county|official|unofficial|general|primary|202\d)/iu.test(firstCell)
      ) {
        rawCounty = firstCell;
      }
    }
    if (rawCounty === '') {
      const pathMatch = PATH_COUNTY_RE.exec(decodedPath);
      if (pathMatch?.[1] !== undefined) {
        rawCounty = splitCamelCounty(pathMatch[1]);
      }
    }
    if (rawCounty === '') {
      const hostCounty = /^([a-z]+)countyne\.gov$/iu.exec(
        resolved.hostname.replace(/^elections\./iu, ''),
      );
      if (hostCounty?.[1] !== undefined) {
        rawCounty = hostCounty[1].charAt(0).toUpperCase() + hostCounty[1].slice(1);
      }
    }
    if (rawCounty === '') {
      const textCounty = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+County\b/u.exec(combinedContext);
      if (textCounty?.[1] !== undefined) {
        rawCounty = textCounty[1];
      }
    }

    const county = normalizeNeCountyName(rawCounty);
    if (county === '') return;

    const pathSlugMatch = PATH_COUNTY_RE.exec(decodedPath);
    const countySlug = pathSlugMatch?.[1] ?? neCountySlug(county);
    const electionKind = detectElectionKind(`${anchorText} ${decodedPath} ${rowText}`);
    const electionDate = neElectionDate(year, electionKind);
    const updatedMatch = UPDATED_AT_RE.exec(rowText);
    const updatedAt = updatedMatch?.[1] ?? null;

    const urlStr = resolved.toString();
    const dedupeKey = `${countySlug.toLowerCase()}|${String(year)}|${electionKind}|${urlStr}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    links.push({
      county,
      countySlug,
      year,
      electionKind,
      electionDate,
      format,
      url: urlStr,
      status,
      updatedAt,
    });
  });

  return links.sort(
    (a, b) =>
      b.year - a.year ||
      a.county.localeCompare(b.county) ||
      a.electionKind.localeCompare(b.electionKind) ||
      a.url.localeCompare(b.url),
  );
}

/**
 * Generates canonical historical General (and optional Primary) PDF URLs on
 * `countyelectionresults.nebraska.gov` for a Nebraska county across 2022-2026.
 */
export function buildNeHistoricalPdfLinks(
  county: string,
  options?: {
    readonly countySlug?: string | undefined;
    readonly years?: readonly number[] | undefined;
    readonly includePrimary?: boolean | undefined;
  },
): readonly NeCountyResultLink[] {
  const normalizedCounty = normalizeNeCountyName(county);
  if (normalizedCounty === '') return [];
  const slug = options?.countySlug ?? neCountySlug(normalizedCounty);
  const years = options?.years ?? NE_GENERAL_YEARS;
  const out: NeCountyResultLink[] = [];
  for (const year of years) {
    if (year < NE_MIN_YEAR || year > NE_MAX_YEAR) continue;
    out.push({
      county: normalizedCounty,
      countySlug: slug,
      year,
      electionKind: 'general',
      electionDate: neElectionDate(year, 'general'),
      format: 'pdf',
      url: `${NE_COUNTY_INDEX_URL}election_files/${encodeURIComponent(slug)}/${String(year)}_General_official_results.pdf`,
      status: 'official',
      updatedAt: null,
    });
    if (options?.includePrimary === true) {
      out.push({
        county: normalizedCounty,
        countySlug: slug,
        year,
        electionKind: 'primary',
        electionDate: neElectionDate(year, 'primary'),
        format: 'pdf',
        url: `${NE_COUNTY_INDEX_URL}election_files/${encodeURIComponent(slug)}/${String(year)}_Primary_official_results.pdf`,
        status: 'official',
        updatedAt: null,
      });
    }
  }
  return out;
}

// --- Nebraska County HTML Summary Table Parser ---------------------------------------------------

const VOTE_INT_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PCT_RE = /^\d{1,3}(?:\.\d+)?%$/u;
const HTML_TOTAL_VOTES_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|Total)$/iu;
const HTML_CONTEST_TOTALS_RE = /^Contest\s+Totals?$/iu;
const HTML_OVER_UNDER_RE =
  /^(?:Over\s*votes?|Under\s*votes?|Blanks?|Blank\s+Ballots|Times\s+Cast|Registered\s+Voters|Ballots\s+Cast)$/iu;
const HTML_WRITEIN_AGG_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Scattered|Scattering)$/iu;
const HTML_NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\(Write-?In\))$/iu;
const HTML_QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'APPROVE',
  'REJECT',
]);
const HTML_MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|proposition|referendum|bond\s+issue|levy|dissolve|retain)\b/iu;

function parseHtmlInt(raw: string): number | null {
  const cleaned = cleanCell(raw);
  if (!VOTE_INT_RE.test(cleaned)) return null;
  return Number(cleaned.replaceAll(',', ''));
}

function splitCandidatePartyText(
  rawName: string,
  explicitPartyCell: string | null,
): { readonly name: string; readonly partyText: string | null } {
  const cleaned = cleanCell(rawName).replace(/\s+/gu, ' ');
  const explicitParty = normalizePartyCode(explicitPartyCell);
  if (explicitParty !== null) {
    const stripped = cleaned
      .replace(/^(?:REP|DEM|LIB|IND|NP|NON)\s+/u, '')
      .replace(
        /\s*\((?:REP|DEM|LIB|IND|NP|NON|Republican|Democratic|Libertarian|Independent|Non-?Partisan)\)$/iu,
        '',
      )
      .trim();
    return { name: stripped, partyText: explicitParty };
  }
  const prefix = /^(?<party>REP|DEM|LIB|IND|NP|NON)\s+(?<rest>.+)$/u.exec(cleaned);
  if (prefix?.groups?.['party'] !== undefined && prefix.groups['rest'] !== undefined) {
    return {
      name: prefix.groups['rest'].trim(),
      partyText: normalizePartyCode(prefix.groups['party']),
    };
  }
  const paren =
    /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|IND|NP|NON|Republican|Democratic|Libertarian|Independent|Non-?Partisan)\)$/iu.exec(
      cleaned,
    );
  if (paren?.groups?.['party'] !== undefined && paren.groups['rest'] !== undefined) {
    return {
      name: paren.groups['rest'].trim(),
      partyText: normalizePartyCode(paren.groups['party']),
    };
  }
  return { name: cleaned, partyText: null };
}

function findVotesColumnIndex(headerCells: readonly string[]): number {
  const idx = headerCells.findIndex((c) =>
    /^(?:total(?:\s+votes)?|votes?|total\s+ballots)$/iu.test(c),
  );
  return idx;
}

function findPartyColumnIndex(headerCells: readonly string[]): number {
  return headerCells.findIndex((c) => /^party$/iu.test(c));
}

function findCandidateColumnIndex(headerCells: readonly string[]): number {
  const idx = headerCells.findIndex((c) => /^(?:candidate|choice|name)$/iu.test(c));
  return idx === -1 ? 0 : idx;
}

/**
 * Parses a Nebraska county HTML summary results page (e.g. Electionware HTML export or Hall County
 * plain HTML results table) into verified `ContestTally` records.
 * Enforces the election-night guard, preserves `REP`/`DEM` party marks, skips ballot questions and
 * blank files, and withholds any contest failing arithmetic self-verification.
 */
export function parseNeCountyHtmlSummary(
  html: string,
  options: NeCountyParseOptions,
): NeCountyParseResult {
  const county = normalizeNeCountyName(options.county);
  const trimmedHtml = html.trim();
  if (trimmedHtml === '') {
    return {
      county,
      format: 'html',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const $ = load(trimmedHtml);
  const fullText = cleanCell($('body').text() || $.root().text()).replace(/\s+/gu, ' ');
  if (fullText === '') {
    return {
      county,
      format: 'html',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const certification = evaluateCanvassCertification(fullText, {
    requireExplicitCertification: options.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return {
      county,
      format: 'html',
      status: 'skipped_unofficial',
      certification,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const detectedLabelMatch =
    /\b((?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election(?:\s+20\d{2})?)\b/iu.exec(fullText);
  const electionLabel = options.electionLabel ?? detectedLabelMatch?.[1]?.trim() ?? null;
  const skipQuestions = options.skipBallotQuestions !== false;

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;

  $('table').each((_, tableEl) => {
    const table = $(tableEl);
    // Determine contest title from caption, preceding heading, or top spanning header row.
    let rawHeading = cleanCell(table.children('caption').first().text()).replace(/\s+/gu, ' ');
    let magnitude: number | null = parseVoteFor(rawHeading);

    if (rawHeading === '') {
      let prev = table.prev();
      for (let hops = 0; hops < 3 && prev.length > 0; hops += 1) {
        const tag = prev.prop('tagName')?.toLowerCase() ?? '';
        const text = cleanCell(prev.text()).replace(/\s+/gu, ' ');
        if (text !== '') {
          const vf = parseVoteFor(text);
          if (vf !== null && stripVoteForClause(text) === '') {
            if (magnitude === null) magnitude = vf;
          } else if (
            tag === 'h1' ||
            tag === 'h2' ||
            tag === 'h3' ||
            tag === 'h4' ||
            tag === 'h5' ||
            prev.hasClass('contest-title') ||
            prev.hasClass('race-title')
          ) {
            rawHeading = text;
            if (magnitude === null) magnitude = parseVoteFor(text);
            break;
          }
        }
        prev = prev.prev();
      }
    }

    const rows = table.find('tr').toArray();
    if (rows.length === 0) return;

    let candCol = 0;
    let partyCol = -1;
    let votesCol = -1;
    let printedTotalVotes: number | null = null;
    let contestTotals: number | null = null;
    let overUnderSum = 0;
    let sawOverUnder = false;
    let writeInTotal = 0;
    const candidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
    }[] = [];

    for (const tr of rows) {
      const cellEls = $(tr).children('th, td').toArray();
      const cells = cellEls.map((c) => cleanCell($(c).text()).replace(/\s+/gu, ' '));
      if (cells.length === 0 || cells.every((c) => c === '')) continue;

      // Single-cell header/subheading row inside the table (contest title or Vote For N).
      if (cells.length === 1) {
        const solo = cells[0] ?? '';
        const soloVf = parseVoteFor(solo);
        if (soloVf !== null && stripVoteForClause(solo) === '') {
          magnitude = soloVf;
        } else if (rawHeading === '' && !HTML_TOTAL_VOTES_RE.test(solo)) {
          rawHeading = solo;
          if (magnitude === null) magnitude = parseVoteFor(solo);
        }
        continue;
      }

      // Column header row (`Candidate | Party | Total Votes | %`).
      const isHeaderRow =
        cellEls.every((c) => c.tagName.toLowerCase() === 'th') ||
        cells.some((c) => /^(?:candidate|choice)$/iu.test(c));
      if (isHeaderRow && cells.every((c) => parseHtmlInt(c) === null)) {
        candCol = findCandidateColumnIndex(cells);
        partyCol = findPartyColumnIndex(cells);
        votesCol = findVotesColumnIndex(cells);
        continue;
      }

      const label = cells[candCol] ?? cells[0] ?? '';
      if (label === '') continue;

      // Locate the vote integer cell (using header votesCol, else first non-percent integer cell).
      let votes: number | null = null;
      if (votesCol !== -1 && votesCol < cells.length) {
        votes = parseHtmlInt(cells[votesCol] ?? '');
      }
      if (votes === null) {
        for (let i = 0; i < cells.length; i += 1) {
          if (i === candCol || i === partyCol) continue;
          const cellText = cells[i] ?? '';
          if (PCT_RE.test(cellText)) continue;
          const parsed = parseHtmlInt(cellText);
          if (parsed !== null) {
            votes = parsed;
            break;
          }
        }
      }
      if (votes === null) continue;

      if (HTML_TOTAL_VOTES_RE.test(label)) {
        printedTotalVotes = votes;
        continue;
      }
      if (HTML_CONTEST_TOTALS_RE.test(label)) {
        contestTotals = votes;
        continue;
      }
      if (HTML_OVER_UNDER_RE.test(label)) {
        if (/^(?:Over|Under)/iu.test(label)) {
          overUnderSum += votes;
          sawOverUnder = true;
        }
        continue;
      }
      if (HTML_WRITEIN_AGG_RE.test(label)) {
        writeInTotal += votes;
        continue;
      }

      const namedWi = HTML_NAMED_WRITEIN_RE.exec(label);
      const namedWiRaw = namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'];
      const explicitParty = partyCol !== -1 ? (cells[partyCol] ?? null) : null;

      if (namedWiRaw !== undefined) {
        const { name, partyText } = splitCandidatePartyText(namedWiRaw, explicitParty);
        if (name !== '') {
          candidates.push({ name, partyText, votes, writeIn: true });
        }
        continue;
      }

      const { name, partyText } = splitCandidatePartyText(label, explicitParty);
      if (name !== '') {
        candidates.push({ name, partyText, votes, writeIn: false });
      }
    }

    if (rawHeading === '' || (candidates.length === 0 && writeInTotal === 0)) return;

    const contestName = stripVoteForClause(rawHeading);
    const flags = extractContestFlags(rawHeading);
    if (skipQuestions) {
      const ballotNames = candidates.filter((c) => !c.writeIn).map((c) => c.name.toUpperCase());
      if (
        HTML_MEASURE_TITLE_RE.test(contestName) ||
        (ballotNames.length > 0 && ballotNames.every((n) => HTML_QUESTION_CHOICES.has(n)))
      ) {
        skippedBallotQuestions += 1;
        return;
      }
    }

    if (printedTotalVotes === null && contestTotals !== null) {
      printedTotalVotes = sawOverUnder ? contestTotals - overUnderSum : contestTotals;
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const candidate of candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: county || null,
        magnitude,
      });
    }
    acc.writeInTotal += writeInTotal;

    const tally = acc.tally(NE_COUNTY_SOURCE_ID, county || null);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (printedTotalVotes !== null) {
      if (computedTotalVotes === printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          delta: computedTotalVotes - printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
    } else if (options.requirePrintedTotal === true) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
    } else {
      contests.push({
        tally,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        verification: 'unverified_no_total',
      });
    }
  });

  return {
    county,
    format: 'html',
    status: 'ok',
    certification,
    electionLabel,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheld,
    skippedBallotQuestions,
  };
}

/**
 * Parses a Nebraska county canvass PDF by delegating to `parseCountyCanvassPdf`.
 * Gracefully skips blank files, image-only scans with no text layer, and unofficial reports so
 * batch runs across Nebraska's 87 counties never crash on a single incomplete county file.
 */
export async function parseNeCountyPdfSummary(
  raw: Uint8Array,
  options: NeCountyParseOptions,
): Promise<NeCountyParseResult> {
  const county = normalizeNeCountyName(options.county);
  if (raw.byteLength === 0) {
    return {
      county,
      format: 'pdf',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  try {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: NE_COUNTY_SOURCE_ID,
      jurisdictionText: county || null,
      electionLabel: options.electionLabel,
      requireExplicitCertification: options.requireExplicitCertification,
      requirePrintedTotal: options.requirePrintedTotal,
      skipBallotQuestions: options.skipBallotQuestions,
    });
    return {
      county,
      format: 'pdf',
      status: 'ok',
      certification: parsed.certification,
      electionLabel: parsed.electionLabel,
      tallies: parsed.tallies,
      contests: parsed.contests,
      withheld: parsed.withheld,
      skippedBallotQuestions: parsed.skippedBallotQuestions,
    };
  } catch (error) {
    if (error instanceof ResultsFormatError) {
      if (error.message.includes('election-night guard')) {
        return {
          county,
          format: 'pdf',
          status: 'skipped_unofficial',
          certification: {
            accepted: false,
            certified: false,
            reason: 'rejected_unofficial',
          },
          electionLabel: options.electionLabel ?? null,
          tallies: [],
          contests: [],
          withheld: [],
          skippedBallotQuestions: 0,
        };
      }
      if (error.message.includes('no extractable text')) {
        return {
          county,
          format: 'pdf',
          status: 'skipped_scan_no_text',
          certification: null,
          electionLabel: options.electionLabel ?? null,
          tallies: [],
          contests: [],
          withheld: [],
          skippedBallotQuestions: 0,
        };
      }
    }
    throw error;
  }
}

/** Unified dispatcher for Nebraska county HTML and PDF election result files. */
export async function parseNeCountyResultFile(
  raw: Uint8Array,
  format: NeLinkFormat,
  options: NeCountyParseOptions,
): Promise<NeCountyParseResult> {
  if (format === 'pdf') {
    return parseNeCountyPdfSummary(raw, options);
  }
  return parseNeCountyHtmlSummary(decodeText(raw), options);
}
