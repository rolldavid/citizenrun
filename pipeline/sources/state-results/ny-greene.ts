// Greene County, New York Board of Elections certified results reader (`ny-greene-results`).
//
// Reads official Contest Overview PDF reports linked from Greene County's Board of Elections
// election results page (`https://greenecountyny.gov/departments/board-of-elections/election-results/`),
// covering November General Elections (2023, 2025, and later) and March Village Elections (2026
// and later). Strictly rejects unofficial/preliminary files and delegates Contest Overview parsing
// and arithmetic verification to `county-canvass-pdf.ts`, emitting `ContestTally` rows scoped to
// `Greene County` for resolution via `contest-maps/ny.ts`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import { decodeText, fetchPage } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ny-greene-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const GREENE_RESULTS_INDEX_URL =
  'https://greenecountyny.gov/departments/board-of-elections/election-results/';
const GREENE_HOST = 'greenecountyny.gov';
const COUNTY_NAME = 'Greene County';

const MIN_GENERAL_YEAR = 2023;
const MIN_VILLAGE_YEAR = 2026;

const UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night|draft)\b/iu;
const PRIMARY_OR_SPECIAL_PATH_RE =
  /(?:^|[/._-])(?:pe\d{2}|pp\d{2}|pf\d{2}|se\d{2}|primary|special)(?:[/._-]|$)/iu;
const GENERAL_DATE_RE = /^November\s+(\d{1,2}),\s+(20\d{2})$/iu;
const VILLAGE_DATE_RE = /^March\s+(\d{1,2}),\s+(20\d{2})$/iu;

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2018 || year > 2050 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return iso;
}

/**
 * Extracts official November General Election (2023+) and March Village Election (2026+) PDF links
 * from Greene County's Board of Elections results index page, keyed by ISO election date.
 * Upgrades `http://greenecountyny.gov/...` links to `https://` and ignores primaries, specials,
 * non-PDF links, and unofficial files.
 */
export function parseGreeneResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const links = new Map<string, string>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    const host = resolved.hostname.toLowerCase();
    if (
      (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') ||
      (host !== GREENE_HOST && host !== `www.${GREENE_HOST}`)
    ) {
      return;
    }
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined) || PRIMARY_OR_SPECIAL_PATH_RE.test(pathText)) return;

    let iso: string | null = null;
    const genMatch = GENERAL_DATE_RE.exec(text);
    if (genMatch?.[1] !== undefined && genMatch[2] !== undefined) {
      const year = Number(genMatch[2]);
      const day = Number(genMatch[1]);
      if (year >= MIN_GENERAL_YEAR && /(?:^|[/._-])(?:official[-_ ]?)?ge\d{2}/iu.test(pathText)) {
        iso = toIsoDate(year, 11, day);
      }
    } else {
      const vilMatch = VILLAGE_DATE_RE.exec(text);
      if (vilMatch?.[1] !== undefined && vilMatch[2] !== undefined) {
        const year = Number(vilMatch[2]);
        const day = Number(vilMatch[1]);
        if (year >= MIN_VILLAGE_YEAR && /(?:^|[/._-])(?:official[-_ ]?)?ve\d{2}/iu.test(pathText)) {
          iso = toIsoDate(year, 3, day);
        }
      }
    }
    if (iso === null) return;

    resolved.protocol = 'https:';
    resolved.hostname = GREENE_HOST;
    links.set(iso, resolved.toString());
  });

  return links;
}

/**
 * Parses a Greene County official Contest Overview canvass PDF into `ContestTally` records scoped
 * to `Greene County`, requiring an explicit official certification banner and verifying arithmetic
 * against printed contest totals.
 */
export async function parseGreeneResults(
  raw: Uint8Array,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  const electionLabel =
    date !== undefined && date.slice(5, 7) === '03'
      ? `${date.slice(0, 4)} Village Election`
      : date !== undefined
        ? `${date.slice(0, 4)} General Election`
        : undefined;
  const parsed = await parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: COUNTY_NAME,
    electionLabel,
    requireExplicitCertification: true,
    requirePrintedTotal: true,
  });
  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no certified contests were parsed from Greene PDF');
  }
  return { official: parsed.certification.certified, tallies: parsed.tallies };
}

export const nyGreeneResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official Results',
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, nyGreeneResults, GREENE_RESULTS_INDEX_URL);
    if (page === null) return null;
    const links = parseGreeneResultsLinks(decodeText(page.bytes), page.finalUrl);
    return links.size === 0 ? null : [...links.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, nyGreeneResults, GREENE_RESULTS_INDEX_URL);
    if (page === null) return null;
    const url = parseGreeneResultsLinks(decodeText(page.bytes), page.finalUrl).get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `greene-${date}.pdf`,
    );
    return downloadExport(ctx, nyGreeneResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseGreeneResults(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseGreeneResults(raw, stored.date)).official;
    } catch {
      return false;
    }
  },
};
