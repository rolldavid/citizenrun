// Kentucky State Board of Elections official certified results (`ky-sbe-results`): each year's
// results page on `elect.ky.gov/results/2020-2029/Pages/<year>.aspx` links the Official General
// and Official Primary Certification PDFs. Each PDF groups contests by office cover pages followed
// by county-by-county tables ending in a `Total Votes` row. Candidate names (horizontal or rotated
// vertically on wide ballots) and party labels are aligned to vote columns by x-coordinate center.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ky-sbe-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const KY_RESULTS_BASE = 'https://elect.ky.gov/results/2020-2029/Pages';
const KY_HOST = 'elect.ky.gov';

/** Years published under `elect.ky.gov/results/2020-2029/Pages/<year>.aspx`. */
const KY_YEARS = [2020, 2022, 2023, 2024, 2026] as const;

/** Exact statutory Kentucky primary dates (2020 shifted to June 23 by executive order). */
const KY_PRIMARY_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  2020: '2020-06-23',
});

/** First Tuesday after the third Monday in May, unless overridden. */
export function kyPrimaryDay(year: number): string {
  const override = KY_PRIMARY_OVERRIDES[year];
  if (override !== undefined) return override;
  const may1 = new Date(Date.UTC(year, 4, 1));
  const firstMondayOffset = (1 - may1.getUTCDay() + 7) % 7;
  const thirdMonday = 1 + firstMondayOffset + 14;
  return `${String(year)}-05-${String(thirdMonday + 1).padStart(2, '0')}`;
}

export function kyYearPageUrl(year: number): string {
  return `${KY_RESULTS_BASE}/${String(year)}.aspx`;
}

/**
 * Extracts county recap index page URLs (`...General-Recap-Sheets.aspx`) from an `elect.ky.gov`
 * year page, keyed by ISO election date.
 */
export function parseKyRecapIndexLinks(
  html: string,
  pageUrl: string,
  year: number,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== KY_HOST) return;
    if (!/\.aspx$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const decodedPath = decodeURIComponent(resolved.pathname);
    const pathWithoutDecade = decodedPath.replace(/\b\d{4}-\d{4}\b/gu, ' ');
    const combined = `${text} ${decodedPath}`;
    if (!/\brecap\b/iu.test(combined)) return;
    if (/\b(rla|audit|special|primary)\b/iu.test(combined)) return;
    if (!/(?:^|[^a-z])general(?=$|[^a-z])/iu.test(combined)) return;
    const yearRe = new RegExp(`(?<!\\d)${String(year)}(?!\\d)`, 'u');
    if (!yearRe.test(`${text} ${pathWithoutDecade}`)) return;
    const date = novemberElectionDay(year);
    if (!byDate.has(date)) {
      byDate.set(date, resolved.toString());
    }
  });
  return byDate;
}

export type KyRecapPdfLink = {
  readonly county: string;
  readonly url: string;
};

function countyNameFromRecapLink(text: string, pathname: string): string | null {
  const cleanedText = text
    .replace(/\b(?:county|recap|sheet|sheets|general|election|results|official|\d{4})\b/giu, ' ')
    .replace(/[^A-Za-z.' -]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleanedText !== '') return cleanedText;
  const base = decodeURIComponent(pathname.split('/').at(-1) ?? '')
    .replace(/\.pdf$/iu, '')
    .replace(/[_-]+/gu, ' ')
    .replace(/\b(?:county|recap|sheet|sheets|general|election|results|official|\d{4})\b/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return base === '' ? null : base;
}

/**
 * Extracts all county recap PDF URLs from a Kentucky recap index page
 * (e.g., `2026General-Recap-Sheets.aspx`).
 */
export function parseKyRecapPdfLinks(html: string, pageUrl: string): readonly KyRecapPdfLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: KyRecapPdfLink[] = [];
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== KY_HOST) return;
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const combined = `${text} ${decodeURIComponent(resolved.pathname)}`;
    if (/\b(rla|audit|special)\b/iu.test(combined)) return;
    const url = resolved.toString();
    if (seen.has(url)) return;
    const county = countyNameFromRecapLink(text, resolved.pathname);
    if (county === null) return;
    seen.add(url);
    links.push({ county, url });
  });
  return links;
}

/**
 * Extracts official statewide General and Primary certification PDF URLs from an `elect.ky.gov`
 * year page, keyed by ISO election date. Audit/RLA reports and single-district special PDFs are
 * skipped.
 */
export function parseKyYearPageLinks(
  html: string,
  pageUrl: string,
  year: number,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== KY_HOST) return;
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const combined = `${text} ${decodeURIComponent(resolved.pathname)}`;
    // Exclude audit/RLA reports and single-district special-election documents.
    if (/\b(rla|audit|special|district|distict|recap)\b/iu.test(combined)) return;
    const isGeneral = /\bgeneral\b/iu.test(combined);
    const isPrimary = /\bprimary\b/iu.test(combined);
    if (isGeneral === isPrimary) return;
    const date = isGeneral ? novemberElectionDay(year) : kyPrimaryDay(year);
    if (!byDate.has(date)) {
      byDate.set(date, resolved.toString());
    }
  });
  return byDate;
}

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly centerX: number;
  readonly rotated: boolean;
  readonly text: string;
};

async function extractPageGlyphs(
  doc: Awaited<ReturnType<typeof getDocumentProxy>>,
  pageNum: number,
): Promise<PdfGlyph[]> {
  const page = await doc.getPage(pageNum);
  try {
    const content = await page.getTextContent();
    const glyphs: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const a: unknown = item.transform[0];
      const b: unknown = item.transform[1];
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (
        item.str.trim() === '' ||
        typeof a !== 'number' ||
        typeof b !== 'number' ||
        typeof x !== 'number' ||
        typeof y !== 'number'
      ) {
        continue;
      }
      const rotated = Math.abs(b) > Math.abs(a) * 0.5;
      const width = rotated ? 0 : item.width;
      glyphs.push({
        x,
        y,
        width,
        centerX: x + width / 2,
        rotated,
        text: item.str.replace(/\s+/gu, ' ').trim(),
      });
    }
    return glyphs;
  } finally {
    page.cleanup();
  }
}

async function openKyPdf(raw: Uint8Array): Promise<Awaited<ReturnType<typeof getDocumentProxy>>> {
  try {
    return await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
}

function pageLinesFromGlyphs(glyphs: readonly PdfGlyph[]): string[] {
  return groupHorizontalLines(glyphs).map((l) =>
    l
      .map((g) => g.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim(),
  );
}

const VOTE_NUMBER = /^\d{1,3}(?:,\d{3})*$/u;
const PARTY_LABEL =
  /^(?:Republican Party|Democratic Party|Libertarian Party|Kentucky Party|Independent|Write-In|Non-?Partisan|Green Party|Constitution Party)$/iu;
const DISTRICT_LINE =
  /^(?:\d+(?:st|nd|rd|th)\s+(?:Congressional|Senatorial|Representative|Judicial|Supreme Court|Appellate)\s+District\b|Division\s+\d+|District\s+\d+)/iu;
const BALLOT_MEASURE_OFFICE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|referendum|proposition)\b/iu;
const MAX_CANDIDATE_NAME_CHARS = 240;

function groupHorizontalLines(glyphs: readonly PdfGlyph[]): PdfGlyph[][] {
  const sorted = [...glyphs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfGlyph[][] = [];
  for (const g of sorted) {
    const last = lines.at(-1);
    const top = last?.[0];
    if (last !== undefined && top !== undefined && Math.abs(top.y - g.y) <= 2.5) {
      last.push(g);
    } else {
      lines.push([g]);
    }
  }
  return lines.map((line) => [...line].sort((a, b) => a.x - b.x));
}

function isBannerLine(line: readonly PdfGlyph[]): boolean {
  const joined = line.map((g) => g.text).join(' ');
  return (
    /^Commonwealth of Kentucky\b/iu.test(joined) ||
    /\bSecretary of State\b/iu.test(joined) ||
    /\bElection Results$/iu.test(joined)
  );
}

/** A table row: left county label (or `Total Votes`) followed by 1+ comma-formatted vote counts. */
function parseTableRow(line: readonly PdfGlyph[]): {
  readonly label: string;
  readonly isTotal: boolean;
  readonly values: readonly {
    readonly x: number;
    readonly centerX: number;
    readonly votes: number;
  }[];
} | null {
  if (line.length < 2) return null;
  // Find where numeric vote cells begin (all trailing cells must be vote integers).
  let firstNumIdx = -1;
  for (let i = 1; i < line.length; i += 1) {
    if (VOTE_NUMBER.test(line[i]?.text ?? '')) {
      firstNumIdx = i;
      break;
    }
  }
  if (firstNumIdx === -1) return null;
  const label = line
    .slice(0, firstNumIdx)
    .map((g) => g.text)
    .join(' ')
    .trim();
  if (label === '' || /^\d+$/.test(label)) return null;
  const values: { readonly x: number; readonly centerX: number; readonly votes: number }[] = [];
  for (let i = firstNumIdx; i < line.length; i += 1) {
    const cell = line[i];
    if (cell === undefined || !VOTE_NUMBER.test(cell.text)) return null;
    values.push({
      x: cell.x,
      centerX: cell.centerX,
      votes: Number(cell.text.replaceAll(',', '')),
    });
  }
  return {
    label,
    isTotal: /^Total Votes$/iu.test(label),
    values,
  };
}

function nearestColumn(targetX: number, colXs: readonly number[]): number {
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < colXs.length; i += 1) {
    const dist = Math.abs(targetX - (colXs[i] ?? 0));
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

type ColumnHeader = {
  readonly party: string | null;
  readonly name: string;
  readonly writeIn: boolean;
};

/**
 * Extracts column candidate headers (party + multi-line candidate name) from the glyphs sitting
 * directly above a table's first county/Total row, aligning each glyph to its nearest column
 * center. Works for both horizontal and 90-degree rotated candidate headers.
 */
function buildColumnHeaders(
  headerGlyphs: readonly PdfGlyph[],
  colXs: readonly number[],
  inheritedPrimaryParty: string | null,
): readonly ColumnHeader[] {
  const numCols = colXs.length;
  const parties: (string | null)[] = Array.from({ length: numCols }, () => inheritedPrimaryParty);
  const nameBuckets: PdfGlyph[][] = Array.from({ length: numCols }, () => []);

  for (const g of headerGlyphs) {
    const idx = nearestColumn(g.centerX, colXs);
    if (PARTY_LABEL.test(g.text)) {
      parties[idx] = g.text;
    } else {
      nameBuckets[idx]?.push(g);
    }
  }

  return Array.from({ length: numCols }, (_, i) => {
    const bucket = nameBuckets[i] ?? [];
    // For rotated (vertical) headers, right-to-left x is reading order of wrapped lines, then bottom-to-top y.
    const anyRotated = bucket.some((g) => g.rotated);
    const ordered = [...bucket].sort((a, b) =>
      anyRotated ? b.x - a.x || a.y - b.y : b.y - a.y || a.x - b.x,
    );
    const rawName = ordered
      .map((g) => g.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const party = parties[i] ?? null;
    const isWriteIn = party !== null && /^Write-In$/iu.test(party);
    return {
      party: isWriteIn ? null : party,
      name: rawName,
      writeIn: isWriteIn,
    };
  });
}

export type KyParsedPdf = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
};

const RECAP_GENERAL_MARKER = /\bGENERAL\s+ELECTION\s+HELD\s+ON\b/iu;
const RECAP_PRIMARY_MARKER = /\bPRIMARY\s+ELECTION\s+HELD\s+ON\b/iu;

const KY_RECAP_MONTHS: Readonly<Record<string, number>> = Object.freeze({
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
});

function formatIsoCalendarDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
    ? d.toISOString().slice(0, 10)
    : null;
}

/**
 * Extracts the ISO election date printed after `GENERAL ELECTION HELD ON` in a Kentucky county
 * recap sheet header, or null if no valid date is printed.
 */
export function extractKyRecapDate(sampleText: string): string | null {
  const afterMarker =
    /\bGENERAL\s+ELECTION\s+HELD\s+ON\b[:,\s]*(?:(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)[,\s]+)?([^\n]{4,60})/iu.exec(
      sampleText,
    )?.[1];
  if (afterMarker === undefined) return null;

  const named =
    /\b(january|jan\.?|february|feb\.?|march|mar\.?|april|apr\.?|may|june|jun\.?|july|jul\.?|august|aug\.?|september|sept?\.?|october|oct\.?|november|nov\.?|december|dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,\s*|\s+)(20\d{2})\b/iu.exec(
      afterMarker,
    );
  if (named !== null) {
    const monthKey = (named[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const month = KY_RECAP_MONTHS[monthKey];
    if (month !== undefined) {
      const iso = formatIsoCalendarDate(Number(named[3]), month, Number(named[2]));
      if (iso !== null) return iso;
    }
  }
  const slash = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/u.exec(afterMarker);
  if (slash !== null) {
    const iso = formatIsoCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
    if (iso !== null) return iso;
  }
  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(afterMarker);
  if (isoMatch !== null) {
    return formatIsoCalendarDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }
  return null;
}
const RECAP_VOTE_FOR_LINE = /^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu;
const RECAP_CITY_CONTEST =
  /\b(?:mayor|city\s+council|city\s+commission(?:er)?s?|city\s+alderman|councilmember|commissioner\s+[a-z]|board\s+of\s+commissioners?\s+(?:of\s+)?(?:the\s+)?city|council\s+member\s+(?:of\s+)?(?:the\s+)?city)\b/iu;
const RECAP_SKIP_LINE =
  /^(?:precinct\b|registered\s+voters\b|ballots\s+cast\b|voter\s+turnout\b|page\s+\d+|official\s+(?:results|recap|general)|precinct\s+results\s+report|summary\s+results\s+report|election\s+summary|total\s+votes\s+cast|cast\s+votes|overvotes?|undervotes?|times\s+counted|precincts\s+reporting|statistics|turnout|absentee|election\s+day|early\s+voting|mail-?in|provisional|total\s+ballots|candidate\s+party|choice\s+party|commonwealth\s+of\s+kentucky|county\s+board\s+of\s+elections|general\s+election\s+held\s+on|primary\s+election\s+held\s+on|november\s+\d{1,2},\s+\d{4}|certified\s+by|state\s+board\s+of\s+elections)/iu;
const RECAP_COUNTY_HEADER = /\b([A-Z][A-Za-z.' -]{1,35}?)\s+COUNTY(?:,\s*(?:KENTUCKY|KY))?\b/u;
const RECAP_PARTY_TOKEN =
  /^(REP|DEM|IND|LIB|GRN|CON|NP|NON|R|D|I|L|Republican|Democratic|Independent|Libertarian)$/iu;
const RECAP_LEADING_PARTY =
  /^(?:\(\s*(REP|DEM|IND|LIB|GRN|CON|Republican|Democratic|Independent|Libertarian)\s*\)|(REP|DEM|IND|LIB|GRN|CON))\s+(.+)$/u;
const RECAP_TRAILING_PARTY =
  /^(.+?)\s+(?:\(\s*(REP|DEM|IND|LIB|GRN|CON|Republican|Democratic|Independent|Libertarian)\s*\)|(REP|DEM|IND|LIB|GRN|CON))$/u;
const RECAP_WRITE_IN_PREFIX = /^Write-?In\s*:\s*(.*)$/iu;
const RECAP_WRITE_IN_SUFFIX = /^(.+?)\s*\(\s*(?:W|Write-?In)\s*\)$/iu;
const RECAP_PCT = /^\d{1,3}(?:\.\d+)?%$/u;

function normalizeRecapParty(raw: string | null | undefined): string | null {
  const token = (raw ?? '').trim().toUpperCase();
  if (token === '' || token === 'NP' || token === 'NON') return null;
  if (token === 'R' || token === 'REP' || token === 'REPUBLICAN') return 'REP';
  if (token === 'D' || token === 'DEM' || token === 'DEMOCRATIC') return 'DEM';
  if (token === 'I' || token === 'IND' || token === 'INDEPENDENT') return 'IND';
  if (token === 'L' || token === 'LIB' || token === 'LIBERTARIAN') return 'LIB';
  if (token === 'GRN' || token === 'GREEN') return 'GRN';
  if (token === 'CON' || token === 'CONSTITUTION') return 'CON';
  return null;
}

function isNov2024Date(date: string | null | undefined, fullText: string): boolean {
  if (date === '2024-11-05') return true;
  if (date !== null && date !== undefined) return false;
  return /\bNOVEMBER\s+5,?\s+2024\b/iu.test(fullText);
}

type RecapCandidateRow = {
  readonly name: string;
  readonly party: string | null;
  readonly votes: number;
  readonly writeIn: boolean;
};

/**
 * Parses one candidate vote line from a Kentucky county recap sheet, supporting both:
 * - Precinct Results Report layout: `[Party] Name [Party] <cols...> <total>` (total last)
 * - Electionware layout (e.g. Kenton): `<total> <pct%> Name [Party]` or `Name [Party] <total> <pct%> ...`
 * Keeps party codes printed either before or after the candidate name, and handles `(W)` / `Write-In:`.
 */
function parseRecapCandidateLine(lineText: string): RecapCandidateRow | null {
  const trimmed = lineText.replace(/\s+/gu, ' ').trim();
  if (trimmed === '' || RECAP_SKIP_LINE.test(trimmed)) return null;
  if (/^(?:total|county\s+total|grand\s+total|totals)\b/iu.test(trimmed)) return null;

  const tokens = trimmed.split(' ');
  if (tokens.length < 2) return null;

  let votes: number | null = null;
  let nameTokens: string[] = [];

  // Electionware total-first layout: `<total> [<pct%>] <candidate...>`
  if (VOTE_NUMBER.test(tokens[0] ?? '')) {
    const firstVotes = Number((tokens[0] ?? '').replaceAll(',', ''));
    let restStart = 1;
    if (RECAP_PCT.test(tokens[1] ?? '')) restStart = 2;
    const rest = tokens.slice(restStart);
    if (rest.length > 0 && !rest.every((t) => VOTE_NUMBER.test(t) || RECAP_PCT.test(t))) {
      votes = firstVotes;
      nameTokens = rest;
    }
  }

  // Standard layout: `<candidate...> <numbers/percents...>`
  if (votes === null) {
    let firstStatIdx = tokens.length;
    for (let i = tokens.length - 1; i >= 1; i -= 1) {
      const tok = tokens[i] ?? '';
      if (VOTE_NUMBER.test(tok) || RECAP_PCT.test(tok)) {
        firstStatIdx = i;
      } else {
        break;
      }
    }
    if (firstStatIdx === tokens.length || firstStatIdx === 0) return null;
    const stats = tokens.slice(firstStatIdx);
    const nums = stats.filter((t) => VOTE_NUMBER.test(t)).map((t) => Number(t.replaceAll(',', '')));
    if (nums.length === 0) return null;
    // If percentages appear right after the first number (e.g. `<total> 52.3% <ed> <abs>`),
    // total comes first; otherwise total is the last whole number on the line.
    const totalFirst =
      stats.length >= 2 && VOTE_NUMBER.test(stats[0] ?? '') && RECAP_PCT.test(stats[1] ?? '');
    votes = totalFirst ? (nums[0] ?? null) : (nums.at(-1) ?? null);
    nameTokens = tokens.slice(0, firstStatIdx);
  }

  if (votes === null || nameTokens.length === 0) return null;
  let rawName = nameTokens.join(' ').trim();
  if (rawName === '' || rawName.length > MAX_CANDIDATE_NAME_CHARS) return null;

  // Detect write-in markers before party stripping.
  let writeIn = false;
  const wiPrefix = RECAP_WRITE_IN_PREFIX.exec(rawName);
  if (wiPrefix !== null) {
    writeIn = true;
    rawName = (wiPrefix[1] ?? '').trim();
  } else {
    const wiSuffix = RECAP_WRITE_IN_SUFFIX.exec(rawName);
    if (wiSuffix !== null) {
      writeIn = true;
      rawName = (wiSuffix[1] ?? '').trim();
    }
  }

  // Extract party code printed before or after the candidate name (Powell & Lee print it before).
  let party: string | null = null;
  const lead = RECAP_LEADING_PARTY.exec(rawName);
  if (lead !== null) {
    party = normalizeRecapParty(lead[1] ?? lead[2]);
    rawName = (lead[3] ?? '').trim();
  } else {
    const trail = RECAP_TRAILING_PARTY.exec(rawName);
    if (trail !== null) {
      party = normalizeRecapParty(trail[2] ?? trail[3]);
      rawName = (trail[1] ?? '').trim();
    } else if (nameTokens.length >= 2 && RECAP_PARTY_TOKEN.test(nameTokens[0] ?? '')) {
      party = normalizeRecapParty(nameTokens[0]);
      rawName = nameTokens.slice(1).join(' ').trim();
    }
  }

  rawName = cleanCell(rawName);
  if (rawName === '' && !writeIn) return null;
  return {
    name: rawName === '' ? 'Write-In' : rawName,
    party,
    votes,
    writeIn,
  };
}

function cleanRecapContestTitle(title: string): string {
  return title
    .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
    .replace(/\s*[-–—]\s*(?:vote\s+for|elect)\b.*$/iu, '')
    .replace(/\s*[-–—]+\s*$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export type KyRecapParseOptions = {
  readonly date?: string | null;
  readonly county?: string | null;
};

/**
 * Streams a Kentucky county recap sheet page-by-page (freeing each PDF page immediately via
 * `page.cleanup()` so large multi-thousand-page sheets such as Jefferson County's 4,771-page PDF
 * parse in bounded memory with no page limit).
 */
export function parseKyRecapLines(
  pageLines: readonly (readonly string[])[],
  options: KyRecapParseOptions = {},
): KyParsedPdf {
  const sampleText = pageLines.slice(0, 5).flat().join('\n');
  if (!RECAP_GENERAL_MARKER.test(sampleText) || RECAP_PRIMARY_MARKER.test(sampleText)) {
    return { official: false, tallies: [] };
  }
  const printedDate = extractKyRecapDate(sampleText);
  if (
    options.date !== undefined &&
    options.date !== null &&
    options.date !== '' &&
    (printedDate === null || printedDate !== options.date)
  ) {
    return { official: false, tallies: [] };
  }

  const skipCities = isNov2024Date(options.date, sampleText);
  const yearMatch = /\bGENERAL\s+ELECTION\s+HELD\s+ON\b[^\n]*\b(20\d{2})\b/iu.exec(sampleText);
  const electionYear = printedDate?.slice(0, 4) ?? yearMatch?.[1];
  const electionLabel =
    electionYear !== undefined ? `${electionYear} General Election` : 'General Election';
  const countyFromText = RECAP_COUNTY_HEADER.exec(sampleText)?.[1]?.trim() ?? null;
  const county =
    options.county !== undefined && options.county !== null && options.county.trim() !== ''
      ? options.county.trim()
      : countyFromText !== null
        ? countyFromText.toLowerCase().replace(/\b[a-z]/gu, (c) => c.toUpperCase())
        : null;

  const accumulators = new Map<string, ContestAccumulator>();
  const state: {
    currentContest: string | null;
    currentMagnitude: number | null;
    pendingHeading: string | null;
  } = {
    currentContest: null,
    currentMagnitude: null,
    pendingHeading: null,
  };

  const ensureContest = (rawTitle: string, magnitude: number | null): void => {
    const cleaned = cleanRecapContestTitle(rawTitle);
    if (cleaned === '' || BALLOT_MEASURE_OFFICE.test(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    if (skipCities && RECAP_CITY_CONTEST.test(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    state.currentContest = cleaned;
    state.currentMagnitude = magnitude;
    if (!accumulators.has(cleaned)) {
      accumulators.set(
        cleaned,
        new ContestAccumulator(cleaned, {
          districtText: null,
          partyText: null,
          electionLabel,
        }),
      );
    }
  };

  for (const lines of pageLines) {
    for (const line of lines) {
      if (line === '' || RECAP_SKIP_LINE.test(line)) {
        state.pendingHeading = null;
        continue;
      }

      // Electionware two-line header: previous non-candidate line was title, this line is `Vote For N`.
      if (RECAP_VOTE_FOR_LINE.test(line)) {
        const mag = parseVoteForInstruction(line) ?? parseSeatCountFromTitle(line);
        if (state.pendingHeading !== null) {
          ensureContest(state.pendingHeading, mag);
          state.pendingHeading = null;
        } else if (state.currentContest !== null && mag !== null) {
          state.currentMagnitude = mag;
        }
        continue;
      }

      // Inline `(Vote for N)` / `Vote for Two` contest heading.
      const inlineMag = parseSeatCountFromTitle(line);
      const hasVoteForClause = /\b(?:vote\s+for|elect)\b/iu.test(line);
      if (inlineMag !== null && hasVoteForClause && parseRecapCandidateLine(line) === null) {
        ensureContest(line, inlineMag);
        state.pendingHeading = null;
        continue;
      }

      // Candidate vote row under an active contest.
      if (state.currentContest !== null) {
        const candidate = parseRecapCandidateLine(line);
        if (candidate !== null) {
          const acc = accumulators.get(state.currentContest);
          if (acc !== undefined) {
            const isAggregateWriteIn = candidate.writeIn && /^write-?ins?$/iu.test(candidate.name);
            acc.add({
              choice: isAggregateWriteIn ? 'Write-In' : candidate.name,
              namedWriteIn: candidate.writeIn && !isAggregateWriteIn ? candidate.name : null,
              partyText: candidate.party,
              votes: candidate.votes,
              place: county,
              magnitude: state.currentMagnitude,
            });
          }
          state.pendingHeading = null;
          continue;
        }
      }

      // Potential standalone contest heading (for Electionware two-line layout where `Vote For N` follows).
      if (
        line.length <= 160 &&
        !/^(?:total|county\s+total|grand\s+total|totals)\b/iu.test(line) &&
        !/^\d/.test(line)
      ) {
        state.pendingHeading = line;
      } else {
        state.pendingHeading = null;
      }
    }
  }

  const tallies: ContestTally[] = [];
  for (const acc of accumulators.values()) {
    const built = acc.tally(SOURCE_ID, county);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  return {
    official: true,
    tallies: sortTallies(tallies),
  };
}

/**
 * Parses a Kentucky county recapitulation ("recap sheet") PDF into `ContestTally` rows,
 * streaming pages one at a time and freeing each page immediately to handle multi-thousand-page
 * county sheets (such as Jefferson County) without a page limit.
 */
async function parseKyRecapDoc(
  doc: Awaited<ReturnType<typeof getDocumentProxy>>,
  firstPages: readonly (readonly string[])[],
  options: KyRecapParseOptions = {},
): Promise<KyParsedPdf> {
  if (doc.numPages === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }
  const sampleText = firstPages.flat().join('\n');
  if (!RECAP_GENERAL_MARKER.test(sampleText) || RECAP_PRIMARY_MARKER.test(sampleText)) {
    return { official: false, tallies: [] };
  }
  const printedDate = extractKyRecapDate(sampleText);
  if (
    options.date !== undefined &&
    options.date !== null &&
    options.date !== '' &&
    (printedDate === null || printedDate !== options.date)
  ) {
    return { official: false, tallies: [] };
  }

  const skipCities = isNov2024Date(options.date, sampleText);
  const yearMatch = /\bGENERAL\s+ELECTION\s+HELD\s+ON\b[^\n]*\b(20\d{2})\b/iu.exec(sampleText);
  const electionYear = printedDate?.slice(0, 4) ?? yearMatch?.[1];
  const electionLabel =
    electionYear !== undefined ? `${electionYear} General Election` : 'General Election';
  const countyFromText = RECAP_COUNTY_HEADER.exec(sampleText)?.[1]?.trim() ?? null;
  const county =
    options.county !== undefined && options.county !== null && options.county.trim() !== ''
      ? options.county.trim()
      : countyFromText !== null
        ? countyFromText.toLowerCase().replace(/\b[a-z]/gu, (c) => c.toUpperCase())
        : null;

  const accumulators = new Map<string, ContestAccumulator>();
  const state: {
    currentContest: string | null;
    currentMagnitude: number | null;
    pendingHeading: string | null;
  } = {
    currentContest: null,
    currentMagnitude: null,
    pendingHeading: null,
  };

  const ensureContest = (rawTitle: string, magnitude: number | null): void => {
    const cleaned = cleanRecapContestTitle(rawTitle);
    if (cleaned === '' || BALLOT_MEASURE_OFFICE.test(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    if (skipCities && RECAP_CITY_CONTEST.test(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    state.currentContest = cleaned;
    state.currentMagnitude = magnitude;
    if (!accumulators.has(cleaned)) {
      accumulators.set(
        cleaned,
        new ContestAccumulator(cleaned, {
          districtText: null,
          partyText: null,
          electionLabel,
        }),
      );
    }
  };

  const processPage = (lines: readonly string[]): void => {
    for (const line of lines) {
      if (line === '' || RECAP_SKIP_LINE.test(line)) {
        state.pendingHeading = null;
        continue;
      }
      if (RECAP_VOTE_FOR_LINE.test(line)) {
        const mag = parseVoteForInstruction(line) ?? parseSeatCountFromTitle(line);
        if (state.pendingHeading !== null) {
          ensureContest(state.pendingHeading, mag);
          state.pendingHeading = null;
        } else if (state.currentContest !== null && mag !== null) {
          state.currentMagnitude = mag;
        }
        continue;
      }
      const inlineMag = parseSeatCountFromTitle(line);
      const hasVoteForClause = /\b(?:vote\s+for|elect)\b/iu.test(line);
      if (inlineMag !== null && hasVoteForClause && parseRecapCandidateLine(line) === null) {
        ensureContest(line, inlineMag);
        state.pendingHeading = null;
        continue;
      }
      if (state.currentContest !== null) {
        const candidate = parseRecapCandidateLine(line);
        if (candidate !== null) {
          const acc = accumulators.get(state.currentContest);
          if (acc !== undefined) {
            const isAggregateWriteIn = candidate.writeIn && /^write-?ins?$/iu.test(candidate.name);
            acc.add({
              choice: isAggregateWriteIn ? 'Write-In' : candidate.name,
              namedWriteIn: candidate.writeIn && !isAggregateWriteIn ? candidate.name : null,
              partyText: candidate.party,
              votes: candidate.votes,
              place: county,
              magnitude: state.currentMagnitude,
            });
          }
          state.pendingHeading = null;
          continue;
        }
      }
      if (
        line.length <= 160 &&
        !/^(?:total|county\s+total|grand\s+total|totals)\b/iu.test(line) &&
        !/^\d/.test(line)
      ) {
        state.pendingHeading = line;
      } else {
        state.pendingHeading = null;
      }
    }
  };

  for (const lines of firstPages) {
    processPage(lines);
  }
  for (let n = firstPages.length + 1; n <= doc.numPages; n += 1) {
    const glyphs = await extractPageGlyphs(doc, n);
    processPage(pageLinesFromGlyphs(glyphs));
  }

  const tallies: ContestTally[] = [];
  for (const acc of accumulators.values()) {
    const built = acc.tally(SOURCE_ID, county);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  return {
    official: true,
    tallies: sortTallies(tallies),
  };
}

export async function parseKyRecapPdf(
  raw: Uint8Array,
  options: KyRecapParseOptions = {},
): Promise<KyParsedPdf> {
  const doc = await openKyPdf(raw);
  if (doc.numPages === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }
  const firstPages: string[][] = [];
  const sampleLimit = Math.min(2, doc.numPages);
  for (let n = 1; n <= sampleLimit; n += 1) {
    firstPages.push(pageLinesFromGlyphs(await extractPageGlyphs(doc, n)));
  }
  return parseKyRecapDoc(doc, firstPages, options);
}

/**
 * Known Kentucky municipalities whose boundaries span two or more counties. Used alongside the
 * Census unit inventory so multi-county city contests are summed across all participating county
 * recap sheets before ranking winners, and held whenever any county sheet is missing.
 */
export const KY_MULTI_COUNTY_CITIES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  berea: ['Madison', 'Rockcastle'],
  corbin: ['Knox', 'Whitley'],
  corinth: ['Grant', 'Scott'],
  crittenden: ['Grant', 'Kenton'],
  eubank: ['Lincoln', 'Pulaski'],
  germantown: ['Bracken', 'Mason'],
  'junction city': ['Boyle', 'Lincoln'],
  'lebanon junction': ['Bullitt', 'Hardin'],
  'park city': ['Barren', 'Edmonson'],
  pleasureville: ['Henry', 'Shelby'],
  sadieville: ['Harrison', 'Scott'],
  sardis: ['Mason', 'Robertson'],
  sparta: ['Gallatin', 'Owen'],
  walton: ['Boone', 'Kenton'],
  'west point': ['Hardin', 'Meade'],
  williamstown: ['Grant', 'Pendleton'],
});

function normalizeKyCounty(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeKyCityName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:the\s+)?city\s+of\s+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Extracts the normalized municipality name from a Kentucky city recap contest heading. */
export function extractKyCityName(contestName: string): string | null {
  const cleaned = contestName.replace(/\s+/gu, ' ').trim();
  const cityOf =
    /\b(?:the\s+)?city\s+of\s+([A-Za-z][A-Za-z.' -]{1,50}?)(?:\s+(?:mayor|city\s+council|city\s+commission(?:er)?s?|city\s+alderman|councilmember|council\s+member|board\s+of\s+commissioners?)|\s*[-–—,:]|$)/iu.exec(
      cleaned,
    )?.[1];
  if (cityOf !== undefined) {
    const norm = normalizeKyCityName(cityOf);
    return norm === '' ? null : norm;
  }
  // Jefferson County style: `<CITY> MAYOR <CITY>` or `<CITY> COUNCILMEMBER <CITY>`
  const jefferson =
    /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(?:mayor|councilmember|city\s+council|city\s+commission(?:er)?s?)\s+\1$/iu.exec(
      cleaned,
    )?.[1];
  if (jefferson !== undefined) {
    const norm = normalizeKyCityName(jefferson);
    return norm === '' ? null : norm;
  }
  return null;
}

function kyCityContestKey(tally: ContestTally): string {
  return [
    tally.contestName
      .toLowerCase()
      .replace(/[-–—,:]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim(),
    tally.districtText?.toLowerCase().trim() ?? '',
    tally.partyText ?? '',
  ].join('\u0000');
}

/**
 * Merges multi-county Kentucky city contests (cities that span two county recap sheets) into a
 * single combined `ContestTally` per contest BEFORE ranking winners. Never modifies `magnitude`.
 */
export function mergeMultiCountyKyCityTallies(
  tallies: readonly ContestTally[],
): readonly ContestTally[] {
  const byKey = new Map<string, ContestTally[]>();
  const order: string[] = [];
  for (const tally of tallies) {
    const key = kyCityContestKey(tally);
    let list = byKey.get(key);
    if (list === undefined) {
      list = [];
      byKey.set(key, list);
      order.push(key);
    }
    list.push(tally);
  }

  const merged: ContestTally[] = [];
  for (const key of order) {
    const group = byKey.get(key) ?? [];
    const [first] = group;
    if (first === undefined) continue;
    if (group.length === 1) {
      merged.push(first);
      continue;
    }
    const acc = new ContestAccumulator(first.contestName, {
      districtText: first.districtText,
      partyText: first.partyText,
      electionLabel: first.electionLabel,
    });
    for (const part of group) {
      for (const candidate of part.candidates) {
        acc.add({
          choice: candidate.name,
          namedWriteIn: candidate.writeIn ? candidate.name : null,
          partyText: candidate.partyText,
          votes: candidate.votes,
          place: part.jurisdictionText,
          magnitude: part.magnitude,
        });
      }
      acc.writeInTotal += part.writeInTotal;
    }
    merged.push(acc.tally(SOURCE_ID, first.jurisdictionText));
  }
  return sortTallies(merged);
}

export type KyCityWinnerSelection = {
  readonly contestName: string;
  readonly jurisdictionText: string | null;
  readonly voteFor: number;
  readonly winners: readonly {
    readonly name: string;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  readonly tiedAtCutoff: boolean;
};

/**
 * Ranks winners for Kentucky city contests by taking the top `N` vote-getters per the sheet's
 * printed `Vote For` count (`tally.magnitude`), including named write-ins and excluding unnamed
 * aggregate write-ins. Holds tied cutoff seats rather than guessing, and NEVER alters office seat
 * counts.
 */
export function selectKyCityWinners(
  tallies: readonly ContestTally[],
): readonly KyCityWinnerSelection[] {
  const out: KyCityWinnerSelection[] = [];
  for (const tally of tallies) {
    const voteFor = tally.magnitude;
    if (voteFor === null || voteFor < 1) continue;
    const ranked = [...tally.candidates]
      .filter((c) => c.votes > 0 && !/^write-?ins?$/iu.test(c.name))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    if (ranked.length === 0) continue;

    if (ranked.length > voteFor && ranked[voteFor - 1]?.votes === ranked[voteFor]?.votes) {
      const cutoffVotes = ranked[voteFor - 1]?.votes ?? 0;
      const clearWinners = ranked.filter((c) => c.votes > cutoffVotes);
      out.push({
        contestName: tally.contestName,
        jurisdictionText: tally.jurisdictionText,
        voteFor,
        winners: clearWinners.map((c) => ({
          name: c.name,
          votes: c.votes,
          writeIn: c.writeIn,
        })),
        tiedAtCutoff: true,
      });
      continue;
    }

    out.push({
      contestName: tally.contestName,
      jurisdictionText: tally.jurisdictionText,
      voteFor,
      winners: ranked.slice(0, voteFor).map((c) => ({
        name: c.name,
        votes: c.votes,
        writeIn: c.writeIn,
      })),
      tiedAtCutoff: false,
    });
  }
  return out;
}

type KyDateExport = {
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly certifiedStated: boolean;
};

function isKyRecapExport(stored: StoredExport): boolean {
  return countyFromStoredUrl(stored.url) !== null || /(?:^|\/)recap-/iu.test(stored.objectKey);
}

function applyKyCityWinnerSelection(tallies: readonly ContestTally[]): readonly ContestTally[] {
  const selections = selectKyCityWinners(tallies);
  const byKey = new Map<string, KyCityWinnerSelection>();
  for (const sel of selections) {
    const k = `${sel.contestName.toLowerCase().replace(/\s+/gu, ' ').trim()}\u0000${(sel.jurisdictionText ?? '').toLowerCase()}`;
    byKey.set(k, sel);
  }
  return tallies.map((tally) => {
    const k = `${tally.contestName.toLowerCase().replace(/\s+/gu, ' ').trim()}\u0000${(tally.jurisdictionText ?? '').toLowerCase()}`;
    const sel = byKey.get(k);
    if (sel === undefined || sel.tiedAtCutoff) return tally;
    const winnerNames = new Set(sel.winners.map((w) => w.name));
    return {
      ...tally,
      candidates: tally.candidates.map((c) => ({
        ...c,
        isWinner: winnerNames.has(c.name),
      })),
    };
  });
}

/**
 * Day-level aggregation over all Kentucky exports for one election date:
 * - Passes statewide certification PDFs and non-city county recap contests through unchanged.
 * - For multi-county cities, checks that every expected county recap sheet contributed to the
 *   contest; if any expected county sheet is missing, holds the city contest rather than emitting
 *   a partial-county winner.
 * - Sums complete multi-county city tallies across county sheets via `mergeMultiCountyKyCityTallies`
 *   and ranks city winners via `selectKyCityWinners` without altering seat counts.
 */
export function aggregateKyDateExports(
  exports: readonly KyDateExport[],
  context?: {
    readonly expectedCountiesByCity?: ReadonlyMap<string, readonly string[]>;
  },
): readonly KyDateExport[] {
  const statewide: KyDateExport[] = [];
  const recaps: KyDateExport[] = [];
  for (const item of exports) {
    if (isKyRecapExport(item.stored)) recaps.push(item);
    else statewide.push(item);
  }
  if (recaps.length === 0) return exports;

  const expectedByCity = new Map<string, readonly string[]>();
  for (const [city, counties] of Object.entries(KY_MULTI_COUNTY_CITIES)) {
    expectedByCity.set(normalizeKyCityName(city), counties);
  }
  if (context?.expectedCountiesByCity !== undefined) {
    for (const [city, counties] of context.expectedCountiesByCity) {
      if (counties.length >= 2) {
        expectedByCity.set(normalizeKyCityName(city), counties);
      }
    }
  }

  type CityPart = {
    readonly item: KyDateExport;
    readonly county: string | null;
    readonly tally: ContestTally;
  };
  const multiCountyGroups = new Map<string, CityPart[]>();
  const multiCountyOrder: string[] = [];
  const updatedRecaps: KyDateExport[] = [];

  for (const item of recaps) {
    const fallbackCounty = countyFromStoredUrl(item.stored.url);
    const nonCityTallies: ContestTally[] = [];
    const singleCountyCityTallies: ContestTally[] = [];

    for (const tally of item.tallies) {
      if (!RECAP_CITY_CONTEST.test(tally.contestName)) {
        nonCityTallies.push(tally);
        continue;
      }
      const cityName = extractKyCityName(tally.contestName);
      const expected = cityName !== null ? expectedByCity.get(cityName) : undefined;
      if (expected !== undefined && expected.length >= 2) {
        const key = kyCityContestKey(tally);
        let group = multiCountyGroups.get(key);
        if (group === undefined) {
          group = [];
          multiCountyGroups.set(key, group);
          multiCountyOrder.push(key);
        }
        group.push({
          item,
          county: tally.jurisdictionText ?? fallbackCounty,
          tally,
        });
      } else {
        singleCountyCityTallies.push(tally);
      }
    }

    const annotatedSingleCities =
      singleCountyCityTallies.length > 0 ? applyKyCityWinnerSelection(singleCountyCityTallies) : [];
    const keptTallies = sortTallies([...nonCityTallies, ...annotatedSingleCities]);
    if (keptTallies.length > 0) {
      updatedRecaps.push({
        stored: item.stored,
        tallies: keptTallies,
        certifiedStated: item.certifiedStated,
      });
    }
  }

  const mergedMultiCountyExports: KyDateExport[] = [];
  for (const key of multiCountyOrder) {
    const group = multiCountyGroups.get(key) ?? [];
    const [firstPart] = group;
    if (firstPart === undefined) continue;
    const cityName = extractKyCityName(firstPart.tally.contestName);
    const expected = cityName !== null ? expectedByCity.get(cityName) : undefined;
    if (expected === undefined || expected.length < 2) continue;

    const reportedCounties = new Set<string>();
    for (const part of group) {
      if (part.county !== null) {
        const norm = normalizeKyCounty(part.county);
        if (norm !== '') reportedCounties.add(norm);
      }
    }
    const allCountiesPresent = expected.every((county) =>
      reportedCounties.has(normalizeKyCounty(county)),
    );
    if (!allCountiesPresent) {
      // Missing at least one county sheet for this multi-county city: hold instead of emitting a
      // partial-county tally or winner.
      continue;
    }

    const mergedTallies = mergeMultiCountyKyCityTallies(group.map((part) => part.tally));
    const annotated = applyKyCityWinnerSelection(mergedTallies);
    if (annotated.length > 0) {
      mergedMultiCountyExports.push({
        stored: firstPart.item.stored,
        tallies: annotated,
        certifiedStated: group.every((part) => part.item.certifiedStated),
      });
    }
  }

  return [...statewide, ...updatedRecaps, ...mergedMultiCountyExports];
}

/**
 * Parses a Kentucky State Board of Elections Official Certification PDF or county recap sheet PDF
 * into `ContestTally` rows. Handles multi-page statewide contests, multiple contests sharing one
 * page, primary party headings, rotated multi-candidate headers, and certified county recap sheets
 * (streaming pages with immediate cleanup for large county sheets like Jefferson County).
 */
export async function parseKyPdf(
  raw: Uint8Array,
  options?: KyRecapParseOptions,
): Promise<KyParsedPdf> {
  const doc = await openKyPdf(raw);
  if (doc.numPages === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }

  const firstGlyphPages: PdfGlyph[][] = [];
  const firstLinePages: string[][] = [];
  const sampleLimit = Math.min(2, doc.numPages);
  for (let n = 1; n <= sampleLimit; n += 1) {
    const g = await extractPageGlyphs(doc, n);
    firstGlyphPages.push(g);
    firstLinePages.push(pageLinesFromGlyphs(g));
  }

  const sampleText = firstLinePages.flat().join('\n');
  if (
    RECAP_GENERAL_MARKER.test(sampleText) ||
    RECAP_PRIMARY_MARKER.test(sampleText) ||
    (/\brecapitulation\b|\bprecinct\s+results\s+report\b/iu.test(sampleText) &&
      !/^For the office of$/imu.test(sampleText))
  ) {
    return parseKyRecapDoc(doc, firstLinePages, options);
  }

  const pages: PdfGlyph[][] = [...firstGlyphPages];
  for (let n = sampleLimit + 1; n <= doc.numPages; n += 1) {
    pages.push(await extractPageGlyphs(doc, n));
  }

  let official = false;
  let electionLabel: string | null = null;
  let isPrimary = false;
  let currentOffice: string | null = null;

  // Active contest state spanning page breaks until its `Total Votes` row closes it.
  let active: {
    office: string;
    district: string | null;
    primaryParty: string | null;
    headers: readonly ColumnHeader[];
    counties: Set<string>;
    colSums: number[];
    totals: number[] | null;
  } | null = null;

  const tallies: ContestTally[] = [];

  const flushActive = (): void => {
    if (active === null) return;
    if (BALLOT_MEASURE_OFFICE.test(active.office)) {
      active = null;
      return;
    }
    const votesList = active.totals ?? active.colSums;
    const acc = new ContestAccumulator(active.office, {
      districtText: active.district,
      partyText: active.primaryParty,
      electionLabel,
    });
    const singleCounty = active.counties.size === 1 ? ([...active.counties][0] ?? null) : null;
    for (let i = 0; i < active.headers.length; i += 1) {
      const hdr = active.headers[i];
      if (hdr === undefined) continue;
      const name = cleanCell(hdr.name);
      if (name === '' || name.length > MAX_CANDIDATE_NAME_CHARS) continue;
      const votes = votesList[i] ?? 0;
      acc.add({
        choice: name,
        namedWriteIn: hdr.writeIn ? name : null,
        partyText: active.primaryParty !== null ? null : hdr.party,
        votes,
        place: singleCounty,
        magnitude: null,
      });
    }
    const built = acc.tally(SOURCE_ID, singleCounty);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
    active = null;
  };

  for (const glyphs of pages) {
    const lines = groupHorizontalLines(glyphs);
    const pageText = lines.map((l) => l.map((g) => g.text).join(' ')).join('\n');

    if (/\bOfficial\s+\d{4}\s+(?:General|Primary)\s+Election\s+Results\b/iu.test(pageText)) {
      official = true;
    }
    if (electionLabel === null) {
      const labelMatch = /\b(\d{4}\s+(?:General|Primary)\s+Election\s+Results)\b/iu.exec(pageText);
      if (labelMatch !== null) {
        electionLabel = (labelMatch[1] ?? '').replace(/\s+Results$/iu, '').trim();
        isPrimary = /\bPrimary\b/iu.test(electionLabel);
      }
    }

    // Cover page ("For the office of" -> next non-empty line names the office group).
    const coverIdx = lines.findIndex((l) =>
      /^For the office of$/iu.test(l.map((g) => g.text).join(' ')),
    );
    if (coverIdx !== -1) {
      flushActive();
      const nextOffice = lines
        .slice(coverIdx + 1)
        .map((l) =>
          l
            .map((g) => g.text)
            .join(' ')
            .trim(),
        )
        .filter((t) => t !== '');
      if (nextOffice.length > 0) {
        currentOffice = nextOffice.join(' ');
      }
      continue;
    }

    // Identify contiguous table blocks on this page (a page may hold 1 or 2+ contests).
    type RowRef = {
      readonly lineIndex: number;
      readonly row: NonNullable<ReturnType<typeof parseTableRow>>;
    };
    const tableRows: RowRef[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? [];
      if (isBannerLine(line)) continue;
      const parsed = parseTableRow(line);
      if (parsed !== null) {
        tableRows.push({ lineIndex: i, row: parsed });
      }
    }
    if (tableRows.length === 0) continue;

    // Split tableRows into segments separated by non-table header lines (multiple contests on one page).
    const segments: { readonly headerStartLine: number; readonly rows: RowRef[] }[] = [];
    let segStartHeader = 0;
    let segRows: RowRef[] = [];
    for (const ref of tableRows) {
      const prev = segRows.at(-1);
      if (prev !== undefined && (prev.row.isTotal || ref.lineIndex - prev.lineIndex > 1)) {
        segments.push({ headerStartLine: segStartHeader, rows: segRows });
        segStartHeader = prev.lineIndex + 1;
        segRows = [ref];
      } else {
        segRows.push(ref);
      }
    }
    if (segRows.length > 0) {
      segments.push({ headerStartLine: segStartHeader, rows: segRows });
    }

    for (const seg of segments) {
      const firstRowLine = seg.rows[0]?.lineIndex ?? 0;
      const colXs = seg.rows[0]?.row.values.map((v) => v.centerX) ?? [];
      if (colXs.length === 0) continue;

      // Inspect header lines between seg.headerStartLine and firstRowLine (excluding top banner).
      const preLines = lines
        .slice(seg.headerStartLine, firstRowLine)
        .filter((l) => !isBannerLine(l));

      // Detect whether this segment starts a NEW contest (has title/district or no active contest
      // or column count changed).
      let titleOffice: string | null = null;
      let titleDistrict: string | null = null;
      let titlePrimaryParty: string | null = null;
      const headerCandidateGlyphs: PdfGlyph[] = [];

      for (const l of preLines) {
        const joined = l
          .map((g) => g.text)
          .join(' ')
          .trim();
        if (joined === '') continue;
        // Skip wide horizontal prose lines (e.g., constitutional amendment ballot text) so they
        // never concatenate into column candidate headers.
        if (joined.length > 90 && !l.some((g) => g.rotated)) continue;
        // Single centered title/district/primary-party line before candidate columns.
        if (l.length === 1 && !(l[0]?.rotated ?? false)) {
          if (DISTRICT_LINE.test(joined)) {
            titleDistrict = joined;
            continue;
          }
          if (isPrimary && PARTY_LABEL.test(joined) && colXs.length > 1) {
            titlePrimaryParty = joined;
            continue;
          }
          if (
            !PARTY_LABEL.test(joined) &&
            headerCandidateGlyphs.length === 0 &&
            titleOffice === null &&
            colXs.length > 1
          ) {
            titleOffice = joined;
            continue;
          }
          // Single-candidate contest: distinguish office heading from party and candidate name.
          if (
            colXs.length === 1 &&
            !PARTY_LABEL.test(joined) &&
            headerCandidateGlyphs.length === 0
          ) {
            if (
              titleOffice === null &&
              currentOffice !== null &&
              joined.toLowerCase() === currentOffice.toLowerCase()
            ) {
              titleOffice = joined;
              continue;
            }
          }
        }
        headerCandidateGlyphs.push(...l);
      }

      const startsNew =
        active === null ||
        titleDistrict !== null ||
        titlePrimaryParty !== null ||
        titleOffice !== null ||
        active.headers.length !== colXs.length;

      if (startsNew) {
        flushActive();
        const office = titleOffice ?? currentOffice ?? 'Unknown Office';
        // For single-candidate contests where preLines had [Office, District, Party, First, Last],
        // keep any leading office text before PARTY_LABEL cleanly out of candidate name.
        let filteredGlyphs = headerCandidateGlyphs;
        let resolvedOffice = office;
        if (colXs.length === 1 && titleOffice === null && filteredGlyphs.length >= 2) {
          const partyIdx = filteredGlyphs.findIndex((g) => PARTY_LABEL.test(g.text));
          if (partyIdx > 0) {
            const before = filteredGlyphs.slice(0, partyIdx);
            const nonDist = before.filter((g) => !DISTRICT_LINE.test(g.text));
            if (nonDist.length > 0) {
              resolvedOffice = nonDist.map((g) => g.text).join(' ');
            }
            const dist = before.find((g) => DISTRICT_LINE.test(g.text));
            if (dist !== undefined && titleDistrict === null) titleDistrict = dist.text;
            filteredGlyphs = filteredGlyphs.slice(partyIdx);
          }
        }
        const headers = buildColumnHeaders(filteredGlyphs, colXs, titlePrimaryParty);
        const primaryParty = isPrimary
          ? (titlePrimaryParty ??
            (headers.length > 0 &&
            headers.every((h) => h.party !== null && h.party === headers[0]?.party)
              ? (headers[0]?.party ?? null)
              : null))
          : null;
        active = {
          office: resolvedOffice,
          district: titleDistrict,
          primaryParty,
          headers,
          counties: new Set(),
          colSums: Array.from({ length: colXs.length }, () => 0),
          totals: null,
        };
      }

      for (const { row } of seg.rows) {
        if (active === null || row.values.length !== active.headers.length) continue;
        if (row.isTotal) {
          active.totals = row.values.map((v) => v.votes);
          flushActive();
        } else {
          active.counties.add(row.label);
          for (let i = 0; i < row.values.length; i += 1) {
            active.colSums[i] = (active.colSums[i] ?? 0) + (row.values[i]?.votes ?? 0);
          }
        }
      }
    }
  }
  flushActive();

  const sorted = sortTallies(tallies);
  if (sorted.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no certified contests were parsed from the KY PDF');
  }
  return { official, tallies: sorted };
}

function yearsToScan(today: string): readonly number[] {
  const currentYear = Number(today.slice(0, 4));
  const years = new Set<number>(KY_YEARS);
  if (Number.isInteger(currentYear) && currentYear >= 2020 && currentYear <= 2050) {
    years.add(currentYear);
  }
  return [...years].sort((a, b) => a - b);
}

function recapFileSlug(county: string, url: string): string {
  const slug = county
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  if (slug !== '') return `recap-${slug}.pdf`;
  return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'recap.pdf');
}

function countyFromStoredUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!/recap/iu.test(decodeURIComponent(parsed.pathname))) return null;
    return countyNameFromRecapLink('', parsed.pathname);
  } catch {
    return null;
  }
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'KY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  severalPerDate: true,
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>();
    for (const year of yearsToScan(ctx.today)) {
      const page = await fetchPage(ctx, SOURCE, kyYearPageUrl(year));
      if (page === null) continue;
      const html = decodeText(page.bytes);
      for (const date of parseKyYearPageLinks(html, page.finalUrl, year).keys()) {
        dates.add(date);
      }
      for (const date of parseKyRecapIndexLinks(html, page.finalUrl, year).keys()) {
        dates.add(date);
      }
    }
    return dates.size === 0 ? null : [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const year = Number(date.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
    const page = await fetchPage(ctx, SOURCE, kyYearPageUrl(year));
    if (page === null) return null;
    const html = decodeText(page.bytes);
    const files = parseKyYearPageLinks(html, page.finalUrl, year);
    const recapIndexes = parseKyRecapIndexLinks(html, page.finalUrl, year);

    let first: StoredExport | null = null;
    const statewideUrl = files.get(date);
    if (statewideUrl !== undefined) {
      const fileName = decodeURIComponent(
        new URL(statewideUrl).pathname.split('/').at(-1) ?? `${date}.pdf`,
      );
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url: statewideUrl,
        fileName,
        previous,
      });
      first ??= stored;
    }

    const recapIndexUrl = recapIndexes.get(date);
    if (recapIndexUrl !== undefined) {
      const recapPage = await fetchPage(ctx, SOURCE, recapIndexUrl);
      if (recapPage !== null) {
        const recapLinks = parseKyRecapPdfLinks(decodeText(recapPage.bytes), recapPage.finalUrl);
        for (const link of recapLinks) {
          const stored = await downloadExport(ctx, SOURCE, {
            date,
            url: link.url,
            fileName: recapFileSlug(link.county, link.url),
            previous: null,
          });
          first ??= stored;
        }
      }
    }

    if (first === null && statewideUrl === undefined && recapIndexUrl === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certification_pdf_for_date');
    }
    return first;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseKyPdf(raw, { date })).tallies;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    return (
      await parseKyPdf(raw, {
        date: stored.date,
        county: countyFromStoredUrl(stored.url),
      })
    ).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return (
      await parseKyPdf(raw, {
        date: stored.date,
        county: countyFromStoredUrl(stored.url),
      })
    ).official;
  },

  aggregateDateExports(exports, context) {
    return aggregateKyDateExports(exports, context);
  },
};
