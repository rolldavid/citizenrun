// Nebraska Auditor of Public Accounts village audit waiver roster adapter (plus legacy SID audit
// helpers kept unwired for public offices).
// Queries `https://www.nebraska.gov/auditor/reports/index.cgi` (`POST type=audit, csv=0`) for:
// 1. Cities and Villages (audit waivers): watches the weekly index without filtering on "Waiver"
//    alone (new waiver requests initially appear as "Audit"), detects waiver PDFs by their Page 1
//    `VILLAGE AUDIT WAIVER REQUEST FORM` header, and seats village board members strictly from
//    minutes after the first December meeting following the general election (Neb. Rev. Stat. 17-202).
// 2. Sanitary and Improvement Districts (SIDs): under Neb. Rev. Stat. 31-735(2)(b), SID trustees
//    are elected only by property owners (three by resident property owners, two by all owners of
//    real estate) rather than the general electorate, so `readNeSidAudits` MUST NOT be wired to any
//    public-office roster caller.
// All preparer, CPA, clerk, phone, email, and street address data are stripped immediately in memory.
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnit,
  type HolderName,
} from '../state-local-rosters/types.ts';
import {
  checkOfficerFreshness,
  containsAnyPii,
  extractAsOfDateFromText,
  isAppointedBoardText,
  isAppointedOrStaffTitle,
  normalizeAuditDate,
  stripInlinePii,
} from './officer-page-extract.ts';

export const SOURCE_IDS = ['ne-auditor-reports'] as const;

export const NE_AUDITOR_SID_KEY = 'ne-auditor-sid-trustees';
export const NE_AUDITOR_VILLAGE_WAIVER_KEY = 'ne-auditor-village-waivers';
export const NE_AUDITOR_INDEX_URL = 'https://www.nebraska.gov/auditor/reports/index.cgi';
export const NE_AUDITOR_BASE_URL = 'https://www.nebraska.gov/auditor/reports/';
export const NE_SUBTYPE_SIDS = 'Sanitary Improvement Districts';
export const NE_SUBTYPE_CITIES_AND_VILLAGES = 'Cities and Villages';

const ALLOWED_NE_HOSTS: ReadonlySet<string> = new Set([
  'www.nebraska.gov',
  'nebraska.gov',
  'auditors.nebraska.gov',
  'www.auditors.nebraska.gov',
]);
const MAX_INDEX_BYTES = 10_000_000;
const MAX_PDF_BYTES = 30_000_000;
const MAX_SID_SCAN_PAGES = 60;
const DEFAULT_MAX_SID_BOARD_SIZE = 7;
const DEFAULT_MAX_VILLAGE_BOARD_SIZE = 7;

export type NeAuditorIndexEntry = {
  readonly county: string | null;
  readonly subdivisionType: string;
  readonly entityName: string;
  readonly fiscalYear: number;
  readonly filingType: string;
  readonly reportUrl: string;
  readonly isBudgetFile: boolean;
};

export type NeAuditorIndexSnapshot = {
  readonly capturedOn: string;
  readonly fiscalYear: number;
  readonly subtype: string;
  readonly entries: readonly NeAuditorIndexEntry[];
};

export type NeAuditorIndexDiff = {
  readonly added: readonly NeAuditorIndexEntry[];
  readonly filingTypeChanged: readonly {
    readonly previous: NeAuditorIndexEntry;
    readonly current: NeAuditorIndexEntry;
  }[];
  readonly removed: readonly NeAuditorIndexEntry[];
};

/** Validates and resolves a Nebraska Auditor report URL strictly onto official Nebraska hosts. */
export function neAuditorReportUrl(href: string, baseUrl = NE_AUDITOR_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') return null;
    if (!ALLOWED_NE_HOSTS.has(resolved.hostname.toLowerCase())) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

function isAllowedNeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_NE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function toArray<T>(value: T | readonly T[]): readonly T[] {
  return Array.isArray(value) ? (value as readonly T[]) : [value as T];
}

/** Builds the `application/x-www-form-urlencoded` POST body for `index.cgi` (`type=audit`). */
export function buildNeAuditorIndexBody(opts: {
  readonly year: number | readonly number[];
  readonly subtype?: string | readonly string[];
  readonly county?: string | readonly string[];
  readonly name?: string | readonly string[];
  readonly csv?: 0 | 1;
}): Uint8Array {
  const params = new URLSearchParams();
  params.set('type', 'audit');
  for (const year of toArray(opts.year)) {
    params.append('year', String(year));
  }
  if (opts.subtype !== undefined) {
    for (const subtype of toArray(opts.subtype)) {
      params.append('subtype', subtype);
    }
  }
  if (opts.county !== undefined) {
    for (const county of toArray(opts.county)) {
      params.append('countyselect', county);
    }
  }
  if (opts.name !== undefined) {
    for (const name of toArray(opts.name)) {
      params.append('name', name);
    }
  }
  params.set('csv', String(opts.csv ?? 0));
  return new TextEncoder().encode(params.toString());
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || containsAnyPii(cleaned)) return null;
  return cleaned;
}

function makeIndexEntry(
  raw: {
    readonly county: string;
    readonly subdivisionType: string;
    readonly entityName: string;
    readonly fiscalYearText: string;
    readonly filingType: string;
    readonly href: string;
  },
  baseUrl: string,
): NeAuditorIndexEntry | null {
  const entityName = words(raw.entityName);
  if (entityName === '' || containsAnyPii(entityName)) return null;

  const reportUrl = neAuditorReportUrl(raw.href, baseUrl);
  if (reportUrl === null) return null;

  const yearMatch = /\b((?:19|20)\d{2})\b/u.exec(raw.fiscalYearText);
  const fiscalYear =
    yearMatch?.[1] !== undefined
      ? Number.parseInt(yearMatch[1], 10)
      : Number.parseInt(raw.fiscalYearText.replace(/[^0-9]/gu, ''), 10);
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) return null;

  const subdivisionType = words(raw.subdivisionType);
  const filingType = words(raw.filingType);
  const county = normalizeCountyName(raw.county);
  const isBudgetFile = /\/budgets_filed\//iu.test(new URL(reportUrl).pathname);

  return {
    county,
    subdivisionType,
    entityName,
    fiscalYear,
    filingType,
    reportUrl,
    isBudgetFile,
  };
}

/**
 * Parses HTML from `https://www.nebraska.gov/auditor/reports/index.cgi` (`POST type=audit`).
 * Supports both the portal's native transposed layout (one field label `<th>` per row and one
 * filing `<td>` per column) and standard row-oriented tables. Preserves all filing types
 * (including `"Audit"` and `"Waiver"`) without filtering.
 */
export function parseNeAuditorIndexHtml(
  html: string,
  baseUrl = NE_AUDITOR_BASE_URL,
): readonly NeAuditorIndexEntry[] {
  const $ = load(html);
  const entries: NeAuditorIndexEntry[] = [];
  const seenUrls = new Set<string>();

  $('table').each((_tableIdx, table) => {
    const trList = $(table).find('tr').toArray();
    if (trList.length === 0) return;

    // Detect transposed Nebraska Auditor table: each row starts with a single <th> label followed
    // by one <td> per filing record.
    const rowMap = new Map<string, ReturnType<typeof $>>();
    let transposedHits = 0;
    for (const tr of trList) {
      const ths = $(tr).children('th');
      const tds = $(tr).children('td');
      if (ths.length === 1 && tds.length >= 1) {
        const label = words(ths.first().text()).toLowerCase();
        if (label !== '') {
          rowMap.set(label, tds);
          if (
            /\b(?:county\s+name|name\s+of\s+subdivision|type\s+of\s+subdivision|link\s+to\s+(?:report|budget)|filing\s+type|data\s+for\s+fiscal\s+year|budget\s+year)\b/u.test(
              label,
            )
          ) {
            transposedHits += 1;
          }
        }
      }
    }

    if (transposedHits >= 2) {
      const findRow = (pattern: RegExp): ReturnType<typeof $> | null => {
        for (const [label, tds] of rowMap.entries()) {
          if (pattern.test(label)) return tds;
        }
        return null;
      };
      const countyCells = findRow(/^county(?:\s+name)?$/u);
      const typeCells = findRow(/type\s+of\s+subdivision|subdivision\s+type/u);
      const nameCells = findRow(/name\s+of\s+subdivision|subdivision\s+name/u);
      const yearCells = findRow(/fiscal\s+year|budget\s+year|^year$/u);
      const linkCells = findRow(/link\s+to\s+(?:report|budget)|^report$|^pdf$/u);
      const filingCells = findRow(/filing\s+type/u);

      if (nameCells === null || linkCells === null) return;
      const count = Math.min(nameCells.length, linkCells.length);
      for (let i = 0; i < count; i += 1) {
        const linkTd = linkCells.eq(i);
        const href = linkTd.find('a[href]').first().attr('href') ?? '';
        const entry = makeIndexEntry(
          {
            county: countyCells !== null ? countyCells.eq(i).text() : '',
            subdivisionType: typeCells !== null ? typeCells.eq(i).text() : '',
            entityName: nameCells.eq(i).text(),
            fiscalYearText: yearCells !== null ? yearCells.eq(i).text() : '',
            filingType: filingCells !== null ? filingCells.eq(i).text() : '',
            href,
          },
          baseUrl,
        );
        if (entry !== null && !seenUrls.has(entry.reportUrl)) {
          seenUrls.add(entry.reportUrl);
          entries.push(entry);
        }
      }
      return;
    }

    // Fallback: standard row-oriented table.
    const headers: string[] = [];
    $(table)
      .find('thead tr th, tr:first-child th')
      .each((_idx, th) => {
        headers.push(words($(th).text()).toLowerCase());
      });
    if (headers.length === 0) return;

    const countyCol = headers.findIndex((h) => /\bcounty\b/u.test(h));
    const typeCol = headers.findIndex((h) =>
      /\b(?:type\s+of\s+subdivision|subdivision\s+type)\b/u.test(h),
    );
    const exactNameCol = headers.findIndex((h) => /\bname\s+of\s+subdivision\b/u.test(h));
    const nameCol =
      exactNameCol >= 0
        ? exactNameCol
        : headers.findIndex(
            (h, idx) => idx !== typeCol && /\b(?:subdivision|entity|name)\b/u.test(h),
          );
    const yearCol = headers.findIndex((h) => /\b(?:fiscal\s+year|year)\b/u.test(h));
    const filingCol = headers.findIndex((h) => /\bfiling\s+type\b/u.test(h));
    const linkCol = headers.findIndex((h) => /\b(?:link|report|pdf|file)\b/u.test(h));

    const bodyRows = $(table).find('tbody tr');
    const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    targetRows.each((_rowIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cellText = (idx: number): string =>
        idx >= 0 && idx < cells.length ? words(cells.eq(idx).text()) : '';
      const linkEl =
        linkCol >= 0 && linkCol < cells.length
          ? cells.eq(linkCol).find('a[href]').first()
          : $(tr).find('a[href]').first();
      const href = linkEl.attr('href') ?? '';
      const entry = makeIndexEntry(
        {
          county: cellText(countyCol),
          subdivisionType: cellText(typeCol),
          entityName: nameCol >= 0 ? cellText(nameCol) : cellText(0),
          fiscalYearText: cellText(yearCol),
          filingType: cellText(filingCol),
          href,
        },
        baseUrl,
      );
      if (entry !== null && !seenUrls.has(entry.reportUrl)) {
        seenUrls.add(entry.reportUrl);
        entries.push(entry);
      }
    });
  });

  return entries;
}

function indexEntryKey(entry: NeAuditorIndexEntry): string {
  return [
    entry.fiscalYear,
    (entry.county ?? '').toLowerCase(),
    entry.entityName.toLowerCase(),
    entry.reportUrl.toLowerCase(),
  ].join('|');
}

/**
 * Compares two weekly snapshots of the Nebraska Auditor index to surface newly posted filings,
 * filings whose `Filing Type` changed (e.g. `"Audit"` -> `"Waiver"`), and removed rows.
 */
export function diffNeAuditorIndexSnapshots(
  previous: NeAuditorIndexSnapshot | null,
  current: NeAuditorIndexSnapshot,
): NeAuditorIndexDiff {
  if (previous === null) {
    return {
      added: [...current.entries],
      filingTypeChanged: [],
      removed: [],
    };
  }

  const prevByKey = new Map<string, NeAuditorIndexEntry>();
  for (const entry of previous.entries) {
    prevByKey.set(indexEntryKey(entry), entry);
  }
  const currByKey = new Map<string, NeAuditorIndexEntry>();
  for (const entry of current.entries) {
    currByKey.set(indexEntryKey(entry), entry);
  }

  const added: NeAuditorIndexEntry[] = [];
  const filingTypeChanged: {
    readonly previous: NeAuditorIndexEntry;
    readonly current: NeAuditorIndexEntry;
  }[] = [];
  const removed: NeAuditorIndexEntry[] = [];

  for (const [key, entry] of currByKey.entries()) {
    const prev = prevByKey.get(key);
    if (prev === undefined) {
      added.push(entry);
    } else if (prev.filingType.toLowerCase() !== entry.filingType.toLowerCase()) {
      filingTypeChanged.push({ previous: prev, current: entry });
    }
  }

  for (const [key, entry] of prevByKey.entries()) {
    if (!currByKey.has(key)) {
      removed.push(entry);
    }
  }

  return { added, filingTypeChanged, removed };
}

export type FetchNeAuditorIndexResult =
  | { readonly kind: 'ok'; readonly snapshot: NeAuditorIndexSnapshot }
  | { readonly kind: 'error'; readonly read: DirectoryRead };

/** Fetches and parses one `type=audit` snapshot from the Nebraska Auditor index. */
export async function fetchNeAuditorIndex(
  ctx: RunContext,
  options: {
    readonly directory: string;
    readonly fiscalYear: number;
    readonly subtype: string;
    readonly county?: string;
  },
): Promise<FetchNeAuditorIndexResult> {
  const indexRes = await ctx.fetcher.fetch({
    url: NE_AUDITOR_INDEX_URL,
    class: 'adapter',
    method: 'POST',
    state: 'NE',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'text/html',
    },
    body: buildNeAuditorIndexBody({
      year: options.fiscalYear,
      subtype: options.subtype,
      ...(options.county !== undefined ? { county: options.county } : {}),
      csv: 0,
    }),
    maxBytes: MAX_INDEX_BYTES,
    followRedirect: isAllowedNeUrl,
  });

  if (indexRes.kind === 'not_modified') {
    return {
      kind: 'error',
      read: { kind: 'fetch_error', directory: options.directory, url: NE_AUDITOR_INDEX_URL },
    };
  }
  if (indexRes.kind !== 'ok') {
    return {
      kind: 'error',
      read: readFailure(options.directory, failureOf(NE_AUDITOR_INDEX_URL, indexRes)),
    };
  }
  const indexBytes = await ctx.bucket.getBytes(indexRes.cacheKey);
  if (indexBytes === null) {
    return {
      kind: 'error',
      read: { kind: 'fetch_error', directory: options.directory, url: NE_AUDITOR_INDEX_URL },
    };
  }

  const html = Buffer.from(indexBytes).toString('utf8');
  const entries = parseNeAuditorIndexHtml(html, NE_AUDITOR_BASE_URL);
  return {
    kind: 'ok',
    snapshot: {
      capturedOn: ctx.today,
      fiscalYear: options.fiscalYear,
      subtype: options.subtype,
      entries,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Sanitary and Improvement District (SID) audit trustee schedule parser.

const SID_TRUSTEES_HEADING_RE = /\b(?:district\s+)?trustees\s+and\s+(?:related\s+)?bonds\b/iu;
const TOC_CUE_RE = /\b(?:table\s+of\s+contents|independent\s+auditors?['’]?\s+report\s+\d)\b/iu;
const SID_NAME_OFFICE_HEADER_RE = /\bname\b.*\boffice\b|\boffice\b.*\bname\b/iu;
const SID_ELECTED_OFFICE_RE =
  /^(?:chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|clerk|secretary|treasurer|trustee|board\s+member|member|president|vice\s+president)$/iu;
const SID_STAFF_OFFICE_RE =
  /\b(?:attorney|counsel|engineer|accountant|cpa|auditor|fiscal\s+agent|administrator|receiver|conservator|insurer|surety|bond\s+company|agent)\b/iu;
const SID_ADMINISTRATOR_RE =
  /\b(?:court[-\s]+appointed\s+administrator|administrator\s+appointed\s+(?:pursuant\s+to|under)\s+sections?\s+31-771|under\s+(?:a\s+)?receivership|appointed\s+an\s+administrator)\b/iu;
const PLACEHOLDER_TOKEN_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unknown|unfilled|total|subtotal|see\s+independent|schedule\s+\d+)$/iu;

export type NeSidExtractOptions = {
  readonly directory?: string;
  readonly unit: DirectoryUnit;
  readonly sourceUrl: string;
  readonly today: string;
  /** Report as-of date (`YYYY-MM-DD`), e.g. fiscal year end `2026-06-30`, if not printed on page. */
  readonly asOfDate?: string | null;
  /** Most recent SID trustee election date (`YYYY-MM-DD`) for freshness gating. */
  readonly lastElectionDate: string | null;
  readonly maxBoardSize?: number;
};

export type NeSidRejectionReason =
  | 'no_trustees_page'
  | 'appointed_board'
  | 'stale_pre_election'
  | 'no_valid_trustees'
  | 'board_overflow';

export type NeSidExtractionResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOfDate: string | null;
  readonly matchedPages: readonly number[];
  readonly rejectedReason: NeSidRejectionReason | null;
  readonly droppedStale: number;
  readonly droppedStaff: number;
  readonly droppedPiiCount: number;
  readonly piiTokensStripped: number;
};

/** True when a PDF page is the SID `District Trustees and Related Bonds` schedule (not a TOC). */
export function isSidTrusteesPage(pageText: string): boolean {
  if (!SID_TRUSTEES_HEADING_RE.test(pageText)) return false;
  const hasNameOfficeHeader = SID_NAME_OFFICE_HEADER_RE.test(pageText);
  if (TOC_CUE_RE.test(pageText) && !hasNameOfficeHeader) return false;
  // Exclude index/divider pages that only list schedule titles without a Name/Office table.
  if (
    /\b(?:basic\s+financial\s+statements|required\s+supplementary\s+information)\b/iu.test(
      pageText,
    ) &&
    !hasNameOfficeHeader
  ) {
    return false;
  }
  return true;
}

function parseCleanPersonName(raw: string): HolderName | null {
  const clean = words(raw)
    .replace(/^(?:hon\.?|honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  if (clean === '' || PLACEHOLDER_TOKEN_RE.test(clean) || containsAnyPii(clean)) return null;
  if (/\d/u.test(clean)) return null;
  const parsed = holderName(clean);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (PLACEHOLDER_TOKEN_RE.test(parsed.full)) return null;
  return parsed;
}

function splitTableColumns(line: string): readonly string[] {
  if (line.includes('\t')) {
    return line
      .split(/\t+/u)
      .map((part) => words(part))
      .filter(Boolean);
  }
  if (line.includes('|')) {
    return line
      .split('|')
      .map((part) => words(part))
      .filter(Boolean);
  }
  if (/\s{2,}/u.test(line)) {
    return line
      .split(/\s{2,}/u)
      .map((part) => words(part))
      .filter(Boolean);
  }
  return [];
}

function normalizeSidRole(rawOffice: string): string | null {
  const clean = words(rawOffice);
  if (/^trustee$|^board\s+member$|^member$/iu.test(clean)) return null;
  return clean;
}

function extractStandalonePageDate(pageText: string): string | null {
  const explicit = extractAsOfDateFromText(pageText);
  if (explicit !== null) return explicit;
  for (const rawLine of pageText.split(/\r?\n/u).slice(0, 12)) {
    const line = words(rawLine);
    if (
      /^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+(?:19|20)\d{2}$/iu.test(
        line,
      )
    ) {
      const normalized = normalizeAuditDate(line);
      if (normalized !== null) return normalized;
    }
  }
  return null;
}

/**
 * Extracts elected Sanitary and Improvement District trustees from the
 * `District Trustees and Related Bonds` schedule page(s) of a Nebraska SID audit.
 */
export function extractNeSidTrusteesFromPages(
  pages: readonly string[],
  options: NeSidExtractOptions,
): NeSidExtractionResult {
  const directory = options.directory ?? NE_AUDITOR_SID_KEY;
  const maxBoardSize = options.maxBoardSize ?? DEFAULT_MAX_SID_BOARD_SIZE;
  const scanCount = Math.min(pages.length, MAX_SID_SCAN_PAGES);

  const matchedPages: number[] = [];
  let pageAsOfDate: string | null = null;
  let piiTokensStripped = 0;
  let droppedStaff = 0;
  let rejectedAppointed = false;

  const parsedEntries: {
    readonly holder: HolderName;
    readonly role: string | null;
    readonly rawOffice: string;
  }[] = [];

  for (let i = 0; i < scanCount; i += 1) {
    const rawPage = pages[i] ?? '';
    if (!isSidTrusteesPage(rawPage)) continue;
    matchedPages.push(i + 1);

    if (isAppointedBoardText(rawPage) || SID_ADMINISTRATOR_RE.test(rawPage)) {
      rejectedAppointed = true;
      continue;
    }

    if (pageAsOfDate === null) {
      pageAsOfDate = extractStandalonePageDate(rawPage);
    }

    let order: 'name_first' | 'office_first' = 'name_first';
    let inTable = false;

    for (const rawLine of rawPage.split(/\r?\n/u)) {
      const { cleaned, stripped } = stripInlinePii(rawLine);
      piiTokensStripped += stripped;
      const line = cleaned.trim();
      if (line === '') continue;

      // Ignore footer / banner / divider lines.
      if (
        /^[-_=─—\s]+$/u.test(line) ||
        /^see\s+(?:accompanying\s+)?independent\s+auditors?/iu.test(line) ||
        /^\d{1,3}$/u.test(line)
      ) {
        continue;
      }

      if (SID_NAME_OFFICE_HEADER_RE.test(line)) {
        const lower = line.toLowerCase();
        order = lower.indexOf('office') < lower.indexOf('name') ? 'office_first' : 'name_first';
        inTable = true;
        continue;
      }

      // Skip column-group banner like "---Trustees--- ---Bonds---" or "TRUSTEES BONDS".
      if (/^[-–—\s]*trustees[-–—\s]+bonds[-–—\s]*$/iu.test(line)) {
        continue;
      }

      const cols = splitTableColumns(rawLine);
      if (cols.length < 2) continue;
      const cleanCols = cols.map((col) => stripInlinePii(col).cleaned);
      const firstCol = cleanCols[0] ?? '';
      const secondCol = cleanCols[1] ?? '';

      const [nameCol, officeCol] =
        order === 'office_first' ? [secondCol, firstCol] : [firstCol, secondCol];

      if (SID_STAFF_OFFICE_RE.test(officeCol) || isAppointedOrStaffTitle(officeCol)) {
        droppedStaff += 1;
        continue;
      }

      if (!SID_ELECTED_OFFICE_RE.test(officeCol)) {
        // When table has not explicitly shown a header, try reversed column order as fallback.
        if (!inTable && SID_ELECTED_OFFICE_RE.test(nameCol)) {
          const holder = parseCleanPersonName(officeCol);
          if (holder !== null) {
            parsedEntries.push({
              holder,
              role: normalizeSidRole(nameCol),
              rawOffice: words(nameCol),
            });
          }
        }
        continue;
      }

      const holder = parseCleanPersonName(nameCol);
      if (holder === null) continue;
      parsedEntries.push({
        holder,
        role: normalizeSidRole(officeCol),
        rawOffice: words(officeCol),
      });
    }
  }

  const effectiveAsOf = pageAsOfDate ?? normalizeAuditDate(options.asOfDate) ?? null;

  if (rejectedAppointed) {
    return {
      rows: [],
      asOfDate: effectiveAsOf,
      matchedPages,
      rejectedReason: 'appointed_board',
      droppedStale: 0,
      droppedStaff,
      droppedPiiCount: 0,
      piiTokensStripped,
    };
  }

  if (matchedPages.length === 0) {
    return {
      rows: [],
      asOfDate: effectiveAsOf,
      matchedPages: [],
      rejectedReason: 'no_trustees_page',
      droppedStale: 0,
      droppedStaff,
      droppedPiiCount: 0,
      piiTokensStripped,
    };
  }

  const freshness = checkOfficerFreshness({
    asOfDate: effectiveAsOf,
    lastElectionDate: options.lastElectionDate,
    termEnd: null,
    today: options.today,
  });

  if (freshness === null) {
    return {
      rows: [],
      asOfDate: effectiveAsOf,
      matchedPages,
      rejectedReason: parsedEntries.length > 0 ? 'stale_pre_election' : 'no_valid_trustees',
      droppedStale: parsedEntries.length,
      droppedStaff,
      droppedPiiCount: 0,
      piiTokensStripped,
    };
  }

  let droppedPiiCount = 0;
  const deduped = new Map<string, DirectoryRow>();

  for (const item of parsedEntries) {
    const quote = words(`${item.holder.full} — ${item.rawOffice}`);
    const row = directoryRow({
      directory,
      unit: options.unit,
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
      holder: item.holder,
      role: item.role,
      selection: 'elected',
      asOf: effectiveAsOf,
      readOn: options.today,
      sourceUrl: options.sourceUrl,
      quote,
    });
    if (rowCarriesContact(row) || containsAnyPii(row.quote)) {
      droppedPiiCount += 1;
      continue;
    }
    const key = item.holder.full.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, row);
    }
  }

  const rows = [...deduped.values()];
  if (rows.length > maxBoardSize) {
    return {
      rows: [],
      asOfDate: effectiveAsOf,
      matchedPages,
      rejectedReason: 'board_overflow',
      droppedStale: 0,
      droppedStaff,
      droppedPiiCount,
      piiTokensStripped,
    };
  }

  return {
    rows,
    asOfDate: effectiveAsOf,
    matchedPages,
    rejectedReason: rows.length === 0 ? 'no_valid_trustees' : null,
    droppedStale: 0,
    droppedStaff,
    droppedPiiCount,
    piiTokensStripped,
  };
}

/** Extracts elected SID trustees directly from Nebraska SID audit PDF bytes. */
export async function extractNeSidTrusteesFromPdfBytes(
  bytes: Uint8Array,
  options: NeSidExtractOptions,
): Promise<NeSidExtractionResult> {
  try {
    const extracted = await extractPdfLines(bytes);
    const pages = extracted.text.split('\f');
    return extractNeSidTrusteesFromPages(pages, options);
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return {
        rows: [],
        asOfDate: normalizeAuditDate(options.asOfDate) ?? null,
        matchedPages: [],
        rejectedReason: 'no_trustees_page',
        droppedStale: 0,
        droppedStaff: 0,
        droppedPiiCount: 0,
        piiTokensStripped: 0,
      };
    }
    throw error;
  }
}

export type ReadNeSidAuditsOptions = {
  readonly fiscalYear: number;
  readonly county?: string;
  readonly entries?: readonly NeAuditorIndexEntry[];
  readonly maxReports?: number;
  /** Resolves the most recent SID trustee election date (`YYYY-MM-DD`) for freshness gating. */
  readonly resolveLastElectionDate: (entry: NeAuditorIndexEntry) => string | null;
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: NeSidExtractOptions,
  ) => Promise<NeSidExtractionResult>;
};

/**
 * Legacy parser for Nebraska Sanitary and Improvement District audits from the Auditor of Public
 * Accounts index. Under Neb. Rev. Stat. 31-735(2)(b), SID trustees are elected by property owners
 * rather than the general public, so this helper has no public-office roster caller and must not
 * be wired into live public-office ingestion.
 */
export async function readNeSidAudits(
  ctx: RunContext,
  options: ReadNeSidAuditsOptions,
): Promise<DirectoryRead> {
  const directory = NE_AUDITOR_SID_KEY;
  let entries: readonly NeAuditorIndexEntry[];

  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    const fetched = await fetchNeAuditorIndex(ctx, {
      directory,
      fiscalYear: options.fiscalYear,
      subtype: NE_SUBTYPE_SIDS,
      ...(options.county !== undefined ? { county: options.county } : {}),
    });
    if (fetched.kind === 'error') return fetched.read;
    entries = fetched.snapshot.entries;
    if (entries.length === 0) {
      return { kind: 'format', directory, url: NE_AUDITOR_INDEX_URL };
    }
  }

  // Filter to actual SID audit PDFs (SID "Waiver" rows in this index point to Budgets_Filed PDFs
  // rather than audited financial statements with a Trustees and Related Bonds schedule).
  const auditTargets = entries.filter(
    (entry) =>
      !entry.isBudgetFile &&
      /sanitary|sid\b/iu.test(`${entry.subdivisionType} ${entry.entityName}`),
  );
  const limit = options.maxReports ?? auditTargets.length;
  const targets = auditTargets.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractNeSidTrusteesFromPdfBytes;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedNeUrl(entry.reportUrl)) {
      failed.push(entry.reportUrl);
      continue;
    }

    const pdfRes = await ctx.fetcher.fetch({
      url: entry.reportUrl,
      class: 'adapter',
      state: 'NE',
      maxBytes: MAX_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedNeUrl,
    });
    if (pdfRes.kind === 'not_modified') {
      failed.push(entry.reportUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      const failure = failureOf(entry.reportUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(entry.reportUrl);
      else failed.push(entry.reportUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (bytes === null) {
      failed.push(entry.reportUrl);
      continue;
    }

    documents += 1;
    const extracted = await extractPdf(bytes, {
      directory,
      unit: {
        state: 'NE',
        name: entry.entityName,
        kind: 'special_district',
        county: entry.county,
      },
      sourceUrl: entry.reportUrl,
      today: ctx.today,
      asOfDate: `${String(entry.fiscalYear)}-06-30`,
      lastElectionDate: options.resolveLastElectionDate(entry),
    });

    droppedPii += extracted.droppedPiiCount;
    rows.push(...extracted.rows);
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedPii, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Nebraska Village Audit Waiver Request Form & attached minutes parser.

const VILLAGE_WAIVER_FORM_RE = /\bVILLAGE\s+AUDIT\s+WAIVER\s+REQUEST\s+FORM\b/iu;
const VILLAGE_COVER_ENTITY_RE =
  /\bVillage\s+of\s+([A-Za-z][A-Za-z .'-]{1,50}?)\s+([A-Za-z][A-Za-z .'-]{1,40}?)\s+County\b/iu;
const VILLAGE_PERIOD_END_RE =
  /\bTHROUGH\s+([A-Z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/iu;
const BOARD_CHAIRPERSON_HEADER_RE = /\bBOARD\s+CHAIRPERSON\b/iu;
const MINUTES_PAGE_CUE_RE =
  /\b(?:meeting\s+minutes|minutes\s+of\s+(?:the\s+)?(?:regular|special|reorganization(?:al)?|organizational|village\s+board)|board\s+of\s+trustees\s+met\s+in\s+(?:regular|special)\s+session|regular\s+meeting\s+of\s+the\s+(?:village\s+)?board)\b/iu;
const REORGANIZATION_CUE_RE =
  /\b(?:oath\s+of\s+office|sworn\s+in|administer(?:ed)?\s+the\s+oath|new\s+board\s+(?:was\s+)?(?:called\s+to\s+order|seated|convened)|reorganiz(?:ation|ed)\s+meeting|reorganization\s+of\s+the\s+board|sine\s+die)\b/iu;
const ROLL_CALL_LINE_RE =
  /^\s*(?:roll\s+call\s*[:-]?\s*)?(?:(?:board\s+)?members\s+)?(present|absent|trustees\s+present|trustees\s+absent)\s*[:-]\s*(.+)$/iu;
const ROLL_CALL_HEADER_ONLY_RE = /^\s*roll\s+call\s*:?\s*$/iu;
const MINUTES_DATE_PATTERNS: readonly RegExp[] = [
  /\bMEETING\s+MINUTES[,\s\-–—]+([A-Za-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/iu,
  /\b(?:met\s+in\s+(?:regular|special)\s+session\s+on|held\s+on|meeting\s+held(?:\s+on)?|date\s*:)\s+([A-Za-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/iu,
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}\b/iu,
];

export type VillageWaiverCoverInfo = {
  readonly isWaiverForm: boolean;
  readonly villageName: string | null;
  readonly county: string | null;
  readonly fiscalPeriodEnd: string | null;
  readonly chairperson: HolderName | null;
  readonly piiTokensStripped: number;
};

export type NeVillageWaiverExtractOptions = {
  readonly directory?: string;
  readonly unit: DirectoryUnit;
  readonly sourceUrl: string;
  readonly today: string;
  /** Even-numbered Nebraska general election year whose December seating gates the waiver (e.g. `2026`). */
  readonly electionYear: number;
  /**
   * Exact date (`YYYY-MM-DD`) of this village's first regular December meeting after `electionYear`'s
   * general election, when known. When supplied, minutes must be dated strictly after this date.
   * When omitted, January+ minutes of `electionYear + 1` qualify automatically, while December
   * minutes of `electionYear` qualify only when the minutes explicitly record post-oath seating.
   */
  readonly firstDecemberMeetingDate?: string | null;
  readonly maxBoardSize?: number;
};

export type NeVillageWaiverRejectionReason =
  | 'not_waiver_form'
  | 'appointed_board'
  | 'pre_december_seating'
  | 'no_valid_officials'
  | 'board_overflow';

export type NeVillageWaiverExtractionResult = {
  readonly isWaiverForm: boolean;
  readonly cover: VillageWaiverCoverInfo;
  readonly rows: readonly DirectoryRow[];
  readonly qualifyingMinutesDates: readonly string[];
  readonly droppedPreSeatingMinutes: number;
  readonly surnameOnlyTokens: readonly string[];
  readonly rejectedReason: NeVillageWaiverRejectionReason | null;
  readonly droppedPiiCount: number;
  readonly piiTokensStripped: number;
};

/**
 * True when Page 1 of a Nebraska Auditor PDF is the official `VILLAGE AUDIT WAIVER REQUEST FORM`.
 * Used across all `Cities and Villages` filings regardless of whether the index lists them as
 * `"Audit"` or `"Waiver"`.
 */
export function isVillageAuditWaiverFirstPage(firstPageText: string): boolean {
  return VILLAGE_WAIVER_FORM_RE.test(firstPageText);
}

/**
 * Enforces Neb. Rev. Stat. 17-202: village trustees take office at the first regular meeting of
 * the board in December following the statewide general election. Only minutes after the first
 * December meeting (or a December reorganization meeting explicitly recording post-oath seating
 * when the village's exact first-December-meeting date is not supplied) may seat trustees.
 */
export function isMinutesAfterFirstDecemberMeeting(
  meetingDate: string | null,
  opts: {
    readonly electionYear: number;
    readonly firstDecemberMeetingDate?: string | null;
    readonly isPostReorganization?: boolean;
  },
): boolean {
  if (meetingDate === null || !/^\d{4}-\d{2}-\d{2}$/u.test(meetingDate)) return false;

  if (
    opts.firstDecemberMeetingDate !== undefined &&
    opts.firstDecemberMeetingDate !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(opts.firstDecemberMeetingDate)
  ) {
    return meetingDate > opts.firstDecemberMeetingDate;
  }

  const decStart = `${String(opts.electionYear)}-12-01`;
  const nextYearStart = `${String(opts.electionYear + 1)}-01-01`;
  if (meetingDate < decStart) return false;
  if (meetingDate >= nextYearStart) return true;
  return Boolean(opts.isPostReorganization);
}

/**
 * Parses Page 1 of a Nebraska `VILLAGE AUDIT WAIVER REQUEST FORM`.
 * Reads strictly the `BOARD CHAIRPERSON` column and discards `PREPARER`, `OTHER CONTACT`,
 * addresses, telephone numbers, and email addresses immediately in memory.
 */
export function parseVillageWaiverCoverPage(firstPageText: string): VillageWaiverCoverInfo {
  const isWaiverForm = isVillageAuditWaiverFirstPage(firstPageText);
  if (!isWaiverForm) {
    return {
      isWaiverForm: false,
      villageName: null,
      county: null,
      fiscalPeriodEnd: null,
      chairperson: null,
      piiTokensStripped: 0,
    };
  }

  let piiTokensStripped = 0;
  let villageName: string | null = null;
  let county: string | null = null;
  let fiscalPeriodEnd: string | null = null;
  let chairperson: HolderName | null = null;

  const lines = firstPageText.split(/\r?\n/u);
  const topBlock = lines.slice(0, 6).join(' ');
  const entityMatch = VILLAGE_COVER_ENTITY_RE.exec(words(topBlock));
  if (entityMatch?.[1] !== undefined && entityMatch[2] !== undefined) {
    const v = words(entityMatch[1]);
    const c = words(entityMatch[2]);
    if (v !== '' && !containsAnyPii(v)) villageName = v;
    if (c !== '' && !containsAnyPii(c)) county = c;
  }

  const periodMatch = VILLAGE_PERIOD_END_RE.exec(words(topBlock));
  if (periodMatch?.[1] !== undefined) {
    fiscalPeriodEnd = normalizeAuditDate(periodMatch[1]);
  }

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const { stripped } = stripInlinePii(rawLine);
    piiTokensStripped += stripped;

    if (!BOARD_CHAIRPERSON_HEADER_RE.test(rawLine)) continue;

    // The chairperson name sits in the first column of the next non-empty line (before PREPARER
    // and OTHER CONTACT columns). Skip label rows like "(Name)".
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j += 1) {
      const candidateLine = lines[j] ?? '';
      const trimmed = candidateLine.trim();
      if (trimmed === '' || /^\(name\)/iu.test(trimmed)) continue;
      if (/^\(title|^\(telephone|^\(e-?mail/iu.test(trimmed)) break;

      const cols = splitTableColumns(candidateLine);
      const firstColRaw = cols.length > 0 ? (cols[0] ?? '') : trimmed;
      const cleanCol = stripInlinePii(firstColRaw);
      piiTokensStripped += cleanCol.stripped;
      const parsed = parseCleanPersonName(cleanCol.cleaned);
      if (parsed !== null) {
        chairperson = parsed;
      }
      break;
    }
    break;
  }

  return {
    isWaiverForm: true,
    villageName,
    county,
    fiscalPeriodEnd,
    chairperson,
    piiTokensStripped,
  };
}

function extractMinutesDate(pageText: string): string | null {
  const head = pageText.split(/\r?\n/u).slice(0, 12).join('\n');
  for (const pattern of MINUTES_DATE_PATTERNS) {
    const match = pattern.exec(head);
    const raw = match?.[1] ?? match?.[0];
    if (raw !== undefined) {
      const normalized = normalizeAuditDate(raw);
      if (normalized !== null && /^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
        return normalized;
      }
    }
  }
  return null;
}

type MinutesRollCallMember = {
  readonly holder: HolderName;
  readonly role: string | null;
  readonly quote: string;
};

const ROLL_CALL_NON_BOARD_RE =
  /^(?:village\s+)?(?:clerk(?:\/treasurer)?|treasurer|attorney|engineer|superintendent|maintenance|operator|marshal|chief|guest|visitor|visitors|public|staff|cpa|accountant|preparer|absent|none|excused|also\s+present)\b/iu;

function parseVillageRollCallSegment(
  segmentText: string,
  coverChair: HolderName | null,
): {
  readonly members: readonly MinutesRollCallMember[];
  readonly surnameOnly: readonly string[];
} {
  const members: MinutesRollCallMember[] = [];
  const surnameOnly: string[] = [];

  // Split "Present: ... - Absent: ..." or semicolon-separated blocks into sub-clauses.
  const normalized = segmentText
    .replace(/\s*[-–—]\s*(?=(?:absent|excused)\b)/giu, '; ')
    .replace(/\b(?:also\s+present|guests?|visitors?)\s*[:-].*$/iu, '');

  for (const rawClause of normalized.split(/[;]/u)) {
    const clause = rawClause.replace(/^\s*(?:absent|excused|present)\s*[:-]?\s*/iu, '').trim();
    if (clause === '' || /^none\.?$/iu.test(clause)) continue;

    // Split comma/and-delimited items while preserving names like "John Doe".
    const tokens = clause
      .split(/,|\band\b/iu)
      .map((part) => words(part).replace(/\.$/u, ''))
      .filter(Boolean);

    for (const token of tokens) {
      if (ROLL_CALL_NON_BOARD_RE.test(token)) {
        continue;
      }

      let working = token;
      let role: string | null = null;

      const chairPrefix =
        /^(?:board\s+)?(chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|chairman\s+pro\s+tem)\s+(.+)$/iu.exec(
          working,
        );
      const trusteePluralPrefix =
        /^(?:village\s+)?(?:trustees|board\s+members|members)\s+(.+)$/iu.exec(working);
      const trusteeSinglePrefix =
        /^(?:village\s+)?(?:trustee|board\s+member|member)\s+(.+)$/iu.exec(working);

      if (chairPrefix?.[1] !== undefined && chairPrefix[2] !== undefined) {
        role = words(chairPrefix[1]);
        working = words(chairPrefix[2]);
      } else if (trusteePluralPrefix?.[1] !== undefined) {
        working = words(trusteePluralPrefix[1]);
      } else if (trusteeSinglePrefix?.[1] !== undefined) {
        working = words(trusteeSinglePrefix[1]);
      }

      if (
        working === '' ||
        PLACEHOLDER_TOKEN_RE.test(working) ||
        ROLL_CALL_NON_BOARD_RE.test(working)
      ) {
        continue;
      }

      const fullParsed = parseCleanPersonName(working);
      if (fullParsed !== null) {
        members.push({
          holder: fullParsed,
          role,
          quote: words(`${role ?? 'Trustee'} ${fullParsed.full}`),
        });
        continue;
      }

      // Single surname token (e.g. "Chair Wilken", "Trustees Stava, Novotny"):
      // Resolve ONLY when unambiguously matching the verified Page 1 Board Chairperson surname;
      // never fabricate full names for other surname-only tokens.
      if (/^[A-Z][\p{L}'’-]{1,30}$/u.test(working)) {
        if (
          role !== null &&
          coverChair !== null &&
          coverChair.last !== null &&
          coverChair.last.toLowerCase() === working.toLowerCase()
        ) {
          members.push({
            holder: coverChair,
            role,
            quote: words(`${role} ${coverChair.full}`),
          });
        } else {
          surnameOnly.push(working);
        }
      }
    }
  }

  return { members, surnameOnly };
}

function slicePostReorganizationText(sectionText: string): {
  readonly text: string;
  readonly isPostReorganization: boolean;
} {
  const match = REORGANIZATION_CUE_RE.exec(sectionText);
  if (match === null) {
    return { text: sectionText, isPostReorganization: false };
  }
  // If a roll call occurs *after* the oath/reorganization marker, read only the post-oath portion
  // so outgoing pre-seating trustees are never seated.
  const after = sectionText.slice(match.index);
  if (ROLL_CALL_LINE_RE.test(after) || /\b(?:present|roll\s+call)\b/iu.test(after)) {
    return { text: after, isPostReorganization: true };
  }
  return { text: sectionText, isPostReorganization: true };
}

/**
 * Extracts elected village trustees and chairperson from a Nebraska `Village Audit Waiver Request
 * Form` PDF's page texts. Seats officials strictly from minutes after the first December meeting
 * following `options.electionYear`'s general election (Neb. Rev. Stat. 17-202).
 */
export function extractNeVillageWaiverFromPages(
  pages: readonly string[],
  options: NeVillageWaiverExtractOptions,
): NeVillageWaiverExtractionResult {
  const directory = options.directory ?? NE_AUDITOR_VILLAGE_WAIVER_KEY;
  const maxBoardSize = options.maxBoardSize ?? DEFAULT_MAX_VILLAGE_BOARD_SIZE;
  const firstPage = pages[0] ?? '';
  const cover = parseVillageWaiverCoverPage(firstPage);

  if (!cover.isWaiverForm) {
    return {
      isWaiverForm: false,
      cover,
      rows: [],
      qualifyingMinutesDates: [],
      droppedPreSeatingMinutes: 0,
      surnameOnlyTokens: [],
      rejectedReason: 'not_waiver_form',
      droppedPiiCount: 0,
      piiTokensStripped: cover.piiTokensStripped,
    };
  }

  let piiTokensStripped = cover.piiTokensStripped;
  let droppedPreSeatingMinutes = 0;
  let rejectedAppointed = false;
  const qualifyingMinutesDates: string[] = [];
  const surnameOnlySet = new Set<string>();
  const collected: {
    readonly holder: HolderName;
    readonly role: string | null;
    readonly asOf: string;
    readonly quote: string;
  }[] = [];

  // Scan pages 2..N for dated board meeting minutes.
  for (let i = 1; i < pages.length; i += 1) {
    const rawPage = pages[i] ?? '';
    if (!MINUTES_PAGE_CUE_RE.test(rawPage)) continue;

    if (isAppointedBoardText(rawPage)) {
      rejectedAppointed = true;
      continue;
    }

    const meetingDate = extractMinutesDate(rawPage);
    const { text: effectiveText, isPostReorganization } = slicePostReorganizationText(rawPage);

    const qualifies = isMinutesAfterFirstDecemberMeeting(meetingDate, {
      electionYear: options.electionYear,
      ...(options.firstDecemberMeetingDate !== undefined
        ? { firstDecemberMeetingDate: options.firstDecemberMeetingDate }
        : {}),
      isPostReorganization,
    });

    if (!qualifies || meetingDate === null) {
      droppedPreSeatingMinutes += 1;
      continue;
    }

    if (!qualifyingMinutesDates.includes(meetingDate)) {
      qualifyingMinutesDates.push(meetingDate);
    }

    const lines = effectiveText.split(/\r?\n/u);
    let expectNextRollCallLine = false;

    for (const rawLine of lines) {
      const { cleaned, stripped } = stripInlinePii(rawLine);
      piiTokensStripped += stripped;
      const line = cleaned.trim();
      if (line === '') continue;

      if (ROLL_CALL_HEADER_ONLY_RE.test(line)) {
        expectNextRollCallLine = true;
        continue;
      }

      const rollMatch = ROLL_CALL_LINE_RE.exec(line);
      if (rollMatch?.[2] !== undefined) {
        expectNextRollCallLine = false;
        const parsed = parseVillageRollCallSegment(rollMatch[2], cover.chairperson);
        for (const member of parsed.members) {
          collected.push({
            holder: member.holder,
            role: member.role,
            asOf: meetingDate,
            quote: member.quote,
          });
        }
        for (const token of parsed.surnameOnly) {
          surnameOnlySet.add(token);
        }
        continue;
      }

      if (expectNextRollCallLine) {
        expectNextRollCallLine = false;
        if (/\b(?:chair|trustee|present|member)\b/iu.test(line)) {
          const parsed = parseVillageRollCallSegment(line, cover.chairperson);
          for (const member of parsed.members) {
            collected.push({
              holder: member.holder,
              role: member.role,
              asOf: meetingDate,
              quote: member.quote,
            });
          }
          for (const token of parsed.surnameOnly) {
            surnameOnlySet.add(token);
          }
        }
      }
    }
  }

  if (rejectedAppointed) {
    return {
      isWaiverForm: true,
      cover,
      rows: [],
      qualifyingMinutesDates,
      droppedPreSeatingMinutes,
      surnameOnlyTokens: [...surnameOnlySet],
      rejectedReason: 'appointed_board',
      droppedPiiCount: 0,
      piiTokensStripped,
    };
  }

  // Strictly enforce seating only from minutes after the first December meeting.
  if (qualifyingMinutesDates.length === 0) {
    return {
      isWaiverForm: true,
      cover,
      rows: [],
      qualifyingMinutesDates: [],
      droppedPreSeatingMinutes,
      surnameOnlyTokens: [...surnameOnlySet],
      rejectedReason: 'pre_december_seating',
      droppedPiiCount: 0,
      piiTokensStripped,
    };
  }

  const latestMinutesDate = [...qualifyingMinutesDates].sort().at(-1) ?? null;

  // Include the verified Page 1 Board Chairperson alongside qualifying post-December minutes
  // (deduplicated if already captured from the minutes roll call).
  if (cover.chairperson !== null && latestMinutesDate !== null) {
    const alreadySeated = collected.some(
      (item) => item.holder.full.toLowerCase() === cover.chairperson?.full.toLowerCase(),
    );
    if (!alreadySeated) {
      collected.unshift({
        holder: cover.chairperson,
        role: 'Chairperson',
        asOf: latestMinutesDate,
        quote: words(`Board Chairperson ${cover.chairperson.full}`),
      });
    }
  }

  const unit: DirectoryUnit = {
    state: options.unit.state,
    name: options.unit.name !== '' ? options.unit.name : (cover.villageName ?? ''),
    kind: 'village',
    county: options.unit.county ?? cover.county,
  };

  let droppedPiiCount = 0;
  const deduped = new Map<string, DirectoryRow>();

  for (const item of collected) {
    const row = directoryRow({
      directory,
      unit,
      officeTitle: 'Village Trustee',
      bodyName: 'Board of Trustees',
      holder: item.holder,
      role: item.role,
      selection: 'elected',
      asOf: item.asOf,
      readOn: options.today,
      sourceUrl: options.sourceUrl,
      quote: item.quote,
    });

    if (rowCarriesContact(row) || containsAnyPii(row.quote)) {
      droppedPiiCount += 1;
      continue;
    }

    const key = item.holder.full.toLowerCase();
    const existing = deduped.get(key);
    if (existing === undefined || (existing.role === null && row.role !== null)) {
      deduped.set(key, row);
    }
  }

  const rows = [...deduped.values()];
  if (rows.length > maxBoardSize) {
    return {
      isWaiverForm: true,
      cover,
      rows: [],
      qualifyingMinutesDates,
      droppedPreSeatingMinutes,
      surnameOnlyTokens: [...surnameOnlySet],
      rejectedReason: 'board_overflow',
      droppedPiiCount,
      piiTokensStripped,
    };
  }

  return {
    isWaiverForm: true,
    cover,
    rows,
    qualifyingMinutesDates,
    droppedPreSeatingMinutes,
    surnameOnlyTokens: [...surnameOnlySet],
    rejectedReason: rows.length === 0 ? 'no_valid_officials' : null,
    droppedPiiCount,
    piiTokensStripped,
  };
}

/** Extracts elected village board members directly from a Nebraska audit/waiver PDF's bytes. */
export async function extractNeVillageWaiverFromPdfBytes(
  bytes: Uint8Array,
  options: NeVillageWaiverExtractOptions,
): Promise<NeVillageWaiverExtractionResult> {
  try {
    const extracted = await extractPdfLines(bytes);
    const pages = extracted.text.split('\f');
    return extractNeVillageWaiverFromPages(pages, options);
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return {
        isWaiverForm: false,
        cover: {
          isWaiverForm: false,
          villageName: null,
          county: null,
          fiscalPeriodEnd: null,
          chairperson: null,
          piiTokensStripped: 0,
        },
        rows: [],
        qualifyingMinutesDates: [],
        droppedPreSeatingMinutes: 0,
        surnameOnlyTokens: [],
        rejectedReason: 'not_waiver_form',
        droppedPiiCount: 0,
        piiTokensStripped: 0,
      };
    }
    throw error;
  }
}

export type ReadNeVillageWaiversOptions = {
  /** Filing fiscal year queried on `index.cgi` (defaults to `2026`). */
  readonly fiscalYear?: number;
  /** Even-numbered Nebraska general election year gating December seating (defaults to `fiscalYear`). */
  readonly electionYear?: number;
  readonly county?: string;
  readonly entries?: readonly NeAuditorIndexEntry[];
  readonly maxReports?: number;
  /** Optional per-village resolver for the exact first December meeting date (`YYYY-MM-DD`). */
  readonly resolveFirstDecemberMeetingDate?: (entry: NeAuditorIndexEntry) => string | null;
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: NeVillageWaiverExtractOptions,
  ) => Promise<NeVillageWaiverExtractionResult>;
};

/**
 * Watches the Nebraska Auditor `Cities and Villages` `type=audit` index without filtering on
 * `"Waiver"` alone, inspects every PDF's Page 1 for the `Village Audit Waiver Request Form`,
 * and seats village board members strictly from minutes after the first December meeting.
 */
export async function readNeVillageWaivers(
  ctx: RunContext,
  options: ReadNeVillageWaiversOptions = {},
): Promise<DirectoryRead> {
  const directory = NE_AUDITOR_VILLAGE_WAIVER_KEY;
  const fiscalYear = options.fiscalYear ?? 2026;
  const electionYear = options.electionYear ?? (fiscalYear % 2 === 0 ? fiscalYear : fiscalYear - 1);
  let entries: readonly NeAuditorIndexEntry[];

  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    const fetched = await fetchNeAuditorIndex(ctx, {
      directory,
      fiscalYear,
      subtype: NE_SUBTYPE_CITIES_AND_VILLAGES,
      ...(options.county !== undefined ? { county: options.county } : {}),
    });
    if (fetched.kind === 'error') return fetched.read;
    entries = fetched.snapshot.entries;
    if (entries.length === 0) {
      return { kind: 'format', directory, url: NE_AUDITOR_INDEX_URL };
    }
  }

  // Inspect ALL Cities and Villages audit-index PDFs (both "Audit" and "Waiver" filing types)
  // because newly submitted village audit waivers initially appear under Filing Type "Audit".
  const candidateEntries = entries.filter((entry) => !entry.isBudgetFile);
  const limit = options.maxReports ?? candidateEntries.length;
  const targets = candidateEntries.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractNeVillageWaiverFromPdfBytes;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedNeUrl(entry.reportUrl)) {
      failed.push(entry.reportUrl);
      continue;
    }

    const pdfRes = await ctx.fetcher.fetch({
      url: entry.reportUrl,
      class: 'adapter',
      state: 'NE',
      maxBytes: MAX_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedNeUrl,
    });
    if (pdfRes.kind === 'not_modified') {
      failed.push(entry.reportUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      const failure = failureOf(entry.reportUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(entry.reportUrl);
      else failed.push(entry.reportUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (bytes === null) {
      failed.push(entry.reportUrl);
      continue;
    }

    const firstDecDate = options.resolveFirstDecemberMeetingDate?.(entry) ?? null;
    const extracted = await extractPdf(bytes, {
      directory,
      unit: {
        state: 'NE',
        name: entry.entityName,
        kind: 'village',
        county: entry.county,
      },
      sourceUrl: entry.reportUrl,
      today: ctx.today,
      electionYear,
      firstDecemberMeetingDate: firstDecDate,
    });

    if (!extracted.isWaiverForm) {
      // Full city/village audit rather than a Village Audit Waiver Request Form; skip cleanly.
      continue;
    }

    documents += 1;
    droppedPii += extracted.droppedPiiCount;
    rows.push(...extracted.rows);
    for (const surname of extracted.surnameOnlyTokens) {
      unreadLines.push(`${entry.entityName}: surname-only trustee token "${surname}"`);
    }
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedPii, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
