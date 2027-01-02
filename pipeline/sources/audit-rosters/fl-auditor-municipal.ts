// Florida Auditor General municipal state-filed audit roster adapter (`fl-auditor-municipal`).
// Reads the 409-municipality index at `https://flauditor.gov/pages/municipalities_efiles.html`,
// selects the newest annual financial audit report (FY 2025 or newer) from each municipality's
// e-file page, scans only the first 20 pages via `officer-page-extract.ts`, sets baseline `asOf`
// to the September 30 fiscal year end (so 2026 election winners and county rosters beat it on
// freshness), rejects staff-only officer pages, and strips all PII in memory.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { loadFlCityVoteDays, type FlCityVoteDaysFile } from '../fl-local-election-calendar.ts';
import {
  cleanRows,
  countsOf,
  failureOf,
  readFailure,
  selectRotatingSlice,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from '../state-local-rosters/types.ts';
import {
  containsAnyPii,
  extractOfficersFromPdfBytes,
  extractOfficersFromPdfPages,
  stripInlinePii,
  type AuditOfficerExtractOptions,
  type AuditOfficerExtractionResult,
} from './officer-page-extract.ts';

export const SOURCE_IDS = ['fl-auditor-municipal'] as const;

export const FL_AUDITOR_MUNICIPAL_KEY = 'fl-auditor-municipal';
export const FL_AUDITOR_MUNICIPAL_INDEX_URL =
  'https://flauditor.gov/pages/municipalities_efiles.html';

export const FL_AUDITOR_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Auditor General Municipal Financial Audit E-Files',
  publisher: 'Florida Auditor General',
  url: FL_AUDITOR_MUNICIPAL_INDEX_URL,
  hosts: ['flauditor.gov', 'www.flauditor.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads the Florida Auditor General municipal e-file index, selects the newest FY 2025+ annual financial audit report per municipality, scans only the first 20 pages for elected municipal governing-body officials with a September 30 fiscal-year-end asOf baseline, rejects staff-only officer pages, and strips all personal contact data in memory.',
};

const ALLOWED_FL_AUDITOR_HOSTS: ReadonlySet<string> = new Set([
  'flauditor.gov',
  'www.flauditor.gov',
]);

const MAX_HTML_BYTES = 4_000_000;
const MAX_PDF_BYTES = 30_000_000;
const FL_AUDIT_MAX_PAGES = 20;
const DEFAULT_MIN_FISCAL_YEAR = 2025;

/** Default nightly rotating slice of Florida municipalities read from the Auditor General index. */
export const DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES = 40;

export type FlMunicipalityIndexEntry = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly efileUrl: string;
};

export type FlCityAuditReport = {
  readonly title: string;
  readonly fiscalYear: number;
  readonly fyEndDate: string;
  readonly pdfUrl: string;
  readonly isAnnualFinancialAudit: boolean;
};

export type FlCityEfilePageResult = {
  readonly selected: FlCityAuditReport | null;
  readonly reports: readonly FlCityAuditReport[];
  readonly skippedBelowMinFy: boolean;
};

function resolveAllowedFlUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (
    trimmed === '' ||
    trimmed.startsWith('#') ||
    /^(?:mailto:|javascript:|tel:)/iu.test(trimmed)
  ) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') {
      resolved.protocol = 'https:';
    }
    if (
      resolved.protocol !== 'https:' ||
      !ALLOWED_FL_AUDITOR_HOSTS.has(resolved.hostname.toLowerCase())
    ) {
      return null;
    }
    resolved.hash = '';
    return resolved.href;
  } catch {
    return null;
  }
}

function isAllowedFlAuditorUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' && ALLOWED_FL_AUDITOR_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

const INVERTED_FL_UNIT_RE = /^(.+?),\s*(?:the\s+)?(city|town|village)\s+of$/iu;

function classifyFlUnit(rawLabel: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
} {
  const cleaned = words(rawLabel).replace(/\s*[-–—]\s*$/, '');
  const inverted = INVERTED_FL_UNIT_RE.exec(cleaned);
  if (inverted?.[1] !== undefined && inverted[2] !== undefined) {
    const kind = inverted[2].toLowerCase() as 'city' | 'town' | 'village';
    return { unitName: inverted[1].trim(), unitKind: kind };
  }
  if (/^city\s+of\s+/iu.test(cleaned)) {
    return { unitName: cleaned.replace(/^city\s+of\s+/iu, '').trim(), unitKind: 'city' };
  }
  if (/^town\s+of\s+/iu.test(cleaned)) {
    return { unitName: cleaned.replace(/^town\s+of\s+/iu, '').trim(), unitKind: 'town' };
  }
  if (/^village\s+of\s+/iu.test(cleaned)) {
    return { unitName: cleaned.replace(/^village\s+of\s+/iu, '').trim(), unitKind: 'village' };
  }
  if (
    /\bcity$/iu.test(cleaned) &&
    !/\b(?:bay|beach|lake|park|port|springs)\s+city$/iu.test(cleaned)
  ) {
    return { unitName: cleaned, unitKind: 'city' };
  }
  if (/\btown$/iu.test(cleaned)) {
    return { unitName: cleaned, unitKind: 'town' };
  }
  if (/\bvillage$/iu.test(cleaned)) {
    return { unitName: cleaned, unitKind: 'village' };
  }
  return { unitName: cleaned, unitKind: 'municipality' };
}

function normalizeFlPlaceLookupKey(raw: string): string {
  const trimmed = words(raw);
  const inverted = INVERTED_FL_UNIT_RE.exec(trimmed);
  const base =
    inverted?.[1] !== undefined
      ? inverted[1].trim()
      : trimmed
          .replace(/^(?:the\s+)?(?:city|town|village)\s+of\s+/iu, '')
          .replace(/\s+(?:city|town|village)$/iu, '')
          .trim();
  return base
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[^a-z0-9]/gu, '');
}

function normalizeFlCountyLookupKey(raw: string | null): string {
  if (raw === null) return '';
  return words(raw)
    .replace(/\s+county$/iu, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/[^a-z0-9]/gu, '');
}

type FlCityVoteDayEntry = FlCityVoteDaysFile['cities'][number];

/**
 * Builds a `resolveLastElectionDate` callback from `data/fl-city-vote-days.yaml` entries.
 * Returns the city's verified `last_vote_date` when uniquely matched and not held runoff-only;
 * returns `null` otherwise so undated FY audit rows are held rather than passing a stale default.
 */
export function buildFlCityVoteDayResolver(
  cities: readonly FlCityVoteDayEntry[],
): (entry: FlMunicipalityIndexEntry) => string | null {
  const byName = new Map<string, FlCityVoteDayEntry[]>();
  for (const city of cities) {
    const key = normalizeFlPlaceLookupKey(city.name);
    if (key === '') continue;
    const list = byName.get(key) ?? [];
    list.push(city);
    byName.set(key, list);
  }
  return (entry: FlMunicipalityIndexEntry): string | null => {
    const candidates = byName.get(normalizeFlPlaceLookupKey(entry.unitName));
    if (candidates === undefined || candidates.length === 0) return null;
    let matched: FlCityVoteDayEntry | undefined;
    if (candidates.length === 1) {
      matched = candidates[0];
    } else if (entry.county !== null) {
      const wantCounty = normalizeFlCountyLookupKey(entry.county);
      const countyMatches = candidates.filter(
        (c) => normalizeFlCountyLookupKey(c.county) === wantCounty,
      );
      if (countyMatches.length === 1) matched = countyMatches[0];
    }
    if (matched === undefined || matched.held_runoff_only) return null;
    return matched.last_vote_date ?? null;
  };
}

let cachedFlVoteDayResolver: Promise<(entry: FlMunicipalityIndexEntry) => string | null> | null =
  null;

/** Loads `data/fl-city-vote-days.yaml` (cached per process) into a municipal vote-date resolver. */
export function loadFlAuditorLastElectionDateResolver(): Promise<
  (entry: FlMunicipalityIndexEntry) => string | null
> {
  cachedFlVoteDayResolver ??= loadFlCityVoteDays()
    .then((file) => buildFlCityVoteDayResolver(file.cities))
    .catch(() => () => null);
  return cachedFlVoteDayResolver;
}

const NON_MUNICIPALITY_NAV_RE =
  /^(?:home|about|contact(?:\s+us)?|search|site\s*map|reports?|municipalities|counties|school\s+districts|special\s+districts|back\s+to\s+top|privacy|accessibility|disclaimer|employment|careers|links?|help|faq|skip\s+to\b|audit\s+reports?|e-?files?)$/iu;

const NON_MUNICIPALITY_PATH_RE =
  /\/(?:index|default|home|contact|about|search|sitemap|counties_efiles|schools_efiles|specialdistricts_efiles|municipalities_efiles)\.html?$/iu;

/**
 * Parses the Florida Auditor General 409-municipality index HTML
 * (`https://flauditor.gov/pages/municipalities_efiles.html`), keeping strictly `flauditor.gov` /
 * `www.flauditor.gov` URLs and stripping any inline PII in memory.
 */
export function parseFlMunicipalIndexHtml(
  html: string,
  baseUrl: string = FL_AUDITOR_MUNICIPAL_INDEX_URL,
): readonly FlMunicipalityIndexEntry[] {
  const $ = load(html);
  $('script, style, noscript, header, nav, footer').remove();

  const entries: FlMunicipalityIndexEntry[] = [];
  const seenUrls = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const resolved = resolveAllowedFlUrl(href, baseUrl);
    if (resolved === null || seenUrls.has(resolved)) return;
    if (NON_MUNICIPALITY_PATH_RE.test(new URL(resolved).pathname)) return;
    if (/\.(?:css|js|png|jpe?g|gif|svg|ico|xml)$/iu.test(resolved)) return;

    const rawText = stripInlinePii(words($(el).text())).cleaned;
    if (rawText === '' || rawText.length < 2 || rawText.length > 90) return;
    if (NON_MUNICIPALITY_NAV_RE.test(rawText) || containsAnyPii(rawText)) return;

    const { unitName, unitKind } = classifyFlUnit(rawText);
    if (unitName === '' || containsAnyPii(unitName)) return;

    // Optional county column in an adjacent table cell
    let county: string | null = null;
    const rowCells = $(el).closest('tr').find('td');
    if (rowCells.length >= 2) {
      const siblingText = stripInlinePii(words(rowCells.eq(1).text())).cleaned;
      if (
        siblingText !== '' &&
        siblingText.toLowerCase() !== rawText.toLowerCase() &&
        !/\d/u.test(siblingText) &&
        !containsAnyPii(siblingText) &&
        siblingText.length <= 45
      ) {
        county = siblingText.replace(/\s+county$/iu, '').trim();
      }
    }

    seenUrls.add(resolved);
    entries.push({
      unitName,
      unitKind,
      county,
      efileUrl: resolved,
    });
  });

  return entries;
}

const NON_ANNUAL_AUDIT_RE =
  /\b(?:management\s+letter\s+only|corrective\s+action|response\s+letter|impact\s+fee|cra\s+audit|community\s+redevelopment\s+agency|pension\s+plan|retirement\s+system|housing\s+authority|utility\s+system\s+only)\b/iu;

const ANNUAL_AUDIT_CUE_RE =
  /\b(?:annual\s+financial|financial\s+audit|audit\s+report|afr|acfr|cafr|financial\s+statements?)\b/iu;

function extractFiscalYearFromReport(text: string, pdfUrl: string): number | null {
  const combined = `${text} ${pdfUrl}`;
  const fyExplicit =
    /\b(?:fy|fiscal\s+year(?:\s+ended)?)\s*[-–—:/]?\s*(?:20)?(\d{2})\b|\b(?:for\s+the\s+(?:fiscal\s+)?year\s+ended\s+(?:september|sep\.?)\s+30,?\s+)(20\d{2})\b/iu.exec(
      combined,
    );
  if (fyExplicit !== null) {
    const raw = fyExplicit[2] ?? fyExplicit[1];
    if (raw !== undefined) {
      const year = raw.length === 2 ? 2000 + Number.parseInt(raw, 10) : Number.parseInt(raw, 10);
      if (year >= 2000 && year <= 2100) return year;
    }
  }

  // Match 4-digit year in text or PDF filename (e.g. `2025-123.pdf`, `2025_city_audit.pdf`)
  const years = [...combined.matchAll(/\b(20\d{2})\b/gu)]
    .map((m) => Number.parseInt(m[1] ?? '', 10))
    .filter((y) => y >= 2000 && y <= 2100);
  if (years.length === 0) return null;
  // Prefer the year appearing in link text before falling back to URL path
  const textYears = [...text.matchAll(/\b(20\d{2})\b/gu)]
    .map((m) => Number.parseInt(m[1] ?? '', 10))
    .filter((y) => y >= 2000 && y <= 2100);
  if (textYears.length > 0) return Math.max(...textYears);
  return Math.max(...years);
}

/**
 * Parses a single Florida municipality's e-file page HTML on `flauditor.gov`, selecting the newest
 * annual financial audit report (FY 2025 or newer by default). Cities with no FY 2025+ report
 * return `selected: null` and `skippedBelowMinFy: true`.
 */
export function parseFlCityEfilePageHtml(
  html: string,
  baseUrl: string = FL_AUDITOR_MUNICIPAL_INDEX_URL,
  minFiscalYear: number = DEFAULT_MIN_FISCAL_YEAR,
): FlCityEfilePageResult {
  const $ = load(html);
  $('script, style, noscript').remove();

  const reports: FlCityAuditReport[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const pdfUrl = resolveAllowedFlUrl(href, baseUrl);
    if (pdfUrl === null || seen.has(pdfUrl)) return;
    if (!/\.pdf(?:$|\?)/iu.test(pdfUrl)) return;

    const linkText = stripInlinePii(words($(el).text())).cleaned;
    const rowContext = stripInlinePii(words($(el).closest('tr, li, p, div').text())).cleaned;
    const title = linkText !== '' ? linkText : rowContext.slice(0, 120);
    const context = `${linkText} ${rowContext}`;

    const fiscalYear = extractFiscalYearFromReport(context, pdfUrl);
    if (fiscalYear === null) return;

    const isAnnualFinancialAudit =
      !NON_ANNUAL_AUDIT_RE.test(context) &&
      (ANNUAL_AUDIT_CUE_RE.test(context) || /\b20\d{2}\b/u.test(context));

    seen.add(pdfUrl);
    reports.push({
      title,
      fiscalYear,
      fyEndDate: `${String(fiscalYear)}-09-30`,
      pdfUrl,
      isAnnualFinancialAudit,
    });
  });

  const sorted = [...reports].sort((a, b) => {
    if (a.isAnnualFinancialAudit !== b.isAnnualFinancialAudit) {
      return a.isAnnualFinancialAudit ? -1 : 1;
    }
    return b.fiscalYear - a.fiscalYear;
  });

  const eligible = sorted.filter((r) => r.isAnnualFinancialAudit && r.fiscalYear >= minFiscalYear);
  const selected = eligible[0] ?? null;

  return {
    selected,
    reports: sorted,
    skippedBelowMinFy: selected === null && sorted.length > 0,
  };
}

/**
 * Elected municipal governing-body titles in Florida. Staff roles that are appointed in Florida
 * municipalities (City Manager, Finance Director, City Attorney, City Clerk, City Auditor) are
 * strictly excluded so staff-only officer pages (e.g., Sarasota) are rejected.
 */
const FL_ELECTED_GOVERNING_TITLE_RE =
  /\b(?:mayor|vice\s+mayor|deputy\s+mayor|mayor\s+pro\s+tem(?:pore)?|commissioner|council\s*member|councilmember|councilman|councilwoman|councilor|councillor|alderman|alderwoman|alderperson|trustee|council\s+president|council\s+vice\s+president|board\s+member)\b/iu;

const FL_APPOINTED_MUNICIPAL_STAFF_RE =
  /\b(?:city\s+manager|town\s+manager|village\s+manager|city\s+attorney|town\s+attorney|village\s+attorney|finance\s+director|director\s+of\s+finance|chief\s+financial\s+officer|cfo|city\s+clerk|town\s+clerk|village\s+clerk|city\s+auditor|city\s+treasurer|town\s+treasurer|village\s+treasurer|comptroller|controller|police\s+chief|fire\s+chief|public\s+works|human\s+resources|assistant\s+city\s+manager|deputy\s+city\s+manager)\b/iu;

export type ExtractFlAuditCityOfficialsOptions = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county?: string | null;
  readonly fiscalYear: number;
  readonly sourceUrl: string;
  readonly today: string;
  /** Most recent municipal election date (`YYYY-MM-DD`), or null if unknown. */
  readonly lastElectionDate?: string | null;
  /** Baseline fiscal-year-end `asOf` override; defaults strictly to `${fiscalYear}-09-30`. */
  readonly asOfDate?: string | null;
  /** Optional page limit clamped to at most 20 pages. */
  readonly maxPages?: number;
  /** Optional injected PDF extractor (for unit testing without spawning PDF parsing). */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
  /** Optional pre-extracted pages (for direct unit testing). */
  readonly pages?: readonly string[];
};

export type FlAuditExtractionResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOfDate: string;
  readonly pagesScanned: number;
  readonly rejectedStaffOnly: boolean;
  readonly rejectedReason: string | null;
  readonly droppedPiiCount: number;
  readonly piiTokensStripped: number;
};

/**
 * Extracts elected Florida municipal officials from the first 20 pages of a state-filed annual
 * financial audit PDF. Sets baseline `asOf` to the September 30 fiscal year end (`YYYY-09-30`),
 * rejects staff-only officer pages (listing only City Manager, Finance Director, City Attorney,
 * City Clerk, etc. without elected Mayor/Commissioners/Councilmembers), and strips all PII in
 * memory.
 */
export async function extractFlAuditCityOfficials(
  pdfBytes: Uint8Array,
  opts: ExtractFlAuditCityOfficialsOptions,
): Promise<FlAuditExtractionResult> {
  const baselineAsOf = opts.asOfDate ?? `${String(opts.fiscalYear)}-09-30`;
  const clampedMaxPages = Math.max(
    1,
    Math.min(opts.maxPages ?? FL_AUDIT_MAX_PAGES, FL_AUDIT_MAX_PAGES),
  );

  // Default lastElectionDate to the start of the fiscal year when caller omits it so FY 2025
  // baseline rosters (`asOf = 2025-09-30`) pass extraction while still losing on freshness to any
  // 2026 election winner or county roster (`2026-* > 2025-09-30`). When caller supplies an
  // explicit 2026 lastElectionDate, rows without future `termEnd` are dropped as stale.
  const effectiveLastElection =
    opts.lastElectionDate !== undefined
      ? opts.lastElectionDate
      : `${String(opts.fiscalYear - 1)}-11-05`;

  const extractOptions: AuditOfficerExtractOptions = {
    directory: FL_AUDITOR_MUNICIPAL_KEY,
    unit: {
      state: 'FL',
      name: opts.unitName,
      kind: opts.unitKind,
      county: opts.county ?? null,
    },
    sourceUrl: opts.sourceUrl,
    today: opts.today,
    asOfDate: baselineAsOf,
    lastElectionDate: effectiveLastElection,
    maxPages: clampedMaxPages,
  };

  let rawResult: AuditOfficerExtractionResult;
  if (opts.pages !== undefined) {
    rawResult = extractOfficersFromPdfPages(opts.pages.slice(0, clampedMaxPages), extractOptions);
  } else {
    const extractPdf = opts.extractPdf ?? extractOfficersFromPdfBytes;
    rawResult = await extractPdf(pdfBytes, extractOptions);
  }

  // Enforce Florida elected governing-body filter: drop appointed municipal staff (e.g. City
  // Clerk, City Auditor, Finance Director, City Manager, City Attorney) and reject staff-only
  // officer pages outright.
  const electedRows: DirectoryRow[] = [];
  let droppedStaffTitles = 0;
  for (const row of rawResult.rows) {
    const title = row.officeTitle ?? '';
    if (FL_APPOINTED_MUNICIPAL_STAFF_RE.test(title) || !FL_ELECTED_GOVERNING_TITLE_RE.test(title)) {
      droppedStaffTitles += 1;
      continue;
    }
    electedRows.push({
      ...row,
      asOf: baselineAsOf,
    });
  }

  const cleaned = cleanRows(electedRows);
  const droppedPiiCount = rawResult.droppedPiiCount + cleaned.droppedContact;

  if (cleaned.rows.length === 0) {
    const isStaffOnly =
      droppedStaffTitles > 0 ||
      (rawResult.droppedAppointedRows > 0 && rawResult.matchedPages.length > 0);
    return {
      rows: [],
      asOfDate: baselineAsOf,
      pagesScanned: Math.min(rawResult.pagesScanned, clampedMaxPages),
      rejectedStaffOnly: isStaffOnly,
      rejectedReason: isStaffOnly ? 'staff_only_officer_page' : rawResult.rejectedReason,
      droppedPiiCount,
      piiTokensStripped: rawResult.piiTokensStripped,
    };
  }

  return {
    rows: cleaned.rows,
    asOfDate: baselineAsOf,
    pagesScanned: Math.min(rawResult.pagesScanned, clampedMaxPages),
    rejectedStaffOnly: false,
    rejectedReason: null,
    droppedPiiCount,
    piiTokensStripped: rawResult.piiTokensStripped,
  };
}

export type FlAuditorMunicipalMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | {
      readonly source_url: string;
      readonly unit_name: string;
      readonly unit_kind?: DirectoryUnitKind | null | undefined;
      readonly unit_county?: string | null | undefined;
    };

function flAuditorRowKey(row: FlAuditorMunicipalMergeRow): string {
  const name = 'unit' in row ? row.unit.name : row.unit_name;
  const county = 'unit' in row ? (row.unit.county ?? '') : (row.unit_county ?? '');
  const normName = normalizeFlPlaceLookupKey(name);
  const normCounty = normalizeFlCountyLookupKey(county || null);
  if (normName !== '') {
    return normCounty !== '' ? `muni:${normName}|${normCounty}` : `muni:${normName}`;
  }
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  return `url:${url.trim().toLowerCase()}`;
}

/**
 * Merges freshly fetched Florida Auditor General municipal audit slice rows into previously
 * stored rows: replaces only municipalities present in `freshRows` and preserves all stored rows
 * for unvisited municipalities across nightly rotating slices.
 */
export function mergeFlAuditorMunicipalRows<T extends FlAuditorMunicipalMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedKeys ?? []);
  for (const row of freshRows) {
    replaced.add(flAuditorRowKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(flAuditorRowKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type ReadFlAuditorMunicipalOptions = {
  /** Minimum fiscal year required to process a municipality's audit (default `2025`). */
  readonly minFiscalYear?: number;
  /** Optional cap on municipalities fetched in a single run. */
  readonly maxMunicipalities?: number;
  /** When true, selects a deterministic daily rotating slice of `maxMunicipalities` (default 40). */
  readonly rotateByDay?: boolean;
  /** Optional previously stored rows to merge with tonight's slice so unvisited cities stay intact. */
  readonly priorRows?: readonly DirectoryRow[];
  /** Resolves the most recent municipal election date (`YYYY-MM-DD`) for a Florida municipality. */
  readonly resolveLastElectionDate?: (entry: FlMunicipalityIndexEntry) => string | null;
  /** Optional custom PDF extractor for unit testing. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
};

/**
 * Fetches the Florida Auditor General municipal e-file index, visits each city's e-file page to
 * pick the newest FY 2025+ annual financial audit report, scans only the first 20 pages, rejects
 * staff-only officer pages, and returns contact-free `DirectoryRow` records with FY-end `asOf`.
 */
export async function readFlAuditorMunicipal(
  ctx: RunContext,
  opts: ReadFlAuditorMunicipalOptions = {},
): Promise<DirectoryRead> {
  const directory = FL_AUDITOR_MUNICIPAL_KEY;
  const minFiscalYear = opts.minFiscalYear ?? DEFAULT_MIN_FISCAL_YEAR;

  const indexRes = await ctx.fetcher.fetch({
    url: FL_AUDITOR_MUNICIPAL_INDEX_URL,
    class: 'adapter',
    state: 'FL',
    maxBytes: MAX_HTML_BYTES,
    followRedirect: isAllowedFlAuditorUrl,
  });

  if (indexRes.kind === 'not_modified') {
    return { kind: 'fetch_error', directory, url: FL_AUDITOR_MUNICIPAL_INDEX_URL };
  }
  if (indexRes.kind !== 'ok') {
    return readFailure(directory, failureOf(FL_AUDITOR_MUNICIPAL_INDEX_URL, indexRes));
  }
  const indexBytes = await ctx.bucket.getBytes(indexRes.cacheKey);
  if (indexBytes === null) {
    return { kind: 'fetch_error', directory, url: FL_AUDITOR_MUNICIPAL_INDEX_URL };
  }

  const municipalities = parseFlMunicipalIndexHtml(
    Buffer.from(indexBytes).toString('utf8'),
    FL_AUDITOR_MUNICIPAL_INDEX_URL,
  );
  if (municipalities.length === 0) {
    return { kind: 'format', directory, url: FL_AUDITOR_MUNICIPAL_INDEX_URL };
  }

  const limit =
    opts.maxMunicipalities ??
    (opts.rotateByDay === true ? DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES : municipalities.length);
  const targets =
    opts.rotateByDay === true
      ? selectRotatingSlice(municipalities, limit, ctx.today)
      : municipalities.slice(0, Math.max(0, limit));

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 1;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedFlAuditorUrl(entry.efileUrl)) {
      failed.push(entry.efileUrl);
      continue;
    }

    const cityRes = await ctx.fetcher.fetch({
      url: entry.efileUrl,
      class: 'adapter',
      state: 'FL',
      maxBytes: MAX_HTML_BYTES,
      followRedirect: isAllowedFlAuditorUrl,
    });
    if (cityRes.kind === 'not_modified') {
      failed.push(entry.efileUrl);
      continue;
    }
    if (cityRes.kind !== 'ok') {
      const failure = failureOf(entry.efileUrl, cityRes);
      if (failure.kind === 'refused') refused.push(entry.efileUrl);
      else failed.push(entry.efileUrl);
      continue;
    }

    const cityBytes = await ctx.bucket.getBytes(cityRes.cacheKey);
    if (cityBytes === null) {
      failed.push(entry.efileUrl);
      continue;
    }
    documents += 1;

    const efilePage = parseFlCityEfilePageHtml(
      Buffer.from(cityBytes).toString('utf8'),
      entry.efileUrl,
      minFiscalYear,
    );
    if (efilePage.selected === null) {
      continue;
    }

    const report = efilePage.selected;
    if (!isAllowedFlAuditorUrl(report.pdfUrl)) {
      failed.push(report.pdfUrl);
      continue;
    }

    const pdfRes = await ctx.fetcher.fetch({
      url: report.pdfUrl,
      class: 'adapter',
      state: 'FL',
      maxBytes: MAX_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedFlAuditorUrl,
    });
    if (pdfRes.kind === 'not_modified') {
      failed.push(report.pdfUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      const failure = failureOf(report.pdfUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(report.pdfUrl);
      else failed.push(report.pdfUrl);
      continue;
    }

    const pdfBytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (pdfBytes === null) {
      failed.push(report.pdfUrl);
      continue;
    }
    documents += 1;

    const lastElectionDate =
      opts.resolveLastElectionDate !== undefined ? opts.resolveLastElectionDate(entry) : undefined;

    const extracted = await extractFlAuditCityOfficials(pdfBytes, {
      unitName: entry.unitName,
      unitKind: entry.unitKind,
      county: entry.county,
      fiscalYear: report.fiscalYear,
      sourceUrl: report.pdfUrl,
      today: ctx.today,
      ...(lastElectionDate !== undefined ? { lastElectionDate } : {}),
      ...(opts.extractPdf !== undefined ? { extractPdf: opts.extractPdf } : {}),
    });

    droppedPii += extracted.droppedPiiCount;
    if (extracted.rejectedStaffOnly) {
      unreadLines.push(`Rejected staff-only audit officer page: ${entry.unitName}`);
      continue;
    }
    rows.push(...extracted.rows);
  }

  const mergedRows =
    opts.priorRows !== undefined && opts.priorRows.length > 0
      ? mergeFlAuditorMunicipalRows(opts.priorRows, rows)
      : rows;
  const cleaned = cleanRows(mergedRows);
  droppedPii += cleaned.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedPii, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
