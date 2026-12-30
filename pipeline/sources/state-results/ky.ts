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
import type {
  ContestTally,
  CountyVotes,
  Disagreement,
  StateResultsSource,
  StoredExport,
} from './types.ts';

const SOURCE_ID = 'ky-sbe-results' as const;
const UNOFFICIAL_SOURCE_ID = 'ky-wkyt-results' as const;
export const SOURCE_IDS = [SOURCE_ID, UNOFFICIAL_SOURCE_ID] as const;

export const KY_RESULTS_BASE = 'https://elect.ky.gov/results/2020-2029/Pages';
export const KY_WKYT_RESULTS_URL = 'https://www.wkyt.com/politics/election-results/';
/** Counties lacking complete certified state recap sheets covered by the unofficial local results page. */
export const KY_UNOFFICIAL_COUNTIES: ReadonlySet<string> = new Set([
  'breathitt',
  'rowan',
  'magoffin',
]);
/**
 * Pairwise cutoff margin threshold (`(winner - runnerUp) / (winner + runnerUp) <= 0.5%`) below
 * which an unofficial local return is held until official certification (matching Kentucky's
 * 0.5% recount band).
 */
export const KY_UNOFFICIAL_HOLD_MARGIN_RATIO = 0.005;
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
    const decodedPath = decodeURIComponent(resolved.pathname);
    const pathWithoutDecade = decodedPath.replace(/\b\d{4}-\d{4}\b/gu, ' ');
    const combined = `${text} ${decodedPath}`;
    // Exclude audit/RLA reports and single-district special-election documents.
    if (/\b(rla|audit|special|district|distict|recap)\b/iu.test(combined)) return;
    const isGeneral = /\bgeneral\b/iu.test(combined);
    const isPrimary = /\bprimary\b/iu.test(combined);
    if (isGeneral === isPrimary) return;
    // Refuse links explicitly naming another election year (while permitting January-of-next-year
    // certification dates such as Kentucky's 1.17.2023 General Certification PDF on 2022.aspx).
    const namedYears = [...`${text} ${pathWithoutDecade}`.matchAll(/(?<!\d)(20\d{2})(?!\d)/gu)].map(
      (m) => Number(m[1]),
    );
    if (
      namedYears.length > 0 &&
      !namedYears.includes(year) &&
      !(isGeneral && namedYears.includes(year + 1))
    ) {
      return;
    }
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

type ActiveTable = {
  office: string;
  district: string | null;
  primaryParty: string | null;
  headers: readonly ColumnHeader[];
  counties: Map<string, number[]>;
  colSums: number[];
  totals: number[] | null;
};

/** The open table when one of these counties stands in it already. */
const tableWithCounties = (
  open: ActiveTable | null,
  labels: readonly string[],
): ActiveTable | null => (open && labels.some((label) => open.counties.has(label)) ? open : null);

export type KyParsedPdf = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
};

const RECAP_GENERAL_MARKER = /\bGENERAL\s+ELECTION\s+HELD\s+ON\b/iu;
const RECAP_PRIMARY_MARKER = /\bPRIMARY\s+ELECTION(?:\s+HELD\s+ON|\s+RESULTS)?\b/iu;
const RECAP_UNOFFICIAL_MARKER =
  /\b(?:UNOFFICIAL|PRELIMINARY|SEMI-?OFFICIAL|TEST\s+DECK|SAMPLE\s+BALLOT)\b/iu;
const RECAP_SUMMARY_LAYOUT_MARKER =
  /\b(?:SUMMARY\s+RESULTS\s+REPORT|ELECTION\s+SUMMARY\s+REPORT|OFFICIAL\s+RESULTS|OFFICIAL\s+ELECTION\s+RESULTS|OFFICIAL\s+CANVASS)\b/iu;
const STATEWIDE_SBE_MARKER =
  /(?:^|\n)For the office of(?:\n|$)|\bOfficial\s+\d{4}\s+(?:General|Primary)\s+Election\s+Results\b/iu;
const RECAP_TIMESTAMP_OR_RUN_LINE =
  /\b(?:run\s+date|run\s+time|printed|generated|report\s+date|as\s+of|certified\s+on|updated)\b|\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)\b/iu;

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

function extractDateFromSnippet(snippet: string): string | null {
  const named =
    /\b(january|jan\.?|february|feb\.?|march|mar\.?|april|apr\.?|may|june|jun\.?|july|jul\.?|august|aug\.?|september|sept?\.?|october|oct\.?|november|nov\.?|december|dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,\s*|\s+)(20\d{2})\b/iu.exec(
      snippet,
    );
  if (named !== null) {
    const monthKey = (named[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const month = KY_RECAP_MONTHS[monthKey];
    if (month !== undefined) {
      const iso = formatIsoCalendarDate(Number(named[3]), month, Number(named[2]));
      if (iso !== null) return iso;
    }
  }
  const slash = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/u.exec(snippet);
  if (slash !== null) {
    const iso = formatIsoCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
    if (iso !== null) return iso;
  }
  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(snippet);
  if (isoMatch !== null) {
    return formatIsoCalendarDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }
  return null;
}

/**
 * Extracts the ISO election date printed in a Kentucky county recap sheet header, supporting both
 * the standard `GENERAL ELECTION HELD ON <date>` recapitulation layout and the Electionware
 * `Summary Results Report` / `Official Results` layout (while ignoring run-date timestamps).
 */
export function extractKyRecapDate(sampleText: string): string | null {
  if (RECAP_GENERAL_MARKER.test(sampleText)) {
    const afterMarker =
      /\bGENERAL\s+ELECTION\s+HELD\s+ON\b[:,\s]*(?:(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)[,\s]+)?([\s\S]{4,160})/iu.exec(
        sampleText,
      )?.[1];
    return afterMarker === undefined ? null : extractDateFromSnippet(afterMarker);
  }
  const lines = sampleText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, 25);
  for (const line of lines) {
    if (RECAP_TIMESTAMP_OR_RUN_LINE.test(line)) continue;
    const found = extractDateFromSnippet(line);
    if (found !== null) return found;
  }
  return null;
}

function isKyRecapSample(sampleText: string): boolean {
  if (STATEWIDE_SBE_MARKER.test(sampleText)) return false;
  return (
    RECAP_GENERAL_MARKER.test(sampleText) ||
    RECAP_PRIMARY_MARKER.test(sampleText) ||
    /\brecapitulation\b|\bprecinct\s+results\s+report\b/iu.test(sampleText) ||
    RECAP_SUMMARY_LAYOUT_MARKER.test(sampleText)
  );
}

function isKyRecapGeneralHeader(sampleText: string): boolean {
  if (RECAP_UNOFFICIAL_MARKER.test(sampleText)) return false;
  const headerLines = sampleText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, 15)
    .join('\n');
  if (RECAP_PRIMARY_MARKER.test(headerLines) || /\bSPECIAL\s+ELECTION\b/iu.test(headerLines)) {
    return false;
  }
  if (RECAP_GENERAL_MARKER.test(sampleText)) return true;
  if (STATEWIDE_SBE_MARKER.test(sampleText)) return false;
  return (
    /\bGENERAL\s+ELECTION\b/iu.test(headerLines) || RECAP_SUMMARY_LAYOUT_MARKER.test(headerLines)
  );
}
const RECAP_VOTE_FOR_LINE = /^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu;
const RECAP_CITY_CONTEST =
  /\b(?:mayor|city\s+council|city\s+commission(?:er)?s?|city\s+alderman|councilmember|board\s+of\s+commissioners?\s+(?:of\s+)?(?:the\s+)?city|council\s+member\s+(?:of\s+)?(?:the\s+)?city)\b/iu;
const RECAP_JEFFERSON_CITY_COMMISSIONER =
  /^(?!county\b)[A-Z][A-Za-z.' -]{1,40}\s+commissioner\s+[A-Z][A-Za-z.' -]{1,40}$/iu;

function isRecapCityContest(title: string): boolean {
  if (/\bcounty\s+commissioner\b/iu.test(title)) return false;
  return RECAP_CITY_CONTEST.test(title) || RECAP_JEFFERSON_CITY_COMMISSIONER.test(title);
}

const RECAP_PRECINCT_CODE_LINE =
  /^(?:pct\.?\s+[A-Za-z0-9-]+(?:\s+.*)?|[A-Z]\d{2,4}\s*[-–—]\s*\S.*)$/u;

function recapAccumulatorKey(cleanedTitle: string): string {
  return cleanedTitle
    .toLowerCase()
    .replace(/\s*[-–—,:]+\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
const RECAP_CLOSE_CONTEST_LINE =
  /^(?:total\s+votes(?:\s+cast)?|contest\s+totals?|cast\s+votes|overvotes?|undervotes?)\b/iu;
const RECAP_AGGREGATE_WRITEIN_LINE =
  /^(?:write-?in\s+totals?|unresolved\s+write-?ins?|unassigned\s+write-?ins?|qualified\s+write-?ins?|not\s+assigned|scattered(?:\s+write-?ins?)?)\b/iu;
const RECAP_METADATA_KEEP_HEADING =
  /^(?:precincts?\s+report(?:ed|ing)\b|\d+\s+of\s+\d+\s+precincts\b|number\s+of\s+precincts\b|times\s+(?:cast|counted|blanked)\b)/iu;
const RECAP_COLUMN_HEADER =
  /^(?:(?:candidate|choice|party|total|vote\s*%|percent|%|election\s+day|early\s+voting|early|absentee|mail(?:-?in)?|provisional|in-?person|machine|paper|votes?)(?:\s+|$)){1,}$/iu;
const RECAP_SKIP_LINE =
  /^(?:precinct\b|registered\s+voters\b|ballots\s+cast\b|voter\s+turnout\b|page\s+\d+|official\s+(?:results|recap|general|election\s+results|canvass)|precinct\s+results\s+report|summary\s+results\s+report|election\s+summary(?:\s+report)?|total\s+votes(?:\s+cast)?|contest\s+totals?|cast\s+votes|overvotes?|undervotes?|times\s+(?:counted|cast|blanked)|precincts?\s+report(?:ed|ing)|statistics|turnout|absentee|election\s+day|early\s+voting|mail-?in|provisional|total\s+ballots|candidate\s+party|choice\s+party|commonwealth\s+of\s+kentucky|county\s+board\s+of\s+elections|general\s+election(?:\s+held\s+on)?|primary\s+election(?:\s+held\s+on)?|\d{4}\s+general\s+election\b|(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+\d{4}\b|run\s+(?:date|time)\b|certified\s+by|state\s+board\s+of\s+elections)/iu;
const RECAP_COUNTY_HEADER = /\b([A-Z][A-Za-z.' -]{1,35}?)\s+COUNTY(?:,\s*(?:KENTUCKY|KY))?\b/u;
const RECAP_COUNTY_ONLY_LINE =
  /^(?!.*\b(?:urban|metro|consolidated)\s+county\b)[A-Z][A-Za-z.' -]{1,35}?\s+COUNTY(?:,\s*(?:KENTUCKY|KY))?$/iu;
const RECAP_PARTY_TOKEN =
  /^(REP|DEM|IND|LIB|GRN|CON|NP|NON|R|D|I|L|Republican|Democratic|Independent|Libertarian)$/iu;
const RECAP_LEADING_PARTY =
  /^(?:\(\s*(REP|DEM|IND|LIB|GRN|CON|NP|NON|R|D|I|L|Republican|Democratic|Independent|Libertarian)\s*\)|(REP|DEM|IND|LIB|GRN|CON))\s+(.+)$/u;
const RECAP_TRAILING_PARTY =
  /^(.+?)\s+(?:\(\s*(REP|DEM|IND|LIB|GRN|CON|NP|NON|R|D|I|L|Republican|Democratic|Independent|Libertarian)\s*\)|(REP|DEM|IND|LIB|GRN|CON))$/u;
const RECAP_WRITE_IN_PREFIX = /^Write-?In\s*:\s*(.*)$/iu;
const RECAP_WRITE_IN_SUFFIX = /^(.+?)\s*\(\s*(?:W|Write-?In)\s*\)$/iu;
const RECAP_PCT = /^\d{1,3}(?:\.\d+)?%$/u;
/** The pages of an Electionware precinct sheet print the precinct under the day and the county. */
const RECAP_PRECINCT_PAGE = /^precinct\s+summary\b/iu;
const RECAP_DAY_AND_COUNTY =
  /^[a-z.' -]*\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\s+[a-z.' -]+\s+county(?:,\s*(?:kentucky|ky))?$/iu;
const RECAP_DAY_LINE =
  /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}(?:\s+[a-z][a-z.,' -]*)?$/iu;
/** Words of the offices on a ballot; a precinct has none, or the race's title under it has one too. */
const RECAP_OFFICE_WORD =
  /\b(?:president|senat(?:or|e)|representative|congress|governor|attorney|auditor|treasurer|commissioner|secretary|clerk|sheriff|jailer|coroner|judge|justice|magistrate|constable|surveyor|administrator|mayor|council(?:\s?member|man)?|alderman|board|education|supervisor|member|court|party|amendment|question|option)\b/iu;
const RECAP_PRECINCT_CODE = /^[A-Z]{1,2}-?\d{2,4}$/u;
/** A precinct's code with its name, as `A101 Upper Ward`. */
const RECAP_NAMED_PRECINCT = /^[A-Z]{1,2}-?\d{2,4}\s+\S/u;
/** How the title of a race starts on a sheet that prints the titles in capitals. */
const RECAP_RACE_TITLE =
  /^(?:UNITED STATES|U\.? ?S\.?|PRESIDENT|GOVERNOR|STATE|COMMONWEALTH|CIRCUIT|DISTRICT|COUNTY|PROPERTY|SHERIFF|JAILER|CORONER|SURVEYOR|MAGISTRATE|JUSTICE|JUDGE|CONSTABLE|MAYOR|CITY (?:OF|COUNCIL|COMMISSION\w*)|URBAN|METRO|COUNCIL\w*|BOARD OF|MEMBER|SCHOOL|SOIL)\b/u;
/** The race for the rest of a term, never the same as the race for the full one. */
const RECAP_OTHER_TERM = /\b(?:unexpired|special\s+(?:election|term))\b/iu;
/** A word written in capitals, such as those of a title; a precinct's name has small letters. */
const CAPITAL_WORD = /^\P{Ll}*\p{Lu}\P{Ll}*\p{Lu}\P{Ll}*$/u;
/** A row that answers a question on the ballot: no candidate, and no title of a race. */
const RECAP_ANSWER_ROW = /^(?=.*\d)[^\p{L}]*\b(?:yes|no|for|against)\b(?!\.)[^\p{L}]*$/iu;
/** The words of a table's heading in several lines ("Excused Unexcuse Day" over "Day d 3 Day 2"). */
const RECAP_COLUMN_WORD =
  /^(?:election|days?|d|ed|al|(?:un|no-?)?excused?|mail(?:-?in)?|early|voting|absentee|walk(?:-?in)?|in(?:-?person)?|person|provision(?:al)?|machine|paper|votes?|\d)$/iu;
const RECAP_NAME_END = /^\p{L}[\p{L}.,'’" -]{0,59}(?:\s*\(\s*(?:W|Write-?In)\s*\))?$/iu;
/** Line explicitly stating that no candidates filed for an open contest on a KY county recap sheet. */
const RECAP_NO_CANDIDATE_LINE =
  /^(?:no\s+candidates?(?:\s+(?:filed|on\s+ballot|qualified|listed))?|no\s+(?:filings|one\s+filed)|unfilled\s*[-–—]?\s*no\s+candidates?)$/iu;

export type KyVacancyAnnotation = NonNullable<ContestTally['vacancyAnnotation']>;

/**
 * Returns the statutory appointing-authority annotation for a Kentucky contest with one or more
 * no-candidate seats, without inventing a holder:
 * - Constables and county surveyors: County Judge/Executive (KRS 63.220)
 * - Magistrates / justices of the peace: Governor (KRS 63.220)
 * - City mayors and city legislative body members: City legislative body within 30 days, or
 *   Governor if a seat remains vacant more than 30 days (KRS 83A.040).
 */
export function kyNoCandidateAnnotation(
  contestName: string,
  vacantSeats: number,
): KyVacancyAnnotation | null {
  if (!Number.isInteger(vacantSeats) || vacantSeats <= 0) return null;
  const title = cleanCell(contestName);
  if (title === '') return null;
  if (/\b(?:constable|surveyor)\b/iu.test(title)) {
    return {
      status: 'not_known_yet',
      vacantSeats,
      appointingAuthority: 'County Judge/Executive',
      citation: 'KRS 63.220',
      note: 'not known yet; appointed by the county judge/executive under KRS 63.220',
    };
  }
  if (/\b(?:magistrate|justice\s+of\s+the\s+peace)\b/iu.test(title)) {
    return {
      status: 'not_known_yet',
      vacantSeats,
      appointingAuthority: 'Governor',
      citation: 'KRS 63.220',
      note: 'not known yet; appointed by the Governor under KRS 63.220',
    };
  }
  if (RECAP_CITY_CONTEST.test(title)) {
    return {
      status: 'not_known_yet',
      vacantSeats,
      appointingAuthority: 'City Legislative Body (or Governor after 30 days)',
      citation: 'KRS 83A.040',
      note: 'not known yet; city legislative body fills within 30 days, or Governor appoints if vacant more than 30 days under KRS 83A.040',
    };
  }
  return null;
}

/**
 * Annotates Kentucky contest tallies whose candidate count is below the ballot seat count with
 * their statutory appointing authority (`vacancyAnnotation`), holding empty contests without
 * inventing holders.
 */
export function annotateKyNoCandidateSeats(
  tallies: readonly ContestTally[],
): readonly ContestTally[] {
  return tallies.map((tally) => {
    const seats = tally.magnitude ?? (tally.candidates.length === 0 ? 1 : null);
    if (seats === null) return tally;
    const namedCandidates = tally.candidates.filter((c) => !c.writeIn).length;
    const vacantSeats = seats - namedCandidates;
    if (vacantSeats <= 0) return tally;
    const annotation = kyNoCandidateAnnotation(tally.contestName, vacantSeats);
    if (annotation === null) return tally;
    return {
      ...tally,
      ...(tally.candidates.length === 0 && tally.writeInTotal === 0 ? { holdWinner: true } : {}),
      vacancyAnnotation: annotation,
    };
  });
}

/** The printed sum of a contest's votes; `Contest Totals` also counts the ballots without one. */
const RECAP_VOTES_CAST = /^(?:total\s+votes(?:\s+cast)?|cast\s+votes)\b/iu;

function detectRecapTotalPosition(line: string): 'first' | 'last' | null {
  const lower = line.toLowerCase();
  const totalIdx = lower.search(/\btotal\b/u);
  if (totalIdx === -1) return null;
  const modeRe =
    /\b(?:vote\s*%|election\s+day|early(?:\s+voting)?|absentee|mail(?:-?in)?|provisional|in-?person|machine|paper)\b/gu;
  let firstMode = Number.POSITIVE_INFINITY;
  let lastMode = -1;
  let m: RegExpExecArray | null = modeRe.exec(lower);
  while (m !== null) {
    if (m.index < firstMode) firstMode = m.index;
    if (m.index > lastMode) lastMode = m.index;
    m = modeRe.exec(lower);
  }
  if (lastMode === -1) return null;
  if (totalIdx < firstMode) return 'first';
  if (totalIdx > lastMode) return 'last';
  return null;
}

/** Whether a line belongs to the votes of the race above it. */
function goesOnWithVotes(line: string): boolean {
  return (
    trailingNumbers(line).length >= 3 ||
    RECAP_AGGREGATE_WRITEIN_LINE.test(line) ||
    RECAP_CLOSE_CONTEST_LINE.test(line)
  );
}

/**
 * The rest of a candidate's name on the line below, in a sheet that prints a percentage per mode;
 * in the other sheets only the rest of a write-in candidate's name. `sure` only when the votes go
 * on after it or it has the mark of a write-in: else the line can be the title of the next race.
 * `end` is null when the line looks like a title though votes follow it.
 */
function wrappedNameEnd(
  lines: readonly string[],
  at: number,
  writeIn: boolean,
): { readonly end: string | null; readonly sure: boolean } | null {
  const [row = '', rest = '', after = '', next = ''] = lines.slice(at, at + 4);
  if (row.split(' ').filter((t) => RECAP_PCT.test(t)).length < 3) {
    if (!writeIn && !RECAP_WRITE_IN_SUFFIX.test(rest)) return null;
    if (trailingNumbers(row).length < 3) return null;
  }
  if (!RECAP_NAME_END.test(rest) || RECAP_VOTE_FOR_LINE.test(after)) return null;
  if (RECAP_SKIP_LINE.test(rest) || RECAP_AGGREGATE_WRITEIN_LINE.test(rest)) return null;
  const votesFollow = goesOnWithVotes(after);
  if (
    RECAP_RACE_TITLE.test(rest) ||
    /^(?:city\s+of|county|vote\s+for|elect)\b/iu.test(rest) ||
    RECAP_OTHER_TERM.test(rest) ||
    (RECAP_OFFICE_WORD.test(rest) && RECAP_VOTE_FOR_LINE.test(next))
  ) {
    return votesFollow ? { end: null, sure: false } : null;
  }
  return { end: rest, sure: votesFollow || RECAP_WRITE_IN_SUFFIX.test(rest) };
}

/**
 * True when the line under the day of a precinct page is no precinct: the title of the page's first
 * race, or a row of the race that goes on from the page before.
 */
function startsRace(line: string, next: string): boolean {
  if (/\b(?:vote\s+for|elect)\b/iu.test(line) || RECAP_OTHER_TERM.test(line)) return true;
  if (trailingNumbers(line).length >= 3) return true;
  if (RECAP_VOTE_FOR_LINE.test(next)) return true;
  return RECAP_OFFICE_WORD.test(line) && !RECAP_OFFICE_WORD.test(next);
}

/** The whole numbers a row ends with; percentages between them are left out. */
function trailingNumbers(line: string): number[] {
  const tokens = line.split(' ');
  const start = tokens.findLastIndex((t) => !VOTE_NUMBER.test(t) && !RECAP_PCT.test(t)) + 1;
  return tokens
    .slice(start)
    .filter((t) => VOTE_NUMBER.test(t))
    .map((t) => Number(t.replaceAll(',', '')));
}

/** Null unless a row prints its votes by mode and no total at either end is their sum. */
function modesApart(line: string, totalFirst: boolean): Disagreement | null {
  const nums = trailingNumbers(line);
  if (nums.length < 3) return null;
  const sum = nums.reduce((total, n) => total + n, 0);
  if (2 * (nums[0] ?? 0) === sum || 2 * (nums.at(-1) ?? 0) === sum) return null;
  const printed = (totalFirst ? nums[0] : nums.at(-1)) ?? 0;
  const row = line.replace(/[\s\d.,%]+$/u, '').slice(0, 300);
  return { row: row === '' ? '?' : row, column: 'modes', printed, added: sum - printed };
}

/** A title that is whole without a word in front of it, such as the name of a city. */
const WHOLE_TITLE =
  /^(?:STRAIGHT PARTY|UNITED STATES|U\.? ?S\.?|PRESIDENT|GOVERNOR|STATE|COMMONWEALTH|PROPERTY|SHERIFF|JAILER|CORONER|COUNTY (?:CLERK|ATTORNEY|JUDGE|SURVEYOR))\b/u;

/** Whether a line is only a precinct's code and name: a word in capitals at its end can start a title. */
function isNamedPrecinct(line: string, next: string): boolean {
  if (!RECAP_NAMED_PRECINCT.test(line) || startsRace(line, next)) return false;
  const last = line.split(' ').findLast((word) => /\p{L}/u.test(word)) ?? '';
  if (CAPITAL_WORD.test(last)) {
    return !/\p{Ll}|\bSPECIAL\b/u.test(line) && WHOLE_TITLE.test(next);
  }
  // A title in small letters can start in the precinct's line.
  return (
    next === '' ||
    !/\p{Ll}/u.test(next.split(' ')[0] ?? '') ||
    goesOnWithVotes(next) ||
    RECAP_SKIP_LINE.test(next)
  );
}

/**
 * The part of a one-line heading after the precinct in front of the race's title. The heading stays
 * as it is when a word in capitals stands between the two: it can be a part of the title. A known
 * title in small letters is not taken either: the words before it can belong to it.
 */
function withoutPrecinct(title: string, known: ReadonlyMap<string, unknown>): string {
  if (!RECAP_NAMED_PRECINCT.test(title)) return title;
  const words = title.split(' ');
  const rests: string[] = [];
  for (let at = 1; at < words.length; at += 1) {
    rests.push(words.slice(at).join(' '));
    const word = words[at] ?? '';
    if (CAPITAL_WORD.test(word) || /^(?:unexpired|special)$/iu.test(word)) break;
  }
  return (
    rests.find((rest) => known.has(rest) && CAPITAL_WORD.test(rest.split(' ')[0] ?? '')) ??
    rests.find((rest) => RECAP_RACE_TITLE.test(rest)) ??
    title
  );
}

const isColumnWords = (line: string): boolean =>
  line !== '' &&
  line.split(' ').every((word) => RECAP_COLUMN_WORD.test(word)) &&
  /\p{L}/u.test(line);

/**
 * What a line of nothing but column words is: a line of the table's heading, or the row of a
 * candidate with such a name ("Ed DAY 5 3 2"). Its place decides, null when that is not enough.
 */
function columnLine(before: string, line: string, after: string): 'heading' | 'row' | null {
  const numbers = trailingNumbers(line).length;
  if (numbers === 0 || /\d.*\p{L}/u.test(line)) return 'heading';
  const sameAsNext = trailingNumbers(after).length === numbers;
  if (trailingNumbers(before).length === numbers || (sameAsNext && numbers >= 3)) return 'row';
  const underHeading =
    RECAP_VOTE_FOR_LINE.test(before) ||
    RECAP_COLUMN_HEADER.test(before) ||
    isColumnWords(before) ||
    (!/\d/u.test(before) && detectRecapTotalPosition(before) !== null);
  if (!underHeading || sameAsNext) return null;
  return trailingNumbers(after).length > 0 || isColumnWords(after) ? 'heading' : null;
}

function pickTotalFromStats(
  stats: readonly string[],
  totalPosition: 'first' | 'last' | 'auto',
): number | null {
  const nums = stats.filter((t) => VOTE_NUMBER.test(t)).map((t) => Number(t.replaceAll(',', '')));
  if (nums.length === 0) return null;
  if (nums.length === 1) return nums[0] ?? null;
  // Percentages right after the first number (`<total> 52.3% <ed> <abs>`) signal total-first.
  if (
    stats.length >= 2 &&
    VOTE_NUMBER.test(stats[0] ?? '') &&
    RECAP_PCT.test(stats[1] ?? '') &&
    stats.filter((t) => RECAP_PCT.test(t)).length === 1
  ) {
    return nums[0] ?? null;
  }
  // When 3+ whole numbers appear without percentages, check whether the first or last equals the
  // exact sum of the remaining vote-mode columns.
  if (nums.length >= 3) {
    const first = nums[0] ?? 0;
    const restSum = nums.slice(1).reduce((sum, n) => sum + n, 0);
    const last = nums.at(-1) ?? 0;
    const initSum = nums.slice(0, -1).reduce((sum, n) => sum + n, 0);
    const firstIsSum = first > 0 && first === restSum;
    const lastIsSum = last > 0 && last === initSum;
    if (firstIsSum && !lastIsSum) return first;
    if (lastIsSum && !firstIsSum) return last;
  }
  return totalPosition === 'first' ? (nums[0] ?? null) : (nums.at(-1) ?? null);
}

function parseAggregateWriteInVotes(
  lineText: string,
  totalPosition: 'first' | 'last' | 'auto',
): number | null {
  const tokens = lineText.replace(/\s+/gu, ' ').trim().split(' ');
  if (tokens.length < 2) return null;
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
  return pickTotalFromStats(tokens.slice(firstStatIdx), totalPosition);
}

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
 * - Electionware summary layout (e.g. Knox, Madison, Laurel, Kenton):
 *   `<total> <pct%> Name [Party]`, `Name [Party] <total> <pct%> ...`, or
 *   `Name [Party] <total> <ed> <early> <abs>` (total first).
 * Keeps party codes printed either before or after the candidate name, and handles `(W)` / `Write-In:`.
 */
function parseRecapCandidateLine(
  lineText: string,
  totalPosition: 'first' | 'last' | 'auto' = 'auto',
): RecapCandidateRow | null {
  const trimmed = lineText.replace(/\s+/gu, ' ').trim();
  if (trimmed === '' || RECAP_SKIP_LINE.test(trimmed)) return null;
  if (RECAP_CLOSE_CONTEST_LINE.test(trimmed) || RECAP_AGGREGATE_WRITEIN_LINE.test(trimmed)) {
    return null;
  }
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
    votes = pickTotalFromStats(stats, totalPosition);
    nameTokens = tokens.slice(0, firstStatIdx);
  }

  if (votes === null || nameTokens.length === 0) return null;
  let rawName = nameTokens.join(' ').trim();
  if (rawName === '' || rawName.length > MAX_CANDIDATE_NAME_CHARS) return null;
  if (RECAP_CLOSE_CONTEST_LINE.test(rawName) || RECAP_AGGREGATE_WRITEIN_LINE.test(rawName)) {
    return null;
  }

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
    .replace(
      /\s+\b(?:vote\s+for|elect)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b.*$/iu,
      '',
    )
    .replace(/\s*[-–—]+\s*$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

const RECAP_NO_PERSON = /^(?:yes|no|for|against|(?:no|none)\b.*(?:candidate|filed).*)$/iu;

/**
 * Pairs of titles that have a candidate in common and are the same race: one is the other with
 * something in front of it, or both have something in front of the title of an office. What stands
 * in front is no part of the title, such as a precinct's name.
 */
function splitTitles(
  contests: ReadonlyMap<string, ContestAccumulator>,
): readonly (readonly [string, string])[] {
  const pairs: (readonly [string, string])[] = [];
  const byCandidate = new Map<string, string[]>();
  for (const [title, contest] of contests) {
    for (const [name, { writeIn }] of contest.candidates) {
      if (writeIn || RECAP_NO_PERSON.test(name)) continue;
      const known = byCandidate.get(name) ?? [];
      for (const other of known) {
        const [a, b] = [title.split(' '), other.split(' ')];
        let same = 0;
        while (same < Math.min(a.length, b.length) && a.at(-1 - same) === b.at(-1 - same)) {
          same += 1;
        }
        const [frontA, frontB] = [a, b].map((words) =>
          words.slice(0, words.length - same).join(' '),
        );
        const fronts = `${frontA ?? ''} ${frontB ?? ''}`;
        const tail = a.slice(a.length - same).join(' ');
        if (same === 0 || /\b(?:unexpired|special)\b/iu.test(fronts)) continue;
        if (
          frontA === '' ||
          frontB === '' ||
          // The mayor and the council of one city are two races.
          (RECAP_OFFICE_WORD.test(tail) && !RECAP_OFFICE_WORD.test(fronts))
        ) {
          pairs.push([title, other]);
        }
      }
      byCandidate.set(name, [...known, title]);
    }
  }
  return pairs;
}

export type KyRecapParseOptions = {
  readonly date?: string | null;
  readonly county?: string | null;
};

type JoinedName = { readonly sure: boolean; readonly votes: number };

/** Whether a line above a row of votes is the title of a race, and no heading of the page. */
function isTitleLine(line: string): boolean {
  if (/\b(?:elections?|kentucky)\b/iu.test(line)) return false;
  return (
    RECAP_OTHER_TERM.test(line) ||
    /^CITY OF\b/u.test(line) ||
    (RECAP_RACE_TITLE.test(line) && RECAP_OFFICE_WORD.test(line))
  );
}

function createKyRecapParser(
  sampleText: string,
  options: KyRecapParseOptions,
): {
  readonly processPage: (lines: readonly string[]) => void;
  readonly finish: () => KyParsedPdf;
} | null {
  if (!isKyRecapGeneralHeader(sampleText)) {
    return null;
  }
  const printedDate = extractKyRecapDate(sampleText);
  if (
    options.date !== undefined &&
    options.date !== null &&
    options.date !== '' &&
    (printedDate === null || printedDate !== options.date)
  ) {
    return null;
  }

  const skipCities = isNov2024Date(options.date, sampleText);
  const yearMatch = /\bGENERAL\s+ELECTION\b[^\n]*\b(20\d{2})\b/iu.exec(sampleText);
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

  const isSummaryLayout =
    !RECAP_GENERAL_MARKER.test(sampleText) && RECAP_SUMMARY_LAYOUT_MARKER.test(sampleText);

  const accumulators = new Map<string, ContestAccumulator>();
  const canonicalByNormalizedKey = new Map<string, string>();
  const state: {
    currentContest: string | null;
    currentMagnitude: number | null;
    pendingHeadingLines: string[];
    totalPosition: 'first' | 'last' | 'auto';
    namedWriteInInBlock: number;
    unresolvedWriteInInBlock: boolean;
    /** Votes of the block's `Write-In Totals` line that no later line has explained yet. */
    openWriteInTotal: number;
    ballotVotesInBlock: number;
    writeInVotesInBlock: number;
    page: number;
    /** The precinct the page or the votes belong to, as written; null when none is printed. */
    precinct: string | null;
    /** The page and precinct of the current contest's heading. */
    headingPage: number;
    headingPrecinct: string | null;
  } = {
    currentContest: null,
    currentMagnitude: null,
    pendingHeadingLines: [],
    totalPosition: isSummaryLayout ? 'first' : 'auto',
    namedWriteInInBlock: 0,
    unresolvedWriteInInBlock: false,
    openWriteInTotal: 0,
    ballotVotesInBlock: 0,
    writeInVotesInBlock: 0,
    page: 0,
    precinct: null,
    headingPage: 0,
    headingPrecinct: null,
  };
  /** Contests whose printed numbers contradict each other. */
  const disagreeing = new Map<string, Disagreement | null>();
  const disagree = (title: string, where: Disagreement | null = null): void => {
    disagreeing.set(title, disagreeing.get(title) ?? where);
  };
  /** Candidates with a row that stands under no title, and its votes. */
  const untitled = new Map<string, number>();
  /** Contests explicitly marked as having no candidates on the recap sheet, with seat count. */
  const explicitNoCandidateContests = new Map<string, number>();
  /** Names with their end from the next line, by contest: true when that line was surely a name's end. */
  const joinedNames = new Map<string, Map<string, JoinedName>>();
  /** A line taken for a name's end that can also be the start of the next title. */
  let doubtfulLine: string | null = null;

  const resetBlockWriteIns = (): void => {
    state.namedWriteInInBlock = 0;
    state.unresolvedWriteInInBlock = false;
    state.openWriteInTotal = 0;
    state.ballotVotesInBlock = 0;
    state.writeInVotesInBlock = 0;
  };

  const checkModes = (title: string, line: string): void => {
    const where = modesApart(line, state.totalPosition === 'first');
    if (where !== null) disagree(title, where);
  };

  /** The contest of the heading lines since the last votes; of more than three only the last count. */
  const openPending = (after: string, magnitude: number | null): void => {
    const all = state.pendingHeadingLines;
    const used = all.slice(all.length - (((all.length - 1) % 3) + 1));
    const dropped = all.slice(0, all.length - used.length);
    const doubtful =
      (doubtfulLine !== null && all.includes(doubtfulLine)) ||
      dropped.some((line) => RECAP_OTHER_TERM.test(line) || /^CITY OF\b/u.test(line));
    ensureContest([...used, after].join(' ').trim(), magnitude);
    if (doubtful && state.currentContest !== null) disagree(state.currentContest);
    doubtfulLine = null;
    state.pendingHeadingLines = [];
  };

  const ensureContest = (rawTitle: string, magnitude: number | null): void => {
    const rawCleaned = withoutPrecinct(cleanRecapContestTitle(rawTitle), accumulators);
    const normKey = recapAccumulatorKey(rawCleaned);
    const cleaned = canonicalByNormalizedKey.get(normKey) ?? rawCleaned;
    // A race that goes on over the page break prints its heading again, and one sum for both parts.
    const goesOn =
      cleaned === state.currentContest &&
      state.page === state.headingPage + 1 &&
      state.precinct === state.headingPrecinct;
    if (!goesOn) resetBlockWriteIns();
    state.headingPage = state.page;
    state.headingPrecinct = state.precinct;
    if (cleaned === '' || BALLOT_MEASURE_OFFICE.test(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    if (skipCities && isRecapCityContest(cleaned)) {
      state.currentContest = null;
      state.currentMagnitude = null;
      return;
    }
    state.currentContest = cleaned;
    state.currentMagnitude = magnitude;
    if (!accumulators.has(cleaned)) {
      canonicalByNormalizedKey.set(normKey, cleaned);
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
    state.page += 1;
    // The precinct is no part of the heading of the page's first contest.
    const underDay = lines.some((line) => RECAP_PRECINCT_PAGE.test(line))
      ? lines.findIndex((line) => RECAP_DAY_LINE.test(line) || RECAP_DAY_AND_COUNTY.test(line)) + 1
      : 0;
    const precinctAt =
      underDay > 0 && !startsRace(lines[underDay] ?? '', lines[underDay + 1] ?? '') ? underDay : 0;
    let nameEndAt = 0;
    for (const [at, line] of lines.entries()) {
      if (at > 0 && at === precinctAt) state.precinct = line;
      if (line === '' || (at > 0 && (at === precinctAt || at === nameEndAt))) {
        state.pendingHeadingLines = [];
        continue;
      }

      // Contest summary / totals lines close the active contest block cleanly without becoming candidates.
      if (RECAP_CLOSE_CONTEST_LINE.test(line)) {
        if (state.currentContest !== null && RECAP_VOTES_CAST.test(line)) {
          const printed = pickTotalFromStats(
            line.split(' ').filter((t) => VOTE_NUMBER.test(t) || RECAP_PCT.test(t)),
            state.totalPosition,
          );
          const ballot = state.ballotVotesInBlock;
          if (
            printed !== null &&
            printed !== ballot &&
            printed !== ballot + state.writeInVotesInBlock
          ) {
            disagree(state.currentContest, {
              row: 'votes cast',
              column: 'total',
              printed,
              added: ballot,
            });
          }
          if (printed === 0 && ballot === 0 && state.writeInVotesInBlock === 0) {
            const acc = accumulators.get(state.currentContest);
            if (acc !== undefined && acc.candidates.size === 0 && acc.writeInTotal === 0) {
              const mag = state.currentMagnitude ?? 1;
              if (kyNoCandidateAnnotation(state.currentContest, mag) !== null) {
                explicitNoCandidateContests.set(state.currentContest, mag);
              }
            }
          }
        }
        state.currentContest = null;
        state.currentMagnitude = null;
        state.pendingHeadingLines = [];
        resetBlockWriteIns();
        continue;
      }

      // Explicit "NO CANDIDATES FILED" line under a contest records a zero-candidate seat without
      // inventing any candidate or holder.
      if (RECAP_NO_CANDIDATE_LINE.test(line)) {
        if (state.currentContest === null && state.pendingHeadingLines.length > 0) {
          openPending('', null);
        }
        if (state.currentContest !== null) {
          explicitNoCandidateContests.set(state.currentContest, state.currentMagnitude ?? 1);
        }
        state.pendingHeadingLines = [];
        continue;
      }

      // Column headers update total-column orientation without clearing a pending contest heading.
      if (RECAP_COLUMN_HEADER.test(line)) {
        const pos = detectRecapTotalPosition(line);
        if (pos !== null) state.totalPosition = pos;
        continue;
      }
      const detectedPos = detectRecapTotalPosition(line);
      if (
        detectedPos !== null &&
        !/\d/u.test(line) &&
        line.length <= 120 &&
        /\b(?:total|vote\s*%|absentee|election\s+day|early)\b/iu.test(line)
      ) {
        state.totalPosition = detectedPos;
        continue;
      }

      if (isColumnWords(line)) {
        const kind = columnLine(lines[at - 1] ?? '', line, lines[at + 1] ?? '');
        if (kind === null) {
          const above = state.pendingHeadingLines.at(-1);
          if (above !== undefined) doubtfulLine = above;
          else if (state.currentContest !== null) disagree(state.currentContest);
        }
        if (kind !== 'row') continue;
      }
      if (isNamedPrecinct(line, lines[at + 1] ?? '')) {
        state.precinct = line;
        state.pendingHeadingLines = [];
        continue;
      }
      if (RECAP_ANSWER_ROW.test(line)) {
        // The question under a race whose sum is not printed ends that race.
        const open = accumulators.get(state.currentContest ?? '');
        if (open !== undefined && open.candidates.size > 0) {
          state.currentContest = null;
          state.currentMagnitude = null;
          resetBlockWriteIns();
        }
        state.pendingHeadingLines = [];
        continue;
      }

      // Precinct reporting metadata between a contest heading and Vote For / candidates.
      if (RECAP_METADATA_KEEP_HEADING.test(line)) {
        continue;
      }

      // Aggregate write-in subtotal lines (`Write-In Totals`, `Not Assigned`, `Unresolved Write-In`).
      if (RECAP_AGGREGATE_WRITEIN_LINE.test(line)) {
        if (state.currentContest !== null) {
          const votes = parseAggregateWriteInVotes(line, state.totalPosition);
          const acc = accumulators.get(state.currentContest);
          if (votes !== null && acc !== undefined) {
            const before = acc.writeInTotal;
            if (/^write-?in\s+totals?\b/iu.test(line)) {
              if (!state.unresolvedWriteInInBlock) {
                const remainder = votes - state.namedWriteInInBlock;
                if (remainder > 0) {
                  acc.writeInTotal += remainder;
                  state.openWriteInTotal = remainder;
                }
              }
            } else {
              // The line repeats votes that a total printed above it already counts.
              acc.writeInTotal += votes - state.openWriteInTotal;
              state.openWriteInTotal = 0;
              state.unresolvedWriteInInBlock = true;
            }
            state.writeInVotesInBlock += acc.writeInTotal - before;
            checkModes(state.currentContest, line);
          }
        }
        state.pendingHeadingLines = [];
        continue;
      }

      if (
        /\d[\d,]* of \d[\d,]* (?:registered voters )?= |\d[\d,]* ballots cast$|^Your filtered search found no results/u.test(
          line,
        ) ||
        RECAP_SKIP_LINE.test(line) ||
        RECAP_DAY_AND_COUNTY.test(line) ||
        RECAP_COUNTY_ONLY_LINE.test(line) ||
        RECAP_PRECINCT_CODE_LINE.test(line)
      ) {
        if (/ ballots cast$/u.test(line)) state.precinct = line;
        state.pendingHeadingLines = [];
        continue;
      }

      // Two-line or multi-line heading followed by standalone `Vote For N` / `Elect N`.
      if (RECAP_VOTE_FOR_LINE.test(line)) {
        const mag = parseVoteForInstruction(line) ?? parseSeatCountFromTitle(line);
        if (state.pendingHeadingLines.length > 0) {
          openPending('', mag);
        } else if (state.currentContest !== null && mag !== null) {
          state.currentMagnitude = mag;
        }
        continue;
      }

      // Inline `(Vote for N)` / `Vote for Two` contest heading.
      const inlineMag = parseSeatCountFromTitle(line);
      const hasVoteForClause = /\b(?:vote\s+for|elect)\b/iu.test(line);
      if (
        inlineMag !== null &&
        hasVoteForClause &&
        parseRecapCandidateLine(line, state.totalPosition) === null
      ) {
        if (state.pendingHeadingLines.length > 0) openPending(line, inlineMag);
        else ensureContest(line, inlineMag);
        continue;
      }

      // Candidate vote row under an active contest (or opening a pending contest heading when a
      // county summary sheet omits an explicit `Vote For` line).
      // A heading's last line can end with a number too ("DISTRICT 3").
      const candidate = RECAP_VOTE_FOR_LINE.test(lines[at + 1] ?? '')
        ? null
        : parseRecapCandidateLine(line, state.totalPosition);
      if (candidate !== null) {
        if (state.currentContest === null && state.pendingHeadingLines.length > 0) {
          openPending('', null);
        }
        if (state.currentContest !== null) {
          // The title of another race stands above the row, without its number of seats.
          if (state.pendingHeadingLines.some(isTitleLine)) {
            disagree(state.currentContest);
            if (!candidate.writeIn) untitled.set(candidate.name, candidate.votes);
          }
          const acc = accumulators.get(state.currentContest);
          if (acc !== undefined) {
            const isAggregateWriteIn = candidate.writeIn && /^write-?ins?$/iu.test(candidate.name);
            const wrapped = isAggregateWriteIn
              ? null
              : wrappedNameEnd(lines, at, candidate.writeIn);
            const nameEnd = wrapped?.end ?? null;
            if (wrapped?.sure === true) nameEndAt = at + 1;
            else if (nameEnd !== null) doubtfulLine = nameEnd;
            else if (wrapped !== null) disagree(state.currentContest);
            const written = nameEnd === null ? candidate.name : `${candidate.name} ${nameEnd}`;
            // The mark of a write-in can stand after the end of the name.
            const marked = RECAP_WRITE_IN_SUFFIX.exec(written)?.[1]?.trim();
            const name = marked ?? written;
            const writeIn = candidate.writeIn || marked !== undefined;
            if (nameEnd !== null) {
              const joined = joinedNames.get(state.currentContest) ?? new Map<string, JoinedName>();
              const sure = wrapped?.sure === true || joined.get(name)?.sure === true;
              joined.set(name, { sure, votes: candidate.votes });
              joinedNames.set(state.currentContest, joined);
            }
            acc.add({
              choice: isAggregateWriteIn ? 'Write-In' : name,
              namedWriteIn: writeIn && !isAggregateWriteIn ? name : null,
              partyText: candidate.party,
              votes: candidate.votes,
              place: county,
              magnitude: state.currentMagnitude,
            });
            if (writeIn) state.writeInVotesInBlock += candidate.votes;
            else state.ballotVotesInBlock += candidate.votes;
            if (writeIn && !isAggregateWriteIn) {
              state.namedWriteInInBlock += candidate.votes;
              const counted = Math.min(state.openWriteInTotal, candidate.votes);
              acc.writeInTotal -= counted;
              state.openWriteInTotal -= counted;
              state.writeInVotesInBlock -= counted;
            }
            checkModes(state.currentContest, line);
          }
          state.pendingHeadingLines = [];
          continue;
        }
        if (trailingNumbers(line).length >= 3) {
          if (!candidate.writeIn) untitled.set(candidate.name, candidate.votes);
          continue;
        }
      }

      // Potential standalone or multi-line contest heading (up to 3 lines before `Vote For N`).
      if (
        line.length <= 160 &&
        !/^(?:total|county\s+total|grand\s+total|totals)\b/iu.test(line) &&
        !/^\d/.test(line)
      ) {
        state.pendingHeadingLines.push(line);
      } else {
        state.pendingHeadingLines = [];
      }
    }
  };

  const finish = (): KyParsedPdf => {
    // A precinct that stayed in a heading took its votes from the contest without it.
    for (const [title, acc] of accumulators) {
      const words = title.split(' ');
      if (!RECAP_PRECINCT_CODE.test(words[0] ?? '')) continue;
      disagree(title);
      for (const [name, { votes, writeIn }] of acc.candidates) {
        if (!writeIn) untitled.set(name, votes);
      }
      const contest = words
        .map((_, i) => words.slice(i + 1).join(' '))
        .find((rest) => accumulators.has(rest));
      if (
        contest !== undefined &&
        !/\b(?:unexpired|special)\b/iu.test(title.slice(0, -contest.length))
      ) {
        disagree(contest);
      }
    }
    for (const [title, names] of joinedNames) {
      for (const [name, { sure, votes }] of names) {
        if (!sure) disagree(title, { row: name, column: 'name', printed: votes, added: 0 });
      }
    }
    for (const [title, acc] of accumulators) {
      for (const [name, votes] of untitled) {
        if (RECAP_NO_PERSON.test(name) || acc.candidates.get(name)?.writeIn !== false) continue;
        disagree(title, { row: name, column: 'no title', printed: votes, added: 0 });
      }
      const [one, other] = acc.magnitudes;
      if (one !== undefined && other !== undefined) {
        disagree(title, { row: 'Vote For', column: 'seats', printed: other, added: one });
        acc.magnitudes.clear();
      }
    }
    for (const [title, other] of splitTitles(accumulators)) {
      disagree(title);
      disagree(other);
    }
    const tallies: ContestTally[] = [];
    for (const [title, acc] of accumulators) {
      const built = acc.tally(SOURCE_ID, county);
      if (built.candidates.length > 0 || built.writeInTotal > 0) {
        const where = disagreeing.get(title);
        tallies.push(
          where === undefined
            ? built
            : {
                ...built,
                totalsDisagree: true,
                ...(where === null ? {} : { disagreement: where }),
              },
        );
      } else if (explicitNoCandidateContests.has(title)) {
        const mag = built.magnitude ?? explicitNoCandidateContests.get(title) ?? 1;
        const vacancyAnnotation = kyNoCandidateAnnotation(built.contestName, mag);
        tallies.push({
          ...built,
          magnitude: mag,
          holdWinner: true,
          ...(vacancyAnnotation !== null ? { vacancyAnnotation } : {}),
        });
      }
    }
    return {
      official: true,
      tallies: sortTallies(tallies),
    };
  };

  return { processPage, finish };
}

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
  const parser = createKyRecapParser(sampleText, options);
  if (parser === null) {
    return { official: false, tallies: [] };
  }
  for (const lines of pageLines) {
    parser.processPage(lines);
  }
  return parser.finish();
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
  const parser = createKyRecapParser(sampleText, options);
  if (parser === null) {
    return { official: false, tallies: [] };
  }

  for (const lines of firstPages) {
    parser.processPage(lines);
  }
  for (let n = firstPages.length + 1; n <= doc.numPages; n += 1) {
    const glyphs = await extractPageGlyphs(doc, n);
    parser.processPage(pageLinesFromGlyphs(glyphs));
  }

  return parser.finish();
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

function countyFromRecapObjectKey(objectKey: string): string | null {
  const match = /(?:^|\/)recap-([a-z0-9-]+)\.pdf$/iu.exec(objectKey);
  if (match?.[1] === undefined) return null;
  const words = match[1].replace(/-/gu, ' ').trim();
  return words === '' ? null : words.replace(/\b[a-z]/gu, (c) => c.toUpperCase());
}

function countyFromStoredExport(stored: StoredExport): string | null {
  return countyFromStoredUrl(stored.url) ?? countyFromRecapObjectKey(stored.objectKey);
}

function isKyRecapExport(stored: StoredExport): boolean {
  return countyFromStoredExport(stored) !== null;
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

/** The statewide and congressional races, whose county votes the state's certification also prints. */
const COMPARED_RACES: readonly (readonly [string, RegExp])[] = [
  ['president', /^president\b(?=$|.*\b(?:vice|united\s+states|electors?)\b)/u],
  ['senate', /^(?:united\s+states|u\.?\s?s\.?)\s+senat(?:or|e)\b/u],
  [
    'house',
    /^(?:united\s+states|u\.?\s?s\.?)\s+(?:house|representative|congress)|^(?:representative\s+in\s+congress|congress(?:ional|man)?)\b/u,
  ],
  ['governor', /^governor\b/u],
  ['secretary', /^secretary\s+of\s+state\b/u],
  ['attorney', /^attorney\s+general\b/u],
  ['auditor', /^auditor\s+of\s+public\s+accounts\b/u],
  ['treasurer', /^state\s+treasurer\b/u],
  ['agriculture', /^commissioner\s+of\s+agriculture\b/u],
];

function comparedRace(title: string): string | null {
  const plain = title.toLowerCase().replace(/\s+/gu, ' ').trim();
  return COMPARED_RACES.find(([, written]) => written.test(plain))?.[0] ?? null;
}

/** Whether a sheet over the tolerance below is left out; false only logs the comparison. */
export const KY_LEAVES_OUT_DISAGREEING_SHEETS: boolean = true;
/** A race is far off by more than both of these; two such races, or one by more than the third, are too many. */
const FAR_OFF_SHARE = 0.01;
const FAR_OFF_VOTES = 25;
const TOO_FAR_OFF_SHARE = 0.1;

type NamedVotes = { readonly name: string; readonly votes: number };
type ComparedVotes = {
  readonly certified: number;
  readonly sheet: number;
  /** The differences of the candidates added up, so that votes moved between two of them count. */
  readonly difference: number;
};

const nameWords = (name: string): string[] =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}|[.'’]/gu, '')
    .split(/[^a-z]+/u)
    .filter((word) => word !== '' && !/^(?:jr|sr|ii|iii|iv|ky|ken)$/u.test(word));

/** How many words two names share; 0 when neither has the surname of the other. */
function sharedWords(a: readonly string[], b: readonly string[]): number {
  if (!b.includes(a.at(-1) ?? '') && !a.includes(b.at(-1) ?? '')) return 0;
  return a.filter((word) => b.includes(word)).length;
}

/**
 * The votes of the candidates read both in a county's sheet and in the certification; null when
 * there is none, or no votes on one of the sides. A candidate with 0 on one side is not compared.
 */
function comparedVotes(
  tally: ContestTally,
  certified: readonly NamedVotes[],
): ComparedVotes | null {
  const named = certified.map((row) => ({ ...row, words: nameWords(row.name) }));
  const sheet = tally.candidates
    .filter((c) => !c.writeIn)
    .map((c) => ({ votes: c.votes, words: nameWords(c.name) }));
  const sums = { certified: 0, sheet: 0, difference: 0 };
  for (const candidate of sheet) {
    const best = Math.max(0, ...named.map((row) => sharedWords(candidate.words, row.words)));
    if (best === 0) continue;
    const same = named.filter((row) => sharedWords(candidate.words, row.words) === best);
    // Another candidate of the sheet has more of this name, or two people have as much of it.
    if (
      same.some((row) =>
        sheet.some((c) => c !== candidate && sharedWords(c.words, row.words) >= best),
      ) ||
      new Set(same.map((row) => row.words.join(' '))).size > 1
    ) {
      continue;
    }
    // Two editions of the certification can be stored: the one nearer to the sheet counts.
    const votes = same
      .map((row) => row.votes)
      .sort((a, b) => Math.abs(a - candidate.votes) - Math.abs(b - candidate.votes))[0];
    if (votes === undefined || votes === 0 || candidate.votes === 0) continue;
    sums.certified += votes;
    sums.sheet += candidate.votes;
    sums.difference += Math.abs(votes - candidate.votes);
  }
  // Only votes above 0 are added.
  return sums.sheet === 0 ? null : sums;
}

function overTolerance(races: readonly ComparedVotes[]): boolean {
  const farOff = races.filter(
    ({ certified, difference }) =>
      difference > FAR_OFF_VOTES && difference > certified * FAR_OFF_SHARE,
  );
  return (
    farOff.length >= 2 ||
    farOff.some(({ certified, difference }) => difference > certified * TOO_FAR_OFF_SHARE)
  );
}

/**
 * Compares the statewide and congressional races of each county sheet with the votes the state
 * certified for the county, and logs every difference and what could be compared. With `leavesOut`
 * a sheet over the tolerance was not read as it is printed: none of its races is used.
 */
function agreeingWithCertification(
  recaps: readonly KyDateExport[],
  statewide: readonly KyDateExport[],
  leavesOut: boolean,
  log: Pick<RunContext['log'], 'info' | 'warn'> | undefined,
): readonly KyDateExport[] {
  const certified = new Map<string, NamedVotes[]>();
  const keyOf = (race: string, county: string): string =>
    `${race}|${normalizeKyCounty(county).replace(/[^a-z]/gu, '')}`;
  let splitTables = 0;
  for (const { tallies, certifiedStated } of statewide) {
    if (!certifiedStated) continue;
    const tables = new Map<string, number>();
    for (const tally of tallies) {
      const race = comparedRace(tally.contestName);
      if (race === null || tally.countyVotes === undefined) continue;
      const title = `${tally.contestName}|${tally.districtText ?? ''}`;
      tables.set(title, (tables.get(title) ?? 0) + 1);
      for (const { county, candidates } of tally.countyVotes) {
        const key = keyOf(race, county);
        certified.set(key, [...(certified.get(key) ?? []), ...candidates]);
      }
    }
    splitTables += [...tables.values()].filter((parts) => parts > 1).length;
  }
  const date = recaps[0]?.stored.date;
  if (splitTables > 0) {
    log?.info('results_export.certification_split', {
      source: SOURCE_ID,
      date,
      tables: splitTables,
    });
  }
  const unchecked: string[] = [];
  const kept = recaps.filter((item) => {
    const county = countyFromStoredExport(item.stored);
    if (county === null || item.tallies.length === 0) return true;
    const compared: ComparedVotes[] = [];
    for (const tally of item.tallies) {
      const race = comparedRace(tally.contestName);
      const rows = race === null ? undefined : certified.get(keyOf(race, county));
      const votes = rows === undefined ? null : comparedVotes(tally, rows);
      if (votes === null) continue;
      compared.push(votes);
      if (votes.difference === 0) continue;
      log?.warn('results_export.county_disagrees', {
        source: SOURCE_ID,
        date,
        county,
        contest: tally.contestName,
        ...votes,
      });
    }
    if (compared.length === 0) unchecked.push(county);
    const over = overTolerance(compared);
    log?.info('results_export.county_compared', {
      source: SOURCE_ID,
      date,
      county,
      compared: compared.length,
      not_compared: item.tallies.length - compared.length,
      over_tolerance: over,
      left_out: over && leavesOut,
    });
    return !(over && leavesOut);
  });
  if (unchecked.length > 0) {
    log?.info('results_export.county_unchecked', {
      source: SOURCE_ID,
      date,
      certification: certified.size > 0,
      sheets: unchecked.length,
      counties: unchecked.slice(0, 20),
    });
  }
  return kept;
}

/**
 * Day-level aggregation over all Kentucky exports for one election date:
 * - Compares the county recap sheets with the state's certification (`agreeingWithCertification`).
 * - Passes statewide certification PDFs and non-city county recap contests through unchanged.
 * - Uses the Census unit inventory's multi-county city list (`expectedCountiesByCity`) to decide
 *   which cities span multiple counties.
 * - Counts an expected county as done whenever its recap sheet was read for that date, even when
 *   that county's sheet does not list the city; holds the city contest only when an expected
 *   county sheet has not been read yet.
 * - Sums complete multi-county city tallies across county sheets via `mergeMultiCountyKyCityTallies`
 *   and ranks city winners via `selectKyCityWinners` without altering seat counts.
 */
export function aggregateKyDateExports(
  exports: readonly KyDateExport[],
  context?: {
    readonly expectedCountiesByCity?: ReadonlyMap<string, readonly string[]>;
    readonly log?: Pick<RunContext['log'], 'info' | 'warn'>;
    readonly leavesOut?: boolean;
  },
): readonly KyDateExport[] {
  const statewide: KyDateExport[] = [];
  const sheets: KyDateExport[] = [];
  for (const item of exports) {
    if (isKyRecapExport(item.stored)) sheets.push(item);
    else statewide.push(item);
  }
  if (sheets.length === 0) return exports;
  const recaps = agreeingWithCertification(
    sheets,
    statewide,
    context?.leavesOut ?? KY_LEAVES_OUT_DISAGREEING_SHEETS,
    context?.log,
  );

  const expectedByCity = new Map<string, readonly string[]>();
  if (context?.expectedCountiesByCity !== undefined) {
    for (const [city, counties] of context.expectedCountiesByCity) {
      if (counties.length >= 2) {
        expectedByCity.set(normalizeKyCityName(city), counties);
      }
    }
  }

  // Track every county whose recap sheet was read for this date, including sheets that did not
  // carry a contest for a multi-county city whose Census boundary touches that county.
  const readCounties = new Set<string>();
  for (const item of recaps) {
    if (!item.certifiedStated && item.tallies.length === 0) continue;
    const fromExport = countyFromStoredExport(item.stored);
    if (fromExport !== null) {
      const norm = normalizeKyCounty(fromExport);
      if (norm !== '') readCounties.add(norm);
    }
    for (const tally of item.tallies) {
      if (tally.jurisdictionText !== null) {
        const norm = normalizeKyCounty(tally.jurisdictionText);
        if (norm !== '') readCounties.add(norm);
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
    const fallbackCounty = countyFromStoredExport(item.stored);
    const nonCityTallies: ContestTally[] = [];
    const singleCountyCityTallies: ContestTally[] = [];

    for (const tally of item.tallies) {
      if (!isRecapCityContest(tally.contestName)) {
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

    const allCountiesRead = expected.every((county) => readCounties.has(normalizeKyCounty(county)));
    if (!allCountiesRead) {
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
  const hasCountyOption =
    options?.county !== undefined && options.county !== null && options.county.trim() !== '';
  if (hasCountyOption || isKyRecapSample(sampleText)) {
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
  let active: ActiveTable | null = null;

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
    const singleCounty =
      active.counties.size === 1 ? ([...active.counties.keys()][0] ?? null) : null;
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
      const { headers, counties } = active;
      const countyVotes: CountyVotes[] = [...counties].map(([county, votes]) => ({
        county,
        candidates: headers.flatMap(({ name, writeIn }, i) => {
          const written = cleanCell(name);
          return writeIn || written === '' || written.length > MAX_CANDIDATE_NAME_CHARS
            ? []
            : [{ name: written, votes: votes[i] ?? 0 }];
        }),
      }));
      tallies.push(
        isPrimary || comparedRace(active.office) === null ? built : { ...built, countyVotes },
      );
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

      // The next columns of a table too wide for one page: its counties stand there again.
      const columnsBefore = tableWithCounties(
        active,
        seg.rows.filter(({ row }) => !row.isTotal).map(({ row }) => row.label),
      );
      const startsNew =
        active === null ||
        columnsBefore !== null ||
        titleDistrict !== null ||
        titlePrimaryParty !== null ||
        titleOffice !== null ||
        active.headers.length !== colXs.length;

      if (startsNew) {
        flushActive();
        if (columnsBefore !== null) {
          titleDistrict ??= columnsBefore.district;
          titlePrimaryParty ??= columnsBefore.primaryParty;
        }
        const office: string =
          titleOffice ?? columnsBefore?.office ?? currentOffice ?? 'Unknown Office';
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
        const primaryParty: string | null = isPrimary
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
          counties: new Map<string, number[]>(),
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
          active.counties.set(
            row.label,
            row.values.map(({ votes }) => votes),
          );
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

export type KySchoolBoardMember = {
  readonly name: string;
  readonly votes: number;
  readonly writeIn: boolean;
  readonly electionDate: string;
  readonly unexpired: boolean;
  /** Term start (`first Monday in January` after election). */
  readonly termStart: string;
  /** Term end (`day before successor takes office`; unexpired terms end with the old term!). */
  readonly termEnd: string;
};

const KY_SCHOOL_UNEXPIRED_RE = /\b(?:unexpired|partial\s+term|to\s+fill\s+(?:a\s+)?vacancy)\b/iu;

function firstMondayInJanuary(year: number): string {
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const offset = (1 - jan1.getUTCDay() + 7) % 7;
  return `${String(year)}-01-${String(1 + offset).padStart(2, '0')}`;
}

function dayBeforeIso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, (d ?? 1) - 1));
  return dt.toISOString().slice(0, 10);
}

/**
 * Joins multi-year (e.g. 2024 and 2026) certified contests for a Kentucky at-large independent
 * school board (KRS 160.160 / 160.200: 5 members, staggered 4-year terms starting on the first
 * Monday in January). Preserves unexpired-term boundaries so an unexpired-term winner elected in
 * 2026 ends with the prior 2024 cohort's term (`2028-12-31` / day before `2029-01-01`), never
 * receiving a full 4-year term ending in 2031.
 */
export function joinKyAtLargeSchoolBoardTallies(
  contests: readonly {
    readonly electionDate: string;
    readonly tally: ContestTally;
  }[],
  boardSeats = 5,
): readonly KySchoolBoardMember[] {
  const sorted = [...contests].sort((a, b) =>
    a.electionDate > b.electionDate ? -1 : a.electionDate < b.electionDate ? 1 : 0,
  );
  const byName = new Map<string, KySchoolBoardMember>();
  for (const { electionDate, tally } of sorted) {
    const electionYear = Number(electionDate.slice(0, 4));
    if (!Number.isInteger(electionYear)) continue;
    const isUnexpired = KY_SCHOOL_UNEXPIRED_RE.test(tally.contestName);
    const voteFor = tally.magnitude ?? (isUnexpired ? 1 : null);
    if (voteFor === null || voteFor < 1) continue;
    const ranked = [...tally.candidates]
      .filter((c) => c.votes > 0 && !/^write-?ins?$/iu.test(c.name))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    if (ranked.length === 0) continue;
    if (ranked.length > voteFor && ranked[voteFor - 1]?.votes === ranked[voteFor]?.votes) {
      continue;
    }
    const termStart = firstMondayInJanuary(electionYear + 1);
    // Regular Kentucky school board terms run 4 years; an unexpired term fills the remaining
    // 2 years of the preceding even-year cohort so it ends with the old term.
    const endYear = isUnexpired ? electionYear + 3 : electionYear + 5;
    const termEnd = dayBeforeIso(firstMondayInJanuary(endYear));
    for (const winner of ranked.slice(0, voteFor)) {
      const key = winner.name.toLowerCase().replace(/\s+/gu, ' ').trim();
      if (byName.has(key)) continue;
      if (byName.size >= boardSeats) break;
      byName.set(key, {
        name: winner.name,
        votes: winner.votes,
        writeIn: winner.writeIn,
        electionDate,
        unexpired: isUnexpired,
        termStart,
        termEnd,
      });
    }
  }
  return [...byName.values()];
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'KY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  severalPerDate: true,
  backfillListedDates: true,
  parserVersion: 6,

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
    const county = countyFromStoredExport(stored);
    if (isKyRecapExport(stored)) {
      return (await parseKyRecapPdf(raw, { date: stored.date, county })).tallies;
    }
    return (
      await parseKyPdf(raw, {
        date: stored.date,
        county,
      })
    ).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const county = countyFromStoredExport(stored);
    if (isKyRecapExport(stored)) {
      return (await parseKyRecapPdf(raw, { date: stored.date, county })).official;
    }
    return (
      await parseKyPdf(raw, {
        date: stored.date,
        county,
      })
    ).official;
  },

  aggregateDateExports(exports, context) {
    return aggregateKyDateExports(exports, context);
  },
};

const WKYT_ELECTION_HEADING = /\b(20\d{2})\s+(general|primary)\s+election\b/iu;
const WKYT_OPEN_SEATS = /\bopen\s+seats\s*:\s*(\d{1,2})(?!\d)/iu;
const WKYT_REPORTING_PCT =
  /\b(?:reporting|votes\s+in\s*:\s*(?:estimated\s+)?)\s*(\d{1,3}(?:\.\d+)?)%/iu;
const WKYT_MULTI_SEAT_COUNCIL =
  /\b(?:city\s+council|city\s+commission(?:er)?s?|councilmember|council\s+member|board\s+of\s+commissioners?)\b/iu;
const WKYT_TRAILING_PARTY = /^(.+?)\s*\(\s*(R|D|I|L|REP|DEM|IND|LIB|Oth|NP)\s*\)$/iu;

function normalizeWkytParty(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'R' || upper === 'REP') return 'REP';
  if (upper === 'D' || upper === 'DEM') return 'DEM';
  if (upper === 'I' || upper === 'IND') return 'IND';
  if (upper === 'L' || upper === 'LIB') return 'LIB';
  return null;
}

/**
 * Returns true when an unofficial Kentucky local contest must hold its winner until certified:
 * - Incomplete precinct reporting (< 100%)
 * - Cutoff pair tied or within Kentucky's 0.5% recount margin (e.g., Morehead Mayor at 1 vote
 *   and Magoffin County Coroner at 10 votes)
 */
export function shouldHoldUnofficialKyContest(input: {
  readonly candidates: readonly { readonly votes: number; readonly writeIn: boolean }[];
  readonly magnitude: number | null;
  readonly reportingPct: number | null;
}): boolean {
  if (input.reportingPct !== null && input.reportingPct < 100) return true;
  const seatCount = input.magnitude;
  if (seatCount === null || seatCount < 1) return false;
  const ranked = [...input.candidates]
    .filter((c) => !c.writeIn || c.votes > 0)
    .sort((a, b) => b.votes - a.votes);
  if (ranked.length <= seatCount) return false;
  const cutoff = ranked[seatCount - 1];
  const next = ranked[seatCount];
  if (cutoff === undefined || next === undefined) return false;
  const pairTotal = cutoff.votes + next.votes;
  if (pairTotal <= 0) return true;
  return (cutoff.votes - next.votes) / pairTotal <= KY_UNOFFICIAL_HOLD_MARGIN_RATIO;
}

export type KyWkytParsedPage = {
  readonly electionDate: string | null;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
};

function detectWkytElection(
  html: string,
  $: ReturnType<typeof load>,
): {
  readonly electionDate: string | null;
  readonly electionLabel: string | null;
} {
  let headingText = '';
  $('h1, h2, h3, h4').each((_, el) => {
    if (headingText !== '') return;
    const txt = $(el).text().replace(/\s+/gu, ' ').trim();
    if (WKYT_ELECTION_HEADING.test(txt)) {
      headingText = txt;
    }
  });
  const match = WKYT_ELECTION_HEADING.exec(headingText) ?? WKYT_ELECTION_HEADING.exec(html);
  if (match?.[1] === undefined || match[2] === undefined) {
    return { electionDate: null, electionLabel: null };
  }
  const year = Number(match[1]);
  const kind = match[2].toLowerCase();
  const electionDate = kind === 'primary' ? kyPrimaryDay(year) : novemberElectionDay(year);
  const electionLabel = `${String(year)} ${kind === 'primary' ? 'Primary' : 'General'} Election`;
  return { electionDate, electionLabel };
}

/**
 * Parses the WKYT unofficial election-results HTML page into `ContestTally` rows for Kentucky
 * counties lacking complete certified state recap sheets (Breathitt, Rowan, and Magoffin).
 *
 * - Leaves `magnitude: null` when a multi-member city council omits an explicit `Open Seats`
 *   count on the page (such as Morehead City Council) so `allowOfficeSizeFallback` supplies the
 *   verified statutory/charter council size instead of guessing.
 * - Sets `holdWinner: true` on razor-thin recount margins (<= 0.5% pairwise cutoff margin) or
 *   incomplete reporting so contested races wait for official certification.
 */
export function parseKyWkytHtml(
  html: string,
  options?: {
    readonly date?: string | null;
    readonly counties?: ReadonlySet<string>;
  },
): KyWkytParsedPage {
  const $ = load(html);
  const { electionDate, electionLabel } = detectWkytElection(html, $);
  if (electionDate === null) {
    return { electionDate: null, electionLabel: null, tallies: [] };
  }
  if (
    options?.date !== undefined &&
    options.date !== null &&
    options.date !== '' &&
    options.date !== electionDate
  ) {
    return { electionDate, electionLabel, tallies: [] };
  }

  const allowedCounties = options?.counties ?? KY_UNOFFICIAL_COUNTIES;
  const tallies: ContestTally[] = [];

  $('div.card').each((_, card) => {
    // Skip outer container cards wrapping nested race cards.
    if ($(card).find('div.card').length > 0) return;
    const h6 = $(card).children('.card-header').first().find('h6').first();
    if (h6.length === 0) return;
    const spans = h6.find('span');
    const rawTitle = (spans.eq(0).text() || h6.text()).replace(/\s+/gu, ' ').trim();
    const rawCounty = spans.eq(1).text().replace(/\s+/gu, ' ').trim();
    if (rawTitle === '' || rawCounty === '') return;
    if (BALLOT_MEASURE_OFFICE.test(rawTitle)) return;

    const countyNorm = normalizeKyCounty(rawCounty);
    if (!allowedCounties.has(countyNorm)) return;
    const countyLabel = countyNorm.replace(/\b[a-z]/gu, (c) => c.toUpperCase());

    const footerText = $(card).children('.card-footer').first().text().replace(/\s+/gu, ' ').trim();
    const openSeatsMatch = WKYT_OPEN_SEATS.exec(footerText);
    const printedSeats = openSeatsMatch?.[1] !== undefined ? Number(openSeatsMatch[1]) : null;
    const reportingMatch = WKYT_REPORTING_PCT.exec(footerText);
    const reportingPct = reportingMatch?.[1] !== undefined ? Number(reportingMatch[1]) : null;

    const isMultiSeatCouncil = WKYT_MULTI_SEAT_COUNCIL.test(rawTitle);
    const magnitude =
      printedSeats !== null && Number.isInteger(printedSeats) && printedSeats >= 1
        ? printedSeats
        : isMultiSeatCouncil
          ? null
          : 1;

    const acc = new ContestAccumulator(rawTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });

    $(card)
      .children('.card-body')
      .first()
      .find('tbody tr')
      .each((__, tr) => {
        const tds = $(tr).find('td');
        if (tds.length < 2) return;
        const rawCell = tds.eq(0).text().replace(/\s+/gu, ' ').trim();
        const rawVotes = tds.eq(1).text().replace(/\s+/gu, ' ').trim();
        if (rawCell === '' || !VOTE_NUMBER.test(rawVotes)) return;
        const votes = Number(rawVotes.replaceAll(',', ''));

        let name = rawCell;
        let partyText: string | null = null;
        const partyMatch = WKYT_TRAILING_PARTY.exec(name);
        if (partyMatch?.[1] !== undefined) {
          name = partyMatch[1].trim();
          partyText = normalizeWkytParty(partyMatch[2]);
        }
        name = cleanCell(name);
        if (name === '' || name.length > MAX_CANDIDATE_NAME_CHARS) return;
        acc.add({
          choice: name,
          namedWriteIn: null,
          partyText,
          votes,
          place: countyLabel,
          magnitude,
        });
      });

    const built = acc.tally(UNOFFICIAL_SOURCE_ID, countyLabel);
    if (built.candidates.length === 0 && built.writeInTotal === 0) return;

    const holdWinner = shouldHoldUnofficialKyContest({
      candidates: built.candidates,
      magnitude: built.magnitude,
      reportingPct,
    });
    tallies.push(holdWinner ? { ...built, holdWinner: true } : built);
  });

  return {
    electionDate,
    electionLabel,
    tallies: sortTallies(tallies),
  };
}

export const UNOFFICIAL_SOURCE: StateResultsSource = {
  id: UNOFFICIAL_SOURCE_ID,
  state: 'KY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  unofficial: true,
  allowOfficeSizeFallback: (tally) => WKYT_MULTI_SEAT_COUNCIL.test(tally.contestName),
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, UNOFFICIAL_SOURCE, KY_WKYT_RESULTS_URL);
    if (page === null) return null;
    const parsed = parseKyWkytHtml(decodeText(page.bytes));
    return parsed.electionDate === null ? null : [parsed.electionDate];
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, UNOFFICIAL_SOURCE, KY_WKYT_RESULTS_URL);
    if (page === null) return null;
    const parsed = parseKyWkytHtml(decodeText(page.bytes), { date });
    if (parsed.electionDate !== date || parsed.tallies.length === 0) {
      return null;
    }
    return downloadExport(ctx, UNOFFICIAL_SOURCE, {
      date,
      url: page.finalUrl,
      fileName: `wkyt-${date}.html`,
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const html = decodeText(raw);
    if (!/<html\b|<div\b[^>]*class="[^"]*\bcard\b/iu.test(html)) {
      return Promise.reject(
        new ResultsFormatError(UNOFFICIAL_SOURCE_ID, 'the export is not a WKYT results HTML page'),
      );
    }
    return Promise.resolve(parseKyWkytHtml(html, { date }).tallies);
  },

  certifiedStored(): Promise<boolean> {
    return Promise.resolve(false);
  },
};
