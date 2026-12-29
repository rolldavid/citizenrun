// Federal Audit Clearinghouse (FAC) Single Audit local-government roster adapter.
// Reads the FAC General index (bulk CSV or PostgREST API filtered to Local entities), resolves
// Single Audit report PDF URLs, and pipes each PDF through the unified officer-page extractor.
// All auditee/auditor contact PII fields are dropped immediately in memory.
import { Readable } from 'node:stream';
import { z } from 'zod';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import {
  countsOf,
  failureOf,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
} from '../state-local-rosters/types.ts';
import {
  containsAnyPii,
  extractOfficersFromPdfBytes,
  normalizeAuditDate,
  type AuditOfficerExtractOptions,
  type AuditOfficerExtractionResult,
} from './officer-page-extract.ts';

export const SOURCE_IDS = ['fac-single-audit'] as const;

export const FAC_SINGLE_AUDITS_KEY = 'fac-single-audits';
export const FAC_GENERAL_API_URL = 'https://api.fac.gov/general';
export const FAC_REPORT_PDF_BASE_URL = 'https://app.fac.gov/dissemination/report/pdf';
export const FAC_PDF_HOST = 'app.fac.gov';

const MAX_INDEX_BYTES = 100_000_000;
const MAX_REPORT_PDF_BYTES = 25_000_000;
const REPORT_ID_RE = /^[A-Za-z0-9_-]{6,64}$/u;
const VALID_STATES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((s) => s.code));

export type AuditBoardKindBucket =
  'city_or_town' | 'county' | 'school' | 'special_district' | 'township';

/**
 * Verified state-by-unit-kind cells whose Single Audit reports reliably print the whole governing
 * board (`follow` verdicts from empirical nationwide audit sampling). Cells marked `do not read`,
 * `mixed`, `heads only`, or `not measured` are skipped by default.
 */
export const FAC_FOLLOW_STATE_KINDS: ReadonlySet<string> = new Set([
  'AL:school',
  'AZ:city_or_town',
  'AZ:school',
  'CA:school',
  'IA:city_or_town',
  'IA:county',
  'IA:school',
  'IA:township',
  'ID:city_or_town',
  'KY:county',
  'LA:city_or_town',
  'MI:county',
  'MN:city_or_town',
  'MN:county',
  'MN:school',
  'MS:city_or_town',
  'MT:city_or_town',
  'MT:county',
  'MT:school',
  'MT:special_district',
  'NC:city_or_town',
  'ND:school',
  'NJ:school',
  'NM:school',
  'OK:school',
  'OR:city_or_town',
  'OR:school',
  'OR:special_district',
  'SC:school',
  'SD:city_or_town',
  'SD:school',
  'TN:school',
  'VA:city_or_town',
  'WV:city_or_town',
  'WV:county',
]);

/** Maps a `DirectoryUnitKind` to its nationwide audit sampling bucket. */
export function auditKindBucketOf(kind: DirectoryUnitKind): AuditBoardKindBucket | null {
  switch (kind) {
    case 'city':
    case 'town':
    case 'village':
    case 'borough':
    case 'municipality':
      return 'city_or_town';
    case 'county':
    case 'parish':
      return 'county';
    case 'school_district':
      return 'school';
    case 'special_district':
      return 'special_district';
    case 'township':
      return 'township';
    case 'state':
      return null;
  }
}

/** True when `(state, unitKind)` has a verified `follow` verdict for reading Single Audit board pages. */
export function isFacFollowCell(state: string, unitKind: DirectoryUnitKind): boolean {
  const bucket = auditKindBucketOf(unitKind);
  if (bucket === null) return false;
  return FAC_FOLLOW_STATE_KINDS.has(`${state.trim().toUpperCase()}:${bucket}`);
}

export type FacAuditIndexEntry = {
  readonly reportId: string;
  readonly auditYear: number;
  readonly fyEndDate: string | null;
  readonly facAcceptedDate: string | null;
  readonly auditeeName: string;
  readonly auditeeState: string;
  readonly auditeeCity: string | null;
  readonly auditeeCounty: string | null;
  readonly unitKind: DirectoryUnitKind;
  readonly auditeeEin: string | null;
  readonly auditeeUei: string | null;
  readonly reportPdfUrl: string;
};

/** Builds the FAC Single Audit report PDF URL for a validated `reportId`. */
export function facReportPdfUrl(reportId: string): string | null {
  const clean = reportId.trim();
  if (!REPORT_ID_RE.test(clean)) return null;
  return `${FAC_REPORT_PDF_BASE_URL}/${encodeURIComponent(clean)}`;
}

/** Builds a FAC PostgREST General index query URL filtered to local governments (`entity_type=eq.Local`). */
export function facLocalApiUrl(opts?: {
  readonly auditYear?: number;
  readonly state?: string;
  readonly limit?: number;
  readonly offset?: number;
}): string {
  const params = new URLSearchParams();
  params.set('entity_type', 'eq.Local');
  params.set(
    'select',
    [
      'report_id',
      'audit_year',
      'fy_end_date',
      'fac_accepted_date',
      'auditee_name',
      'auditee_state',
      'auditee_city',
      'auditee_ein',
      'auditee_uei',
      'entity_type',
    ].join(','),
  );
  if (opts?.auditYear !== undefined) {
    params.set('audit_year', `eq.${String(opts.auditYear)}`);
  }
  if (opts?.state !== undefined) {
    const upper = opts.state.trim().toUpperCase();
    if (VALID_STATES.has(upper)) {
      params.set('auditee_state', `eq.${upper}`);
    }
  }
  if (opts?.limit !== undefined && opts.limit > 0) {
    params.set('limit', String(opts.limit));
  }
  if (opts?.offset !== undefined && opts.offset >= 0) {
    params.set('offset', String(opts.offset));
  }
  return `${FAC_GENERAL_API_URL}?${params.toString()}`;
}

/** True when a FAC entity type field indicates a local government unit. */
export function isFacLocalEntity(entityType: string | null | undefined): boolean {
  if (entityType === null || entityType === undefined) return false;
  const norm = words(entityType).toLowerCase();
  return (
    norm === 'local' ||
    norm === 'local government' ||
    norm === 'local_government' ||
    norm === 'municipality' ||
    norm === 'county' ||
    norm === 'township' ||
    norm === 'special district' ||
    norm === 'school district'
  );
}

/** Infers a DirectoryUnitKind from an auditee's legal name. */
export function inferFacUnitKind(auditeeName: string): DirectoryUnitKind {
  const lower = auditeeName.toLowerCase();
  if (
    /\b(?:school\s+district|public\s+schools|unified\s+school|independent\s+school|board\s+of\s+education|isd|usd|cusd|ccsd|ufsd)\b/u.test(
      lower,
    )
  ) {
    return 'school_district';
  }
  if (
    /\b(?:fire\s+(?:protection\s+)?district|water\s+(?:and\s+(?:sewer|sanitation)\s+)?district|sanitary\s+district|sewer\s+district|cemetery\s+district|ambulance\s+district|hospital\s+district|library\s+district|park\s+district|road\s+district|drainage\s+district|irrigation\s+district|conservation\s+district|transit\s+(?:district|authority)|utility\s+district|port\s+(?:district|authority)|housing\s+authority|special\s+district|metropolitan\s+district|911\s+district)\b/u.test(
      lower,
    )
  ) {
    return 'special_district';
  }
  if (/\b(?:county|parish)\b/u.test(lower)) return 'county';
  if (/\btownship\b/u.test(lower)) return 'township';
  if (/\bvillage\b/u.test(lower)) return 'village';
  if (/\bborough\b/u.test(lower)) return 'borough';
  if (/\btown\b/u.test(lower)) return 'town';
  if (/\bcity\b/u.test(lower)) return 'city';
  return 'municipality';
}

function cleanOptionalId(raw: string | null | undefined, pattern: RegExp): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.trim().replace(/-/gu, '');
  return pattern.test(cleaned) ? cleaned : null;
}

function buildEntry(raw: {
  readonly reportId: string | null | undefined;
  readonly auditYear: string | number | null | undefined;
  readonly fyEndDate: string | null | undefined;
  readonly facAcceptedDate: string | null | undefined;
  readonly auditeeName: string | null | undefined;
  readonly auditeeState: string | null | undefined;
  readonly auditeeCity: string | null | undefined;
  readonly auditeeCounty?: string | null | undefined;
  readonly auditeeEin: string | null | undefined;
  readonly auditeeUei: string | null | undefined;
  readonly entityType: string | null | undefined;
}): FacAuditIndexEntry | null {
  if (!isFacLocalEntity(raw.entityType)) return null;
  const reportId = (raw.reportId ?? '').trim();
  const reportPdfUrl = facReportPdfUrl(reportId);
  if (reportPdfUrl === null) return null;

  const auditeeName = words(raw.auditeeName ?? '');
  if (auditeeName === '' || containsAnyPii(auditeeName)) return null;

  const auditeeState = (raw.auditeeState ?? '').trim().toUpperCase();
  if (!VALID_STATES.has(auditeeState)) return null;

  const yearNum =
    typeof raw.auditYear === 'number'
      ? raw.auditYear
      : Number.parseInt((raw.auditYear ?? '').trim(), 10);
  if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) return null;

  const fyEndDate = normalizeAuditDate(raw.fyEndDate);
  const facAcceptedDate = normalizeAuditDate(raw.facAcceptedDate);
  const rawCity = words(raw.auditeeCity ?? '');
  const auditeeCity = rawCity !== '' && !containsAnyPii(rawCity) ? rawCity : null;
  const rawCounty = words(raw.auditeeCounty ?? '');
  const auditeeCounty = rawCounty !== '' && !containsAnyPii(rawCounty) ? rawCounty : null;

  return {
    reportId,
    auditYear: yearNum,
    fyEndDate,
    facAcceptedDate,
    auditeeName,
    auditeeState,
    auditeeCity,
    auditeeCounty,
    unitKind: inferFacUnitKind(auditeeName),
    auditeeEin: cleanOptionalId(raw.auditeeEin, /^\d{9}$/u),
    auditeeUei: cleanOptionalId(raw.auditeeUei, /^[A-Z0-9]{12}$/iu)?.toUpperCase() ?? null,
    reportPdfUrl,
  };
}

const FacApiRowSchema = z.object({
  report_id: z.string(),
  audit_year: z.union([z.number(), z.string()]),
  fy_end_date: z.string().nullable().optional(),
  fac_accepted_date: z.string().nullable().optional(),
  auditee_name: z.string().nullable().optional(),
  auditee_state: z.string().nullable().optional(),
  auditee_city: z.string().nullable().optional(),
  auditee_ein: z.string().nullable().optional(),
  auditee_uei: z.string().nullable().optional(),
  entity_type: z.string().nullable().optional(),
});

const FacApiResponseSchema = z.array(FacApiRowSchema);

/**
 * Parses JSON from `https://api.fac.gov/general?entity_type=eq.Local`.
 * Strips any contact, address, phone, email, or auditor fields immediately in memory.
 */
export function parseFacGeneralApiJson(json: unknown): readonly FacAuditIndexEntry[] {
  const parsed = FacApiResponseSchema.safeParse(json);
  if (!parsed.success) return [];
  const entries: FacAuditIndexEntry[] = [];
  for (const row of parsed.data) {
    const entry = buildEntry({
      reportId: row.report_id,
      auditYear: row.audit_year,
      fyEndDate: row.fy_end_date ?? null,
      facAcceptedDate: row.fac_accepted_date ?? null,
      auditeeName: row.auditee_name ?? null,
      auditeeState: row.auditee_state ?? null,
      auditeeCity: row.auditee_city ?? null,
      auditeeEin: row.auditee_ein ?? null,
      auditeeUei: row.auditee_uei ?? null,
      entityType: row.entity_type ?? null,
    });
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

/**
 * Parses a FAC General bulk CSV (`<year>-ay-general.csv`) into local-government audit entries.
 * Only structural metadata columns are read; all contact/PII columns are ignored and never retained.
 */
export async function parseFacGeneralCsv(
  input: string | Readable,
): Promise<readonly FacAuditIndexEntry[]> {
  const stream = typeof input === 'string' ? Readable.from([input]) : input;
  const entries: FacAuditIndexEntry[] = [];
  let headerMap: Map<string, number> | null = null;

  for await (const { record } of readDelimited(stream, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headerMap === null) {
      headerMap = new Map(record.map((col, idx) => [col.trim().toLowerCase(), idx]));
      continue;
    }
    const get = (...names: readonly string[]): string | null => {
      for (const name of names) {
        const idx = headerMap?.get(name);
        if (idx !== undefined) {
          const val = record[idx];
          if (val !== undefined && val.trim() !== '') return val;
        }
      }
      return null;
    };

    const entry = buildEntry({
      reportId: get('report_id', 'dbkey'),
      auditYear: get('audit_year'),
      fyEndDate: get('fy_end_date', 'fyenddate'),
      facAcceptedDate: get('fac_accepted_date', 'date_accepted'),
      auditeeName: get('auditee_name'),
      auditeeState: get('auditee_state', 'state'),
      auditeeCity: get('auditee_city', 'city'),
      auditeeCounty: get('auditee_county', 'county'),
      auditeeEin: get('auditee_ein', 'ein'),
      auditeeUei: get('auditee_uei', 'uei'),
      entityType: get('entity_type', 'auditee_entity_type'),
    });
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

export type ReadFacSingleAuditsOptions = {
  /** Pre-loaded index entries (e.g. from bulk CSV); when omitted, fetches the FAC API index. */
  readonly entries?: readonly FacAuditIndexEntry[];
  readonly auditYear?: number;
  readonly state?: string;
  readonly apiKey?: string | null;
  readonly maxReports?: number;
  /** When true, reads all cells regardless of `FAC_FOLLOW_STATE_KINDS` (defaults to `false`: `follow` cells only). */
  readonly allowUnfollowedCells?: boolean;
  /** Resolves the most recent election date (`YYYY-MM-DD`) for an audit entry. */
  readonly resolveLastElectionDate: (entry: FacAuditIndexEntry) => string | null;
  /** Optional resolver for the governing board's known seat count; any longer list is refused. */
  readonly resolveBoardSize?: (entry: FacAuditIndexEntry) => number | null;
  /** Optional custom PDF extractor for testing or alternate PDF decoders. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
};

function isAllowedFacPdfUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === FAC_PDF_HOST;
  } catch {
    return false;
  }
}

/**
 * Reads FAC Single Audit local-government PDFs and extracts governing-board officers via
 * `extractOfficersFromPdfBytes`, enforcing post-election freshness and appointed-board rejection.
 */
export async function readFacSingleAudits(
  ctx: RunContext,
  options: ReadFacSingleAuditsOptions,
): Promise<DirectoryRead> {
  const directory = FAC_SINGLE_AUDITS_KEY;
  let entries: readonly FacAuditIndexEntry[];

  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    const url = facLocalApiUrl({
      ...(options.auditYear !== undefined ? { auditYear: options.auditYear } : {}),
      ...(options.state !== undefined ? { state: options.state } : {}),
      ...(options.maxReports !== undefined ? { limit: options.maxReports } : {}),
    });
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.apiKey !== undefined && options.apiKey !== null && options.apiKey !== '') {
      headers['X-Api-Key'] = options.apiKey;
    }
    const indexRes = await ctx.fetcher.fetch({
      url,
      class: 'api',
      headers,
      maxBytes: MAX_INDEX_BYTES,
      ...(options.state !== undefined ? { state: options.state } : {}),
    });
    if (indexRes.kind === 'not_modified') return { kind: 'fetch_error', directory, url };
    if (indexRes.kind !== 'ok') return readFailure(directory, failureOf(url, indexRes));
    const indexBytes = await ctx.bucket.getBytes(indexRes.cacheKey);
    if (indexBytes === null) return { kind: 'fetch_error', directory, url };
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(indexBytes).toString('utf8'));
    } catch {
      return { kind: 'format', directory, url };
    }
    entries = parseFacGeneralApiJson(json);
    if (entries.length === 0) return { kind: 'format', directory, url };
  }

  const eligibleEntries =
    options.allowUnfollowedCells === true
      ? entries
      : entries.filter((entry) => isFacFollowCell(entry.auditeeState, entry.unitKind));
  const limit = options.maxReports ?? eligibleEntries.length;
  const targets = eligibleEntries.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractOfficersFromPdfBytes;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedFacPdfUrl(entry.reportPdfUrl)) {
      failed.push(entry.reportPdfUrl);
      continue;
    }

    const pdfRes = await ctx.fetcher.fetch({
      url: entry.reportPdfUrl,
      class: 'dataset',
      state: entry.auditeeState,
      maxBytes: MAX_REPORT_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedFacPdfUrl,
    });

    if (pdfRes.kind === 'not_modified') {
      failed.push(entry.reportPdfUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      const failure = failureOf(entry.reportPdfUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(entry.reportPdfUrl);
      else failed.push(entry.reportPdfUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (bytes === null) {
      failed.push(entry.reportPdfUrl);
      continue;
    }

    documents += 1;
    const asOfDate = entry.fyEndDate ?? entry.facAcceptedDate;
    const boardSize = options.resolveBoardSize?.(entry) ?? null;
    const extracted = await extractPdf(bytes, {
      directory,
      unit: {
        state: entry.auditeeState,
        name: entry.auditeeName,
        kind: entry.unitKind,
        county: entry.auditeeCounty,
      },
      sourceUrl: entry.reportPdfUrl,
      today: ctx.today,
      asOfDate,
      lastElectionDate: options.resolveLastElectionDate(entry),
      scanTailPages: true,
      ...(boardSize !== null ? { boardSize } : {}),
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
