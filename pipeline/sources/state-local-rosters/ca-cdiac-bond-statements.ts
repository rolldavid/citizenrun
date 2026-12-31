// California CDIAC DebtWatch Official Statements reader (`ca-cdiac-bond-statements`).
// Filters CDIAC bond issuance exports to eligible K-12 school, community college, water,
// irrigation, municipal utility, public utility, and community services districts sold within the
// last 24 months, fetches ONE fresh pre-signed Official Statement PDF at a time (never batching
// or caching expiring signed URLs), slices off annexed financial audit appendices so board members
// come strictly from the main-text Official Statement table, delegates extraction to
// `../bond-official-statements.ts`, keeps ONLY unexpired terms (`termEnd > today`), and strips all
// personal contact data in memory.
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  extractSaleDateFromOsText,
  parseBondOfficialStatementRoster,
  stripBondContactPii,
  type BondOfficialRosterRow,
  type ParseBondOsResult,
} from '../bond-official-statements.ts';
import {
  containsAnyPii,
  isTermEndAfterToday,
  normalizeAuditDate,
} from '../audit-rosters/officer-page-extract.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from './types.ts';

export const SOURCE_IDS = ['ca-cdiac-bond-statements'] as const;

export const CA_CDIAC_BASE_URL = 'https://debtwatch.treasurer.ca.gov/';

export const CA_CDIAC_ELIGIBLE_ISSUER_TYPES = [
  'K-12 School District',
  'Community College District',
  'Water District',
  'Irrigation District',
  'Municipal Utility District',
  'Public Utility District',
  'Community Services District',
] as const;

export type CdiacEligibleIssuerType = (typeof CA_CDIAC_ELIGIBLE_ISSUER_TYPES)[number];

export const CA_CDIAC_BOND_STATEMENTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'California CDIAC DebtWatch Official Statements',
  publisher: 'California Debt and Investment Advisory Commission (State Treasurer)',
  url: CA_CDIAC_BASE_URL,
  hosts: ['debtwatch.treasurer.ca.gov'],
  form: 'pdf',
  cadence: 'monthly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Filters California CDIAC DebtWatch sales exports to K-12, community college, water, irrigation, and utility districts sold within 24 months, fetches one pre-signed Official Statement PDF at a time, slices off annexed financial audit appendices, extracts main-text governing-board tables via bond-official-statements.ts, retains only unexpired terms, and strips all contact PII in memory.',
};

const ALLOWED_CDIAC_HOSTS: ReadonlySet<string> = new Set([
  'debtwatch.treasurer.ca.gov',
  'www.treasurer.ca.gov',
  'treasurer.ca.gov',
]);

const MAX_JSON_BYTES = 10_000_000;
const MAX_PDF_BYTES = 35_000_000;
const DEFAULT_LOOKBACK_MONTHS = 24;

export type CdiacRawIssuanceRecord = {
  readonly cdiacNumber?: string | null;
  readonly id?: string | number | null;
  readonly issuerName?: string | null;
  readonly issuerType?: string | null;
  readonly issuerGroup?: string | null;
  readonly county?: string | null;
  readonly saleDate?: string | null;
  readonly issueName?: string | null;
  readonly status?: string | null;
  readonly detailUrl?: string | null;
  readonly osDocumentId?: string | number | null;
};

export type CdiacEligibleIssuance = {
  readonly cdiacNumber: string;
  readonly issuerName: string;
  readonly issuerType: CdiacEligibleIssuerType;
  readonly county: string | null;
  readonly saleDate: string;
  readonly detailUrl: string;
  readonly osDocumentId: string | null;
};

export type FilterCdiacIssuancesOptions = {
  /** Reference run date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Maximum lookback window in calendar months (default `24`). */
  readonly lookbackMonths?: number;
  /** Keep only the newest issuance per normalized issuer name (default `true`). */
  readonly dedupeByIssuer?: boolean;
};

const EXCLUDED_STATUS_RE = /\b(?:cancelled|canceled|withdrawn|proposed|rejected|unissued)\b/iu;

function normalizeEligibleIssuerType(
  rawType: string | null | undefined,
): CdiacEligibleIssuerType | null {
  if (rawType === null || rawType === undefined) return null;
  const cleaned = words(rawType).toLowerCase();
  if (cleaned === '') return null;

  for (const canonical of CA_CDIAC_ELIGIBLE_ISSUER_TYPES) {
    if (cleaned === canonical.toLowerCase()) return canonical;
  }
  if (
    /\b(?:k-?12\s+school|unified\s+school|elementary\s+school|high\s+school|union\s+school|school\s+district)\b/iu.test(
      cleaned,
    ) &&
    !/\bcommunity\s+college\b/iu.test(cleaned)
  ) {
    return 'K-12 School District';
  }
  if (/\bcommunity\s+college\b/iu.test(cleaned)) return 'Community College District';
  if (/\birrigation\s+district\b/iu.test(cleaned)) return 'Irrigation District';
  if (/\bmunicipal\s+utility\s+district\b/iu.test(cleaned)) return 'Municipal Utility District';
  if (/\bpublic\s+utility\s+district\b/iu.test(cleaned)) return 'Public Utility District';
  if (/\bcommunity\s+services\s+district\b/iu.test(cleaned)) return 'Community Services District';
  if (
    /\b(?:water\s+district|county\s+water|water\s+agency|municipal\s+water|water\s+conservation\s+district)\b/iu.test(
      cleaned,
    ) &&
    !/\b(?:joint\s+powers|jpa|financing\s+authority)\b/iu.test(cleaned)
  ) {
    return 'Water District';
  }
  return null;
}

function subtractMonthsIso(isoDate: string, months: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate.trim());
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const totalMonths = year * 12 + (month - 1) - months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function resolveCdiacDetailUrl(cdiacNumber: string, rawDetailUrl?: string | null): string {
  if (rawDetailUrl !== undefined && rawDetailUrl !== null && rawDetailUrl.trim() !== '') {
    try {
      const parsed = new URL(rawDetailUrl.trim(), CA_CDIAC_BASE_URL);
      if (parsed.protocol === 'https:' && ALLOWED_CDIAC_HOSTS.has(parsed.hostname.toLowerCase())) {
        return parsed.href;
      }
    } catch {
      // fall through to canonical CDIAC issue URL
    }
  }
  return `${CA_CDIAC_BASE_URL}issue/${encodeURIComponent(cdiacNumber)}`;
}

/**
 * Filters a CDIAC DebtWatch sales export to eligible K-12, community college, water, irrigation,
 * and utility districts sold within the configured lookback window (default 24 months), sorted
 * newest sale first and stripped of inline PII.
 */
export function filterCdiacIssuances(
  records: readonly CdiacRawIssuanceRecord[],
  opts: FilterCdiacIssuancesOptions,
): readonly CdiacEligibleIssuance[] {
  const lookbackMonths = opts.lookbackMonths ?? DEFAULT_LOOKBACK_MONTHS;
  const dedupeByIssuer = opts.dedupeByIssuer ?? true;
  const cutoffDate = subtractMonthsIso(opts.today, lookbackMonths);
  if (cutoffDate === null) return [];

  const eligible: CdiacEligibleIssuance[] = [];
  for (const rec of records) {
    if (rec.status !== undefined && rec.status !== null && EXCLUDED_STATUS_RE.test(rec.status)) {
      continue;
    }

    const issuerType = normalizeEligibleIssuerType(rec.issuerType ?? rec.issuerGroup);
    if (issuerType === null) continue;

    const rawSaleDate = normalizeAuditDate(rec.saleDate);
    if (rawSaleDate === null || !/^\d{4}-\d{2}-\d{2}$/u.test(rawSaleDate)) continue;
    if (rawSaleDate < cutoffDate || rawSaleDate > opts.today) continue;

    const cleanedIssuer = stripBondContactPii(words(rec.issuerName ?? '')).cleaned;
    if (cleanedIssuer === '' || containsAnyPii(cleanedIssuer)) continue;

    const rawCdiacNo =
      rec.cdiacNumber ?? (rec.id !== undefined && rec.id !== null ? String(rec.id) : '');
    const cdiacNumber = words(rawCdiacNo);
    if (cdiacNumber === '') continue;

    const rawCounty = stripBondContactPii(words(rec.county ?? '')).cleaned;
    const county =
      rawCounty !== '' && !containsAnyPii(rawCounty)
        ? rawCounty.replace(/\s+county$/iu, '').trim()
        : null;

    const osDocumentId =
      rec.osDocumentId !== undefined &&
      rec.osDocumentId !== null &&
      String(rec.osDocumentId).trim() !== ''
        ? String(rec.osDocumentId).trim()
        : null;

    eligible.push({
      cdiacNumber,
      issuerName: cleanedIssuer,
      issuerType,
      county,
      saleDate: rawSaleDate,
      detailUrl: resolveCdiacDetailUrl(cdiacNumber, rec.detailUrl),
      osDocumentId,
    });
  }

  eligible.sort((a, b) => b.saleDate.localeCompare(a.saleDate));
  if (!dedupeByIssuer) return eligible;

  const deduped: CdiacEligibleIssuance[] = [];
  const seenIssuers = new Set<string>();
  for (const item of eligible) {
    const key = item.issuerName.toLowerCase();
    if (seenIssuers.has(key)) continue;
    seenIssuers.add(key);
    deduped.push(item);
  }
  return deduped;
}

const CdiacDocEntrySchema = z.object({
  documentId: z.union([z.string(), z.number()]).optional(),
  docId: z.union([z.string(), z.number()]).optional(),
  DocumentId: z.union([z.string(), z.number()]).optional(),
  id: z.union([z.string(), z.number()]).optional(),
  Id: z.union([z.string(), z.number()]).optional(),
  documentType: z.string().nullable().optional(),
  DocumentType: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  Title: z.string().nullable().optional(),
  fileName: z.string().nullable().optional(),
  FileName: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
});

const FINAL_OS_RE = /\b(?:final\s+official\s+statement|official\s+statement)\b/iu;
const PRELIM_OS_RE = /\b(?:preliminary\s+official\s+statement|pos)\b/iu;
const NON_OS_DOC_RE =
  /\b(?:notice\s+of\s+sale|continuing\s+disclosure|annual\s+report|adtr|audit|financial\s+statement|rating|amendment|supplement|report\s+of\s+final\s+sale)\b/iu;

function scoreOsDocumentLabel(label: string): number {
  const clean = words(label);
  if (clean === '') return 0;
  if (NON_OS_DOC_RE.test(clean) && !FINAL_OS_RE.test(clean) && !PRELIM_OS_RE.test(clean)) {
    return 0;
  }
  if (/\bfinal\s+official\s+statement\b/iu.test(clean)) return 3;
  if (FINAL_OS_RE.test(clean) && !PRELIM_OS_RE.test(clean)) return 2;
  if (PRELIM_OS_RE.test(clean)) return 1;
  return 0;
}

function extractDocIdFromHtml(html: string): string | null {
  const $ = load(html);
  $('td, th').each((_, cell) => {
    $(cell).append(' ');
  });
  let bestId: string | null = null;
  let bestScore = 0;

  $(
    'a[href], button[data-doc-id], button[data-document-id], [data-doc-id], [data-document-id]',
  ).each((_, el) => {
    const $el = $(el);
    const label = words(
      `${$el.text()} ${$el.attr('title') ?? ''} ${$el.closest('tr, li, div').text().slice(0, 180)}`,
    );
    const score = scoreOsDocumentLabel(label);
    if (score <= 0) return;

    const attrId = $el.attr('data-doc-id') ?? $el.attr('data-document-id');
    let docId: string | null = attrId !== undefined && attrId.trim() !== '' ? attrId.trim() : null;

    if (docId === null) {
      const href = $el.attr('href') ?? '';
      const queryMatch = /[?&](?:docId|documentId|id)=([A-Za-z0-9_-]{1,80})/iu.exec(href);
      const pathMatch =
        /\/(?:documents?|files?|download|GetDocument)\/([A-Za-z0-9_-]{1,80})(?:$|[/?#])/iu.exec(
          href,
        );
      docId = queryMatch?.[1] ?? pathMatch?.[1] ?? null;
    }

    if (docId !== null && score > bestScore) {
      bestId = docId;
      bestScore = score;
    }
  });

  return bestId;
}

/**
 * Extracts the Official Statement document ID from a CDIAC issue detail JSON payload or HTML page.
 * Prefers a Final Official Statement over a Preliminary Official Statement (`POS`), ignoring
 * non-OS filings (such as Notice of Sale, Continuing Disclosure, or Annual Reports).
 */
export function extractCdiacOfficialStatementDocId(recordDetail: unknown): string | null {
  if (typeof recordDetail === 'string') {
    const trimmed = recordDetail.trim();
    if (trimmed === '') return null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return extractCdiacOfficialStatementDocId(JSON.parse(trimmed) as unknown);
      } catch {
        // fall through to HTML extraction
      }
    }
    return extractDocIdFromHtml(trimmed);
  }

  if (recordDetail === null || typeof recordDetail !== 'object') {
    return null;
  }

  let docList: readonly unknown[];
  if (Array.isArray(recordDetail)) {
    docList = recordDetail;
  } else {
    const obj = recordDetail as Record<string, unknown>;
    const candidate =
      obj['documents'] ?? obj['Documents'] ?? obj['files'] ?? obj['Files'] ?? obj['attachments'];
    if (Array.isArray(candidate)) {
      docList = candidate;
    } else {
      const directId = obj['osDocumentId'] ?? obj['officialStatementDocId'];
      return typeof directId === 'string' || typeof directId === 'number'
        ? String(directId).trim() || null
        : null;
    }
  }

  let best: { id: string; score: number } | null = null;
  for (const item of docList) {
    const parsed = CdiacDocEntrySchema.safeParse(item);
    if (!parsed.success) continue;
    const d = parsed.data;
    const rawId = d.documentId ?? d.docId ?? d.DocumentId ?? d.id ?? d.Id;
    if (rawId === undefined) continue;
    const id = String(rawId).trim();
    if (id === '') continue;

    const label = [
      d.documentType,
      d.DocumentType,
      d.type,
      d.title,
      d.Title,
      d.fileName,
      d.FileName,
      d.name,
    ]
      .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
      .join(' ');
    const score = scoreOsDocumentLabel(label);
    if (score > 0 && (best === null || score > best.score)) {
      best = { id, score };
    }
  }

  return best?.id ?? null;
}

const TOC_HEADING_RE = /^\s*TABLE\s+OF\s+CONTENTS\s*$/iu;
const TOC_PAGE_REF_RE = /(?:\.{3,}\s*[A-Z]?-?\d+|\s{2,}[A-Z]-\d+|\s{2,}\d{1,3})\s*$/u;

const APPENDIX_CUTOFF_PATTERNS: readonly RegExp[] = [
  /^\s*APPENDIX\s+[A-Z](?:\s*[-–—:]|\s*$)/iu,
  /^\s*INDEPENDENT\s+AUDITOR(?:'|’)?S\s+REPORT\b/iu,
  /^\s*(?:AUDITED\s+|BASIC\s+)?FINANCIAL\s+STATEMENTS(?:\s+FOR\s+THE\s+(?:FISCAL\s+)?YEAR)?\s*$/iu,
  /^\s*(?:ANNUAL\s+COMPREHENSIVE|COMPREHENSIVE\s+ANNUAL)\s+FINANCIAL\s+REPORT\b/iu,
];

/**
 * Slices off annexed financial audit appendices (`APPENDIX A`, `INDEPENDENT AUDITOR'S REPORT`,
 * `FINANCIAL STATEMENTS`, etc.) so governing-board members are extracted strictly from the
 * main-text Official Statement table (`Name`, `Office`, `Term Expires`) rather than stale annexed
 * audits. Ignores Table of Contents lines containing dotted leaders or trailing page references.
 */
export function sliceMainOfficialStatementText(fullText: string): string {
  const normalized = fullText.replace(/\r\n?/gu, '\n');
  const lines = normalized.split('\n');

  let inToc = false;
  let tocBlankRun = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (TOC_HEADING_RE.test(trimmed)) {
      inToc = true;
      tocBlankRun = 0;
      continue;
    }

    if (inToc) {
      if (trimmed === '') {
        tocBlankRun += 1;
        if (tocBlankRun >= 2) inToc = false;
        continue;
      }
      tocBlankRun = 0;
      if (TOC_PAGE_REF_RE.test(line)) {
        continue;
      }
      // A form-feed or major non-TOC heading exits TOC mode.
      if (
        trimmed.includes('\f') ||
        /^(?:INTRODUCTION|THE\s+BONDS|THE\s+DISTRICT|BOARD\s+OF)\b/iu.test(trimmed)
      ) {
        inToc = false;
      } else {
        continue;
      }
    }

    const cleanForMatch = trimmed.replace(/^\f+/u, '').trim();
    if (cleanForMatch === '' || TOC_PAGE_REF_RE.test(line)) {
      continue;
    }

    if (APPENDIX_CUTOFF_PATTERNS.some((re) => re.test(cleanForMatch))) {
      return lines.slice(0, i).join('\n').trimEnd();
    }
  }

  return normalized;
}

function mapCdiacUnitKind(issuerType: string | null | undefined): DirectoryUnitKind {
  const normalized = normalizeEligibleIssuerType(issuerType);
  if (normalized === 'K-12 School District' || normalized === 'Community College District') {
    return 'school_district';
  }
  return 'special_district';
}

function normalizeCaBoardHeadingsForParser(mainText: string): string {
  return mainText.replace(
    /^(\s*)(?:district\s+)?governing\s+board(?:\s+of\s+(?:trustees|education|directors))?(\s*(?:[-–—:]|\([^)]*\))?\s*)$/gimu,
    '$1Board of Trustees$2',
  );
}

function isStrictlyUnexpired(row: BondOfficialRosterRow, referenceDate: string): boolean {
  if (row.termEnd === null) return false;
  if (row.termEndPrecision === 'year') {
    return isTermEndAfterToday(row.termEnd.slice(0, 4), referenceDate);
  }
  return isTermEndAfterToday(row.termEnd, referenceDate);
}

export type ParseCdiacBondOfficialsMeta = {
  readonly issuerName: string;
  readonly issuerType: string;
  readonly county?: string | null;
  readonly saleDate?: string | null;
  readonly lastElectionDate?: string | null;
  readonly sourceUrl: string;
  readonly today: string;
};

export type ParseCdiacBondOfficialsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly parsedOs: ParseBondOsResult;
  readonly mainTextCharCount: number;
  readonly truncatedAppendixChars: number;
  readonly droppedMissingTermEnd: number;
  readonly droppedContact: number;
};

/**
 * Extracts unexpired governing-board officials from a California CDIAC Official Statement text.
 * - Slices off annexed financial audit appendices first via `sliceMainOfficialStatementText`.
 * - Delegates table parsing to `parseBondOfficialStatementRoster` in `../bond-official-statements.ts`.
 * - Keeps ONLY rows with explicit unexpired `termEnd > today`.
 * - Converts results to contact-free `DirectoryRow[]`.
 */
export function parseCdiacBondOfficials(
  osText: string,
  meta: ParseCdiacBondOfficialsMeta,
): ParseCdiacBondOfficialsResult {
  const mainText = sliceMainOfficialStatementText(osText);
  const truncatedAppendixChars = Math.max(0, osText.length - mainText.length);
  let preScrubbedPiiLines = 0;
  const scrubbedMainText = mainText
    .split('\n')
    .map((line) => {
      const res = stripBondContactPii(line);
      if (res.stripped) preScrubbedPiiLines += 1;
      return res.cleaned.replace(/\(\s*[,;:\s-]*\)/gu, '');
    })
    .join('\n');
  const parserInput = normalizeCaBoardHeadingsForParser(scrubbedMainText);

  const saleDate = meta.saleDate ?? extractSaleDateFromOsText(mainText);
  const parsedOs = parseBondOfficialStatementRoster(parserInput, {
    today: meta.today,
    issuerName: meta.issuerName,
    state: 'CA',
    saleDate,
    lastElectionDate: meta.lastElectionDate ?? null,
    documentUrl: meta.sourceUrl,
  });

  const unitKind = mapCdiacUnitKind(meta.issuerType);
  const unitName = stripBondContactPii(words(meta.issuerName)).cleaned;
  const county =
    meta.county !== undefined && meta.county !== null && !containsAnyPii(meta.county)
      ? stripBondContactPii(words(meta.county)).cleaned || null
      : null;

  let droppedMissingTermEnd = 0;
  const rawRows: DirectoryRow[] = [];

  for (const rec of parsedOs.records) {
    if (!isStrictlyUnexpired(rec, meta.today)) {
      droppedMissingTermEnd += 1;
      continue;
    }

    const holder = holderName(rec.name);
    if (holder === null) continue;

    const cleanBody = stripBondContactPii(rec.bodyName).cleaned;
    const cleanRole = rec.role !== null ? stripBondContactPii(rec.role).cleaned || null : null;
    const quote = words(
      `${cleanBody}: ${holder.full}${cleanRole !== null ? `, ${cleanRole}` : ''} (Term Expires ${rec.termEnd ?? ''})`,
    );

    rawRows.push(
      directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'CA',
          name: unitName,
          kind: unitKind,
          county,
        },
        officeTitle: cleanRole ?? cleanBody,
        bodyName: cleanBody,
        holder,
        role: cleanRole,
        termEnd: rec.termEnd,
        selection: 'elected',
        asOf: rec.saleDate,
        readOn: meta.today,
        sourceUrl: meta.sourceUrl,
        quote,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    parsedOs,
    mainTextCharCount: mainText.length,
    truncatedAppendixChars,
    droppedMissingTermEnd,
    droppedContact: cleaned.droppedContact + parsedOs.counts.piiLinesScrubbed + preScrubbedPiiLines,
  };
}

export type ReadCaCdiacBondStatementsOptions = {
  /** Pre-loaded CDIAC issuance sales records (or omit to fetch from `salesExportUrl`). */
  readonly records?: readonly CdiacRawIssuanceRecord[];
  /** CDIAC sales export JSON endpoint (used when `records` is omitted). */
  readonly salesExportUrl?: string;
  /** Lookback window in calendar months (default `24`). */
  readonly lookbackMonths?: number;
  /** Maximum number of issuances processed in one run. */
  readonly maxIssuances?: number;
  /** Builds the fresh per-document signed download request URL for a single CDIAC docId. */
  readonly buildDocumentRequestUrl?: (docId: string, issuance: CdiacEligibleIssuance) => string;
  /** Optional custom PDF-to-text extractor for unit testing. */
  readonly extractPdfTextFn?: (bytes: Uint8Array, sourceUrl: string) => Promise<string>;
};

const SignedDownloadUrlSchema = z.object({
  url: z.string().optional(),
  signedUrl: z.string().optional(),
  downloadUrl: z.string().optional(),
});

function isAllowedCdiacHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_CDIAC_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAllowedSignedStorageOrCdiacUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      ALLOWED_CDIAC_HOSTS.has(host) ||
      host.endsWith('.treasurer.ca.gov') ||
      host.endsWith('.blob.core.windows.net') ||
      host.endsWith('.amazonaws.com')
    );
  } catch {
    return false;
  }
}

function isPdfBytes(bytes: Uint8Array, contentType: string | null): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('pdf')) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

/**
 * Reads California CDIAC DebtWatch Official Statements sequentially, requesting ONE fresh
 * pre-signed Official Statement PDF URL at a time (never batching or caching pre-signed URLs),
 * slicing off annexed financial audit appendices, extracting unexpired governing-board members via
 * `bond-official-statements.ts`, and stripping all contact PII in memory.
 */
export async function readCaCdiacBondStatements(
  ctx: RunContext,
  opts: ReadCaCdiacBondStatementsOptions = {},
): Promise<DirectoryRead> {
  const directory = SOURCE_IDS[0];
  let rawRecords: readonly CdiacRawIssuanceRecord[];
  let documents = 0;

  if (opts.records !== undefined) {
    rawRecords = opts.records;
  } else {
    const exportUrl =
      opts.salesExportUrl ?? `${CA_CDIAC_BASE_URL}api/issuances?state=CA&status=Sold`;
    if (!isAllowedCdiacHost(exportUrl)) {
      return { kind: 'refused', directory, url: exportUrl, status: null };
    }
    const res = await ctx.fetcher.fetch({
      url: exportUrl,
      class: 'adapter',
      state: 'CA',
      maxBytes: MAX_JSON_BYTES,
      followRedirect: isAllowedCdiacHost,
    });
    if (res.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: exportUrl };
    }
    if (res.kind !== 'ok') {
      return readFailure(directory, failureOf(exportUrl, res));
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      return { kind: 'fetch_error', directory, url: exportUrl };
    }
    documents += 1;
    try {
      const parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
      if (!Array.isArray(parsed)) {
        return { kind: 'format', directory, url: exportUrl };
      }
      rawRecords = parsed as readonly CdiacRawIssuanceRecord[];
    } catch {
      return { kind: 'format', directory, url: exportUrl };
    }
  }

  const eligible = filterCdiacIssuances(rawRecords, {
    today: ctx.today,
    ...(opts.lookbackMonths !== undefined ? { lookbackMonths: opts.lookbackMonths } : {}),
  });

  const limit = opts.maxIssuances ?? eligible.length;
  const targets = eligible.slice(0, Math.max(0, limit));

  const buildDocUrl =
    opts.buildDocumentRequestUrl ??
    ((docId: string) => `${CA_CDIAC_BASE_URL}api/documents/${encodeURIComponent(docId)}/download`);

  const extractTextFn =
    opts.extractPdfTextFn ??
    (async (bytes: Uint8Array, sourceUrl: string) => {
      const pdf = await extractPdfText(bytes, sourceUrl);
      return pdf.text;
    });

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let droppedContact = 0;

  // Strictly sequential: resolve and download ONE pre-signed Official Statement at a time.
  for (const issuance of targets) {
    let docId = issuance.osDocumentId;

    if (docId === null) {
      if (!isAllowedCdiacHost(issuance.detailUrl)) {
        failed.push(issuance.detailUrl);
        continue;
      }
      const detailRes = await ctx.fetcher.fetch({
        url: issuance.detailUrl,
        class: 'adapter',
        state: 'CA',
        maxBytes: MAX_JSON_BYTES,
        followRedirect: isAllowedCdiacHost,
      });
      if (detailRes.kind !== 'ok') {
        const failure = failureOf(issuance.detailUrl, detailRes);
        if (failure.kind === 'refused') refused.push(issuance.detailUrl);
        else failed.push(issuance.detailUrl);
        continue;
      }
      const detailBytes = await ctx.bucket.getBytes(detailRes.cacheKey);
      if (detailBytes === null) {
        failed.push(issuance.detailUrl);
        continue;
      }
      documents += 1;
      docId = extractCdiacOfficialStatementDocId(Buffer.from(detailBytes).toString('utf8'));
      if (docId === null) continue;
    }

    const requestUrl = buildDocUrl(docId, issuance);
    if (!isAllowedCdiacHost(requestUrl)) {
      failed.push(requestUrl);
      continue;
    }

    // Fetch a fresh signed URL or direct PDF for this ONE issuance right before download.
    const docRes = await ctx.fetcher.fetch({
      url: requestUrl,
      class: 'adapter',
      state: 'CA',
      maxBytes: MAX_PDF_BYTES,
      followRedirect: isAllowedSignedStorageOrCdiacUrl,
    });
    if (docRes.kind !== 'ok') {
      const failure = failureOf(requestUrl, docRes);
      if (failure.kind === 'refused') refused.push(issuance.detailUrl);
      else failed.push(issuance.detailUrl);
      continue;
    }
    const firstBytes = await ctx.bucket.getBytes(docRes.cacheKey);
    if (firstBytes === null) {
      failed.push(issuance.detailUrl);
      continue;
    }

    let pdfBytes: Uint8Array | null = null;
    if (isPdfBytes(firstBytes, docRes.contentType)) {
      pdfBytes = firstBytes;
    } else {
      // CDIAC returned a short-lived signed URL JSON payload -> download immediately, never cache.
      try {
        const jsonPayload = JSON.parse(Buffer.from(firstBytes).toString('utf8')) as unknown;
        const parsedSigned = SignedDownloadUrlSchema.safeParse(jsonPayload);
        const signedUrl = parsedSigned.success
          ? (parsedSigned.data.signedUrl ??
            parsedSigned.data.downloadUrl ??
            parsedSigned.data.url ??
            null)
          : null;
        if (signedUrl === null || !isAllowedSignedStorageOrCdiacUrl(signedUrl)) {
          failed.push(issuance.detailUrl);
          continue;
        }
        const signedPdfRes = await ctx.fetcher.fetch({
          url: signedUrl,
          class: 'adapter',
          state: 'CA',
          maxBytes: MAX_PDF_BYTES,
          expectedKind: 'pdf',
          followRedirect: isAllowedSignedStorageOrCdiacUrl,
        });
        if (signedPdfRes.kind !== 'ok') {
          const failure = failureOf(issuance.detailUrl, signedPdfRes);
          if (failure.kind === 'refused') refused.push(issuance.detailUrl);
          else failed.push(issuance.detailUrl);
          continue;
        }
        pdfBytes = await ctx.bucket.getBytes(signedPdfRes.cacheKey);
      } catch {
        failed.push(issuance.detailUrl);
        continue;
      }
    }

    if (pdfBytes === null) {
      failed.push(issuance.detailUrl);
      continue;
    }
    documents += 1;

    const fullText = await extractTextFn(pdfBytes, issuance.detailUrl);
    // Record the stable CDIAC issue URL as sourceUrl (never an expiring pre-signed URL).
    const parsed = parseCdiacBondOfficials(fullText, {
      issuerName: issuance.issuerName,
      issuerType: issuance.issuerType,
      county: issuance.county,
      saleDate: issuance.saleDate,
      sourceUrl: issuance.detailUrl,
      today: ctx.today,
    });

    droppedContact += parsed.droppedContact;
    rows.push(...parsed.rows);
  }

  const cleaned = cleanRows(rows);
  droppedContact += cleaned.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
