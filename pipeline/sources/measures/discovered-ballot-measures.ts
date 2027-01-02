// Zero-PII rotating-slice official county ballot-measure loader and index extractor.
//
// Reads verified official `county_ballot_measures` entries from `data/discovered/exa-civic-lanes.json`,
// filters out forbidden, unofficial, news/advocacy, excluded, and conditioned-vote hosts, selects
// a bounded nightly rotating slice (`DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE = 20`), and
// extracts `(measureNumber, title, electionDate, sourceUrl)` from official HTML and text-layer PDF
// pages while stripping all inline personal contact data in memory.
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import {
  canonicalDiscoveredUnitKey,
  isBlockedDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  isUnofficialDiscoveredHost,
  loadDiscoveredCivicLanes,
  loadDiscoveredCivicLanesSync,
  type AllDiscoveredRegistries,
} from '../../lib/exa-discovered.ts';
import type { RunContext } from '../../lib/runner.ts';
import { containsAnyPii, stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import { selectRotatingSlice, words } from '../state-local-rosters/types.ts';

export const DISCOVERED_BALLOT_MEASURES_KEY = 'discovered-ballot-measures';
export const DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE = 20;

const HTML_MAX_BYTES = 5_000_000;
const PDF_MAX_BYTES = 12_000_000;
const DISCOVERED_MEASURES_BUCKET_PREFIX = 'measures/discovered-ballot-measures';

export type DiscoveredBallotMeasureSource = {
  readonly state: StateCode;
  readonly url: string;
  readonly host: string;
  readonly isPdf: boolean;
  readonly format: 'pdf' | 'html';
  readonly geoid?: string;
  readonly unitKey?: string;
  readonly name?: string;
};

export const DiscoveredBallotMeasureRecordSchema = z.strictObject({
  state: StateCodeSchema,
  county: z.string().min(1).max(160).nullable(),
  geoid: z
    .string()
    .regex(/^\d{5}$/u)
    .nullable(),
  unitKey: z
    .string()
    .regex(/^census:\d{6}$/u)
    .nullable(),
  measureNumber: z.string().min(1).max(80),
  title: z.string().min(3).max(280),
  electionDate: z
    .string()
    .regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u)
    .nullable(),
  sourceUrl: SafeUrlSchema,
  format: z.enum(['html', 'pdf']),
  readOn: IsoDateSchema,
});
export type DiscoveredBallotMeasureRecord = z.infer<typeof DiscoveredBallotMeasureRecordSchema>;

export const StoredDiscoveredBallotMeasuresSchema = z.strictObject({
  version: z.literal(1),
  state: StateCodeSchema,
  updatedOn: IsoDateSchema,
  records: z.array(DiscoveredBallotMeasureRecordSchema).max(10_000),
});
export type StoredDiscoveredBallotMeasures = z.infer<typeof StoredDiscoveredBallotMeasuresSchema>;

export type DiscoveredBallotMeasureExtractResult = {
  readonly records: readonly DiscoveredBallotMeasureRecord[];
  readonly droppedPii: number;
  readonly skippedConditioned: number;
};

export type DiscoveredBallotMeasureLoadOptions = {
  readonly state?: string;
  readonly baseDataDir?: string;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly includePdfs?: boolean;
  readonly includeHtml?: boolean;
};

// Third-party voter guides, partisan advocacy sites, and local news/TV stations that are not
// official county/state election authorities.
const UNOFFICIAL_MEASURE_HOSTS: ReadonlySet<string> = new Set([
  'powercoalition.org',
  'kimmonson.com',
  'ballotproject.org',
  'theballotbox.com',
  'votingonamerica.com',
  'progressivevotersguide.com',
  'themainemonitor.org',
  'lwvnm.org',
  'voterdecoder.org',
  'voteinmt.org',
  'carolinaforward.org',
  'stateballot.com',
  'arkansasadvocate.com',
  'alcornnewsms.com',
  'pinebeltguide.com',
  'wbko.com',
  'wate.com',
  'wkrn.com',
  'kait8.com',
  'ky3.com',
  'kchi.com',
  'mykdkd.com',
  'iseark.com',
  'mddems.org',
  'govserv.org',
]);

const UNOFFICIAL_NEWS_HOST_RE =
  /(?:^|\.)(?:advocate|monitor|voters?guide|ballotbox|ballotproject|coalition|news\w*|tv\d*|radio)\.(?:com|org|net)$/iu;

const CONDITIONED_VOTE_MEASURE_RE =
  /\b(?:landowner(?:s)?\s+(?:only|vote|election|ballot)|taxpaying\s+electors?|property\s+owners?\s+only|one\s+vote\s+per\s+acre|irrigation\s+lateral|drainage\s+district\s+landowner|reclamation\s+district\s+landowner|community\s+development\s+district\s+landowner)\b/iu;

const MEASURE_LINE_RE =
  /^((?:constitutional\s+amendment|charter\s+amendment|ballot\s+(?:measure|question|issue|proposal)|bond\s+(?:proposition|measure|question|proposal|issue)|proposition|prop\.?|measure|question|referendum|issue|amendment|proposal|local\s+option)(?:\s+(?:no\.?|number|#)\s*|\s+#?)(?:[0-9]{1,3}[A-Za-z]?|[A-Z](?:-[0-9]{1,2})?|I{1,3}|IV|VI{0,3}|IX|X))\b(?:\s*[:–—-]\s*(.+))?$/iu;

const MEASURE_ID_VALID_RE =
  /(?:\s|#)(?:[0-9]{1,3}[A-Za-z]?|[A-Z](?:-[0-9]{1,2})?|I{1,3}|IV|VI{0,3}|IX|X)$/u;

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const MONTH_DAY_YEAR_RE =
  /\b(January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20[2-3]\d)\b/iu;

const ISO_DATE_RE = /\b(20[2-3]\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u;
const SLASH_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20[2-3]\d)\b/u;
const MONTH_YEAR_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20[2-3]\d)\b/iu;

/** True when `host` is forbidden, unofficial, excluded, or a third-party news/voter-guide host. */
export function isDisallowedBallotMeasureHost(
  host: string,
  excludedHosts: ReadonlySet<string> = new Set(),
): boolean {
  const lower = host.trim().toLowerCase().replace(/\.+$/u, '');
  const bare = lower.replace(/^www\./u, '');
  if (lower === '' || !lower.includes('.')) return true;
  if (excludedHosts.has(lower) || excludedHosts.has(bare) || excludedHosts.has(`www.${bare}`)) {
    return true;
  }
  for (const unofficial of UNOFFICIAL_MEASURE_HOSTS) {
    if (lower === unofficial || lower.endsWith(`.${unofficial}`)) return true;
  }
  if (UNOFFICIAL_NEWS_HOST_RE.test(lower)) return true;
  if (isUnofficialDiscoveredHost(lower)) return true;
  return isForbiddenDiscoveredHost(lower);
}

function canonicalUrlKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname;
    return `${parsed.origin}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Extracts verified official `county_ballot_measures` entries from `exa-civic-lanes.json`,
 * excluding forbidden/unofficial/news/voter-guide hosts and blocked unit keys.
 */
export function extractDiscoveredBallotMeasureSources(
  registries: Pick<AllDiscoveredRegistries, 'civicLanes'>,
  opts: Omit<DiscoveredBallotMeasureLoadOptions, 'baseDataDir'> = {},
): readonly DiscoveredBallotMeasureSource[] {
  const targetState = opts.state?.trim().toUpperCase();
  const excludedHosts = opts.excludedHosts ?? new Set<string>();
  const includePdfs = opts.includePdfs ?? true;
  const includeHtml = opts.includeHtml ?? true;

  const seenUrls = new Set<string>();
  const out: DiscoveredBallotMeasureSource[] = [];

  for (const row of registries.civicLanes) {
    if (row.bucket !== 'county_ballot_measures') continue;
    if (targetState !== undefined && row.state !== targetState) continue;
    if (row.isPdf && !includePdfs) continue;
    if (!row.isPdf && !includeHtml) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;
    if (isBlockedDiscoveredUnitKey(row)) continue;
    const lowerHost = row.host.toLowerCase();
    if (isDisallowedBallotMeasureHost(lowerHost, excludedHosts)) continue;
    if (forbiddenPlatformOfUrl(row.url) !== null) continue;
    if (CONDITIONED_VOTE_MEASURE_RE.test(`${row.name ?? ''} ${row.url}`)) continue;

    const dedupKey = canonicalUrlKey(row.url);
    if (dedupKey === null || seenUrls.has(dedupKey)) continue;
    seenUrls.add(dedupKey);

    const parsedState = StateCodeSchema.safeParse(row.state);
    if (!parsedState.success) continue;

    const unitKey = canonicalDiscoveredUnitKey(row);
    out.push({
      state: parsedState.data as StateCode,
      url: row.url,
      host: lowerHost,
      isPdf: row.isPdf,
      format: row.isPdf ? 'pdf' : 'html',
      ...(row.geoid !== undefined ? { geoid: row.geoid } : {}),
      ...(unitKey !== null ? { unitKey } : {}),
      ...(row.name !== undefined ? { name: row.name } : {}),
    });
  }

  return out;
}

/** Synchronously loads verified official `county_ballot_measures` sources. */
export function loadDiscoveredBallotMeasureSourcesSync(
  opts: DiscoveredBallotMeasureLoadOptions = {},
): readonly DiscoveredBallotMeasureSource[] {
  return extractDiscoveredBallotMeasureSources(
    { civicLanes: loadDiscoveredCivicLanesSync(opts.baseDataDir) },
    opts,
  );
}

/** Asynchronously loads verified official `county_ballot_measures` sources. */
export async function loadDiscoveredBallotMeasureSources(
  opts: DiscoveredBallotMeasureLoadOptions = {},
): Promise<readonly DiscoveredBallotMeasureSource[]> {
  return extractDiscoveredBallotMeasureSources(
    { civicLanes: await loadDiscoveredCivicLanes(opts.baseDataDir) },
    opts,
  );
}

/**
 * Selects tonight's bounded rotating slice of official ballot-measure URLs for `state`
 * (default `DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE = 20`).
 */
export function selectDiscoveredBallotMeasureTargets(
  state: string,
  opts: {
    readonly today: string;
    readonly maxUrls?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly baseDataDir?: string;
    readonly sources?: readonly DiscoveredBallotMeasureSource[];
  },
): readonly DiscoveredBallotMeasureSource[] {
  const upper = state.trim().toUpperCase();
  const maxUrls = opts.maxUrls ?? DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE;
  const all =
    opts.sources ??
    loadDiscoveredBallotMeasureSourcesSync({
      state: upper,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
    });

  const sorted = all
    .filter((entry) => entry.state === upper)
    .sort((a, b) => {
      const aGov = a.host.endsWith('.gov') ? 0 : 1;
      const bGov = b.host.endsWith('.gov') ? 0 : 1;
      if (aGov !== bGov) return aGov - bGov;
      const aGeoid = a.geoid !== undefined || a.unitKey !== undefined ? 0 : 1;
      const bGeoid = b.geoid !== undefined || b.unitKey !== undefined ? 0 : 1;
      if (aGeoid !== bGeoid) return aGeoid - bGeoid;
      return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
    });

  return selectRotatingSlice(sorted, maxUrls, opts.today);
}

// ---------------------------------------------------------------------------------------------
// Zero-PII Ballot Measure Index Extractor

/** Extracts an ISO election date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) from text when explicitly stated. */
export function extractBallotElectionDate(text: string): string | null {
  const iso = ISO_DATE_RE.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = MONTH_DAY_YEAR_RE.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const monthKey = mdy[1].toLowerCase().replace(/\.$/u, '');
    const mm = MONTH_MAP[monthKey];
    if (mm !== undefined) {
      const dd = mdy[2].padStart(2, '0');
      return `${mdy[3]}-${mm}-${dd}`;
    }
  }
  const slash = SLASH_DATE_RE.exec(text);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  const my = MONTH_YEAR_RE.exec(text);
  if (my?.[1] !== undefined && my[2] !== undefined) {
    const mm = MONTH_MAP[my[1].toLowerCase()];
    if (mm !== undefined) return `${my[2]}-${mm}`;
  }
  const electionYear =
    /\b(20[2-3]\d)\s+(?:general|primary|special|municipal|local)\s+election\b/iu.exec(text);
  if (electionYear?.[1] !== undefined) return electionYear[1];
  return null;
}

function normalizeMeasureNumber(raw: string): string {
  return words(raw)
    .replace(/\bprop\.?\s+/iu, 'Proposition ')
    .replace(/\bno\.?\s*/iu, '')
    .replace(/\bnumber\s+/iu, '')
    .replace(/#\s*/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Extracts zero-PII ballot measure index records `(measureNumber, title, electionDate, sourceUrl)`
 * from extracted text of an official county/state ballot-measure page or PDF.
 */
export function parseDiscoveredBallotMeasuresText(input: {
  readonly text: string;
  readonly source: Pick<
    DiscoveredBallotMeasureSource,
    'state' | 'url' | 'format' | 'geoid' | 'unitKey' | 'name'
  >;
  readonly readOn: string;
}): DiscoveredBallotMeasureExtractResult {
  const { cleaned: piiFree, stripped } = stripInlinePii(input.text);
  const defaultElectionDate = extractBallotElectionDate(piiFree.slice(0, 1_200));
  const county =
    input.source.name !== undefined && input.source.name.trim() !== ''
      ? words(input.source.name).slice(0, 160)
      : null;
  const geoid =
    input.source.geoid !== undefined && /^\d{5}$/u.test(input.source.geoid)
      ? input.source.geoid
      : null;
  const unitKey =
    input.source.unitKey !== undefined && /^census:\d{6}$/u.test(input.source.unitKey)
      ? input.source.unitKey
      : null;

  const lines = piiFree
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line.length >= 4);

  const records: DiscoveredBallotMeasureRecord[] = [];
  const seen = new Set<string>();
  let droppedPii = stripped > 0 ? 1 : 0;
  let skippedConditioned = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (CONDITIONED_VOTE_MEASURE_RE.test(line)) {
      skippedConditioned += 1;
      continue;
    }

    const match = MEASURE_LINE_RE.exec(line);
    if (match?.[1] === undefined) continue;
    if (!MEASURE_ID_VALID_RE.test(match[1])) continue;

    const measureNumber = normalizeMeasureNumber(match[1]);
    let rawTitle = words(match[2] ?? '');

    // If the measure heading has no inline title, look at the immediately following line.
    if (rawTitle.length < 4 && i + 1 < lines.length) {
      const nextLine = lines[i + 1] ?? '';
      if (
        nextLine.length >= 4 &&
        !MEASURE_LINE_RE.test(nextLine) &&
        !CONDITIONED_VOTE_MEASURE_RE.test(nextLine)
      ) {
        rawTitle = nextLine;
      }
    }

    if (rawTitle.length < 4) continue;
    if (CONDITIONED_VOTE_MEASURE_RE.test(rawTitle)) {
      skippedConditioned += 1;
      continue;
    }

    const titleStripped = stripInlinePii(rawTitle);
    if (titleStripped.stripped > 0) droppedPii += 1;
    const cleanTitle = words(titleStripped.cleaned).slice(0, 280);
    if (
      cleanTitle.length < 3 ||
      looksPersonal(cleanTitle) ||
      containsAnyPii(cleanTitle) ||
      looksPersonal(measureNumber)
    ) {
      droppedPii += 1;
      continue;
    }

    const electionDate = extractBallotElectionDate(`${line} ${cleanTitle}`) ?? defaultElectionDate;
    const dedupeKey = `${measureNumber.toLowerCase()}|${electionDate ?? ''}|${input.source.url}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const parsed = DiscoveredBallotMeasureRecordSchema.safeParse({
      state: input.source.state,
      county,
      geoid,
      unitKey,
      measureNumber,
      title: cleanTitle,
      electionDate,
      sourceUrl: input.source.url,
      format: input.source.format,
      readOn: input.readOn,
    });
    if (parsed.success) {
      records.push(parsed.data);
    }
  }

  return { records, droppedPii, skippedConditioned };
}

/** Extracts zero-PII ballot measure records from a fetched official HTML page. */
export function parseDiscoveredBallotMeasuresHtml(input: {
  readonly html: string;
  readonly source: Pick<
    DiscoveredBallotMeasureSource,
    'state' | 'url' | 'format' | 'geoid' | 'unitKey' | 'name'
  >;
  readonly readOn: string;
}): DiscoveredBallotMeasureExtractResult {
  const text = extractHtmlText(input.html);
  return parseDiscoveredBallotMeasuresText({
    text,
    source: { ...input.source, format: 'html' },
    readOn: input.readOn,
  });
}

/** Extracts zero-PII ballot measure records from a fetched official text-layer PDF. */
export async function parseDiscoveredBallotMeasuresPdfBytes(input: {
  readonly bytes: Uint8Array;
  readonly source: Pick<
    DiscoveredBallotMeasureSource,
    'state' | 'url' | 'format' | 'geoid' | 'unitKey' | 'name'
  >;
  readonly readOn: string;
}): Promise<DiscoveredBallotMeasureExtractResult> {
  try {
    const pdf = await extractPdfText(input.bytes);
    if (!pdf.hasTextLayer) {
      return { records: [], droppedPii: 0, skippedConditioned: 0 };
    }
    return parseDiscoveredBallotMeasuresText({
      text: pdf.text,
      source: { ...input.source, format: 'pdf' },
      readOn: input.readOn,
    });
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { records: [], droppedPii: 0, skippedConditioned: 0 };
    }
    throw error;
  }
}

/**
 * Merges tonight's rotated ballot-measure slice onto prior stored records by `sourceUrl`,
 * preserving measures from unvisited URLs across nights.
 */
export function mergeDiscoveredBallotMeasures(
  prior: readonly DiscoveredBallotMeasureRecord[],
  fresh: readonly DiscoveredBallotMeasureRecord[],
  visitedUrls?: ReadonlySet<string>,
): readonly DiscoveredBallotMeasureRecord[] {
  const replaced = new Set<string>(visitedUrls ?? []);
  for (const row of fresh) {
    replaced.add(row.sourceUrl);
  }
  const merged: DiscoveredBallotMeasureRecord[] = [];
  for (const row of prior) {
    if (replaced.has(row.sourceUrl)) continue;
    merged.push(row);
  }
  for (const row of fresh) {
    merged.push(row);
  }
  return merged.sort(
    (a, b) =>
      a.sourceUrl.localeCompare(b.sourceUrl) ||
      a.measureNumber.localeCompare(b.measureNumber) ||
      (a.electionDate ?? '').localeCompare(b.electionDate ?? ''),
  );
}

/** Bucket key for persisted zero-PII ballot measures for `state`. */
export function discoveredBallotMeasuresBucketKey(state: string): string {
  return `${DISCOVERED_MEASURES_BUCKET_PREFIX}/${state.trim().toUpperCase()}.json`;
}

/** Reads previously stored zero-PII ballot measures for `state` from `ctx.bucket`. */
export async function readStoredDiscoveredBallotMeasures(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
): Promise<readonly DiscoveredBallotMeasureRecord[]> {
  const parsed = await ctx.bucket.getJson(
    discoveredBallotMeasuresBucketKey(state),
    StoredDiscoveredBallotMeasuresSchema,
  );
  return parsed?.records ?? [];
}

/**
 * Fetches and indexes tonight's rotating slice of official `county_ballot_measures` HTML and PDF
 * pages for `state` (default 20 URLs), respecting robots/403/429 per-host stops, byte caps, and
 * incremental multi-night merging.
 */
export async function fetchDiscoveredBallotMeasuresForState(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly sources?: readonly DiscoveredBallotMeasureSource[];
    readonly baseDataDir?: string;
  } = {},
): Promise<{
  readonly records: readonly DiscoveredBallotMeasureRecord[];
  readonly mergedTotal: number;
  readonly attempted: number;
  readonly pdfsRead: number;
  readonly htmlRead: number;
  readonly refusedHosts: number;
}> {
  const upper = StateCodeSchema.parse(state.trim().toUpperCase());
  const targets = selectDiscoveredBallotMeasureTargets(upper, {
    today: ctx.today,
    ...(opts.maxUrls !== undefined ? { maxUrls: opts.maxUrls } : {}),
    ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
    ...(opts.sources !== undefined ? { sources: opts.sources } : {}),
    ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
  });

  const freshRecords: DiscoveredBallotMeasureRecord[] = [];
  const visitedSuccessUrls = new Set<string>();
  const refusedHosts = new Set<string>();
  let attempted = 0;
  let pdfsRead = 0;
  let htmlRead = 0;

  for (const target of targets) {
    if (refusedHosts.has(target.host)) continue;
    attempted += 1;
    const fetched = await ctx.fetcher.fetch({
      url: target.url,
      class: 'crawl',
      method: 'GET',
      state: target.state,
      maxBytes: target.isPdf ? PDF_MAX_BYTES : HTML_MAX_BYTES,
    });
    if (fetched.kind === 'disallowed') {
      refusedHosts.add(target.host);
      continue;
    }
    if (fetched.kind === 'error') {
      if (fetched.status === 403 || fetched.status === 429) {
        refusedHosts.add(target.host);
      }
      continue;
    }
    if (fetched.kind !== 'ok') continue;
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) continue;

    const media = (fetched.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    let extracted: DiscoveredBallotMeasureExtractResult;
    if (target.isPdf || media === 'application/pdf') {
      pdfsRead += 1;
      extracted = await parseDiscoveredBallotMeasuresPdfBytes({
        bytes,
        source: target,
        readOn: ctx.today,
      });
    } else if (media === '' || media === 'text/html' || media === 'application/xhtml+xml') {
      htmlRead += 1;
      extracted = parseDiscoveredBallotMeasuresHtml({
        html: new TextDecoder('utf-8').decode(bytes),
        source: target,
        readOn: ctx.today,
      });
    } else if (media === 'text/plain') {
      htmlRead += 1;
      extracted = parseDiscoveredBallotMeasuresText({
        text: new TextDecoder('utf-8').decode(bytes),
        source: target,
        readOn: ctx.today,
      });
    } else {
      continue;
    }

    visitedSuccessUrls.add(target.url);
    for (const rec of extracted.records) {
      freshRecords.push(rec);
    }
  }

  const prior = await readStoredDiscoveredBallotMeasures(ctx, upper);
  const merged = mergeDiscoveredBallotMeasures(prior, freshRecords, visitedSuccessUrls);

  if (!ctx.bucket.dryRun && (freshRecords.length > 0 || visitedSuccessUrls.size > 0)) {
    await ctx.bucket.putJson(
      discoveredBallotMeasuresBucketKey(upper),
      StoredDiscoveredBallotMeasuresSchema.parse({
        version: 1,
        state: upper,
        updatedOn: ctx.today,
        records: [...merged],
      }),
      StoredDiscoveredBallotMeasuresSchema,
    );
  }

  return {
    records: freshRecords,
    mergedTotal: merged.length,
    attempted,
    pdfsRead,
    htmlRead,
    refusedHosts: refusedHosts.size,
  };
}
