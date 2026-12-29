// New Mexico Office of the State Auditor (OSA) Financial Audit Official Roster adapter.
// Reads the yearly OSA audit report index (`GetAuditReportList`), takes ONLY Financial Audit
// filings (never Special Reports or Tier Certifications), detects pending-to-reported transitions
// against a prior list snapshot because `DateSubmitted` always prints `2000-01-01`, fetches detail
// metadata keeping ONLY `FinalReportFileGUID` and `DateOfWebRelease` (never storing staff names or
// email addresses from the detail response), resolves the signed PDF URL, enforces a 25 MB file
// size ceiling, and extracts the Official Roster (pages 3 to 18) via `officer-page-extract.ts`.
//
// Critical guards:
// - Audit rosters lag 2 to 6 months behind publication (as of June 30 or March 31): registered as
//   a fallback/corroboration directory in stage 9 so newer election results and official pages
//   always take precedence.
// - County commissions turn over on 2027-01-01: county commission rows from June 2026 (or any
//   pre-2027-01-01) audit are never emitted.
// - Soil & Water Conservation Districts print up to 7 members (5 elected + up to 2 appointed by
//   the state commission, unmarked under NMSA 73-20-37): explicit appointed/Position 6-7 rows are
//   dropped, and unmarked 6-7 member boards are never stamped as all elected.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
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

export const SOURCE_IDS = ['nm-osa-rosters'] as const;

export const NM_OSA_ROSTERS_KEY = 'nm-osa-rosters';
export const NM_OSA_API_BASE = 'https://4re1892e77.execute-api.us-west-2.amazonaws.com/prod';
export const NM_OSA_PORTAL_URL = 'https://osaconnect.osa.nm.gov/auditReportSearch.html';

/** Ceiling on downloaded audit PDF size so oversized filings (e.g., > 25 MB) are skipped cleanly. */
export const MAX_NM_OSA_PDF_BYTES = 25_000_000;
const MAX_JSON_BYTES = 10_000_000;
/** Official Roster pages stand in the front matter (pages 3 to 18); scan up to page 20. */
export const NM_OSA_MAX_ROSTER_PAGES = 20;
/** New Mexico county commissions turn over on 2027-01-01; never load them from pre-2027 audits. */
export const NM_COUNTY_COMMISSION_TURNOVER_DATE = '2027-01-01';
/** Statutory number of elected supervisors on a New Mexico Soil & Water Conservation District board. */
export const NM_SWCD_ELECTED_SEATS = 5;

const NM_OSA_API_HOST = '4re1892e77.execute-api.us-west-2.amazonaws.com';
const NM_OSA_PORTAL_HOST = 'osaconnect.osa.nm.gov';

export type NmOsaAuditListEntry = {
  readonly type: string;
  readonly firmWorkflowId: string;
  readonly entityName: string;
  readonly entityNumber: string;
  readonly fiscalYear: number;
  readonly reportType: string;
  readonly isPending: boolean;
  readonly isFinancialAudit: boolean;
  readonly unitKind: DirectoryUnitKind;
  readonly fyEndDate: string;
};

/** Safe subset of the detail response: staff names and mailboxes are discarded immediately. */
export type NmOsaAuditDetail = {
  readonly finalReportFileGuid: string;
  readonly dateOfWebRelease: string | null;
  readonly fiscalYear: number | null;
};

export type NmSwcdGuardResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unverifiedRows: readonly DirectoryRow[];
  readonly droppedAppointedSlots: number;
  readonly heldAmbiguousCount: number;
};

/**
 * Builds the `GetAuditReportList` URL for a fiscal year.
 * All seven query parameters must be present or the OSA endpoint returns an empty list.
 */
export function buildNmOsaListUrl(fiscalYear: number): string {
  const fy = String(Math.trunc(fiscalYear));
  return (
    `${NM_OSA_API_BASE}/GetAuditReportList` +
    `?searchTerm=` +
    `&financialStatementOpinion=` +
    `&opinionForMajorFederalPrograms=` +
    `&fyInit=${encodeURIComponent(fy)}` +
    `&fyEnd=${encodeURIComponent(fy)}` +
    `&summary=1`
  );
}

/** Builds the `GetAuditReportDetails` URL for one audit workflow record. */
export function buildNmOsaDetailUrl(type: string, firmWorkflowId: string): string {
  return (
    `${NM_OSA_API_BASE}/GetAuditReportDetails` +
    `?type=${encodeURIComponent(type)}` +
    `&FirmWorkflowID=${encodeURIComponent(firmWorkflowId)}`
  );
}

/** Builds the `GetPublicRealFileLink` URL to obtain a signed S3 PDF download URL. */
export function buildNmOsaSignedLinkUrl(fileGuid: string): string {
  return `${NM_OSA_API_BASE}/GetPublicRealFileLink?GUID=${encodeURIComponent(fileGuid)}`;
}

/**
 * True ONLY for yearly Financial Audit reports (including `Financial Audit/Agreed-Upon Procedures`).
 * Strictly excludes `Special Report`, `Tier Certification`, `Separate Cover Single Audit`, and
 * blank pending rows.
 */
export function isNmOsaFinancialAuditType(reportType: string | null | undefined): boolean {
  const clean = words(reportType ?? '').toLowerCase();
  if (clean === '') return false;
  if (/special\s+report|tier\s+certification|single\s+audit/u.test(clean)) return false;
  return clean === 'financial audit' || clean.startsWith('financial audit/');
}

/** Maps a New Mexico local entity name into a canonical `DirectoryUnitKind`. */
export function mapNmOsaUnitKind(entityName: string): DirectoryUnitKind {
  const lower = words(entityName).toLowerCase();
  if (
    /\b(?:municipal\s+schools?|public\s+schools?|consolidated\s+schools?|independent\s+schools?|school\s+district)\b/u.test(
      lower,
    )
  ) {
    return 'school_district';
  }
  if (
    /\bcounty\b/u.test(lower) &&
    !/\b(?:district|authority|hospital|college|schools?|water|flood|conservation)\b/u.test(lower)
  ) {
    return 'county';
  }
  if (/^village\s+of\b|\bvillage$/u.test(lower)) return 'village';
  if (/^town\s+of\b|\btown$/u.test(lower)) return 'town';
  if (/^city\s+of\b|\bcity$/u.test(lower)) return 'city';
  if (
    /\b(?:soil\s*(?:&|and)\s*water|conservation\s+district|irrigation\s+district|flood\s+control|water\s+(?:and|&)\s+sanitation|hospital\s+district|junior\s+college|community\s+college|conservancy\s+district|watershed\s+district|mutual\s+domestic|authority|district)\b/u.test(
      lower,
    )
  ) {
    return 'special_district';
  }
  return 'municipality';
}

/** True when `entityName` refers to a New Mexico Soil & Water Conservation District. */
export function isNmSoilConservationDistrict(entityName: string): boolean {
  return /\bsoil\s*(?:&|and)\s*water\s+conservation\s+district\b|\bswcd\b/iu.test(entityName);
}

/** Normalizes a New Mexico entity name (stripping leading `City of` / `Village of` / `Town of`). */
export function normalizeNmOsaUnitName(entityName: string, kind: DirectoryUnitKind): string {
  const clean = words(entityName);
  if (kind === 'city' || kind === 'town' || kind === 'village') {
    return clean.replace(/^(?:city|town|village)\s+of\s+/iu, '').trim();
  }
  if (kind === 'county') {
    return clean.replace(/\s+county$/iu, '').trim();
  }
  return clean;
}

const NmOsaListRowSchema = z.object({
  type: z.string().optional().default('n'),
  FirmWorkFlowID: z.string().optional(),
  FirmWorkflowID: z.string().optional(),
  Name: z.string().nullable().optional(),
  CompleteName: z.string().nullable().optional(),
  Number: z.union([z.string(), z.number()]).nullable().optional(),
  FiscalYear: z.union([z.number(), z.string()]).nullable().optional(),
  ReportType: z.string().nullable().optional(),
  reportType: z.string().nullable().optional(),
});

/**
 * Parses the JSON array returned by `GetAuditReportList`.
 * Ignores `DateSubmitted` (which always prints `2000-01-01`).
 */
export function parseNmOsaListResponse(json: unknown): NmOsaAuditListEntry[] | null {
  if (!Array.isArray(json)) return null;
  const out: NmOsaAuditListEntry[] = [];
  for (const item of json) {
    const parsed = NmOsaListRowSchema.safeParse(item);
    if (!parsed.success) continue;
    const row = parsed.data;
    const firmWorkflowId = words(row.FirmWorkFlowID ?? row.FirmWorkflowID ?? '');
    const entityName = words(row.CompleteName ?? row.Name ?? '');
    if (firmWorkflowId === '' || entityName === '' || containsAnyPii(entityName)) continue;

    const fiscalYear =
      typeof row.FiscalYear === 'number'
        ? row.FiscalYear
        : Number.parseInt((row.FiscalYear ?? '').trim(), 10);
    if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) continue;

    const reportType = words(row.ReportType ?? row.reportType ?? '');
    const isPending = reportType === '';
    const isFinancialAudit = isNmOsaFinancialAuditType(reportType);
    const unitKind = mapNmOsaUnitKind(entityName);
    const entityNumber =
      row.Number !== null && row.Number !== undefined ? words(String(row.Number)) : '';

    out.push({
      type: words(row.type) || 'n',
      firmWorkflowId,
      entityName,
      entityNumber,
      fiscalYear,
      reportType,
      isPending,
      isFinancialAudit,
      unitKind,
      fyEndDate: `${String(fiscalYear)}-06-30`,
    });
  }
  return out;
}

/**
 * Finds bodies that transitioned from pending (or absent) in yesterday's list snapshot to a
 * published Financial Audit in today's list. Because OSA's `DateSubmitted` always prints
 * `2000-01-01`, diffing snapshots is the authoritative way to discover newly released audits.
 */
export function diffNmOsaPendingToReported(
  previousList: readonly NmOsaAuditListEntry[],
  currentList: readonly NmOsaAuditListEntry[],
): NmOsaAuditListEntry[] {
  const prevByWorkflow = new Map<string, NmOsaAuditListEntry>();
  for (const prev of previousList) {
    prevByWorkflow.set(prev.firmWorkflowId, prev);
  }
  return currentList.filter((curr) => {
    if (!curr.isFinancialAudit) return false;
    const prev = prevByWorkflow.get(curr.firmWorkflowId);
    if (prev === undefined) return true;
    return prev.isPending || !prev.isFinancialAudit;
  });
}

const NmOsaDetailSchema = z.object({
  FinalReportFileGUID: z.string().nullable().optional(),
  DateOfWebRelease: z.string().nullable().optional(),
  FiscalYear: z.union([z.number(), z.string()]).nullable().optional(),
});

/**
 * Extracts ONLY `FinalReportFileGUID`, `DateOfWebRelease`, and `FiscalYear` from a
 * `GetAuditReportDetails` JSON payload. Never keeps reviewer/staff names or email addresses.
 */
export function parseNmOsaDetailResponse(json: unknown): NmOsaAuditDetail | null {
  const candidate: unknown = Array.isArray(json) ? json[0] : json;
  const parsed = NmOsaDetailSchema.safeParse(candidate);
  if (!parsed.success) return null;
  const guid = words(parsed.data.FinalReportFileGUID ?? '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(guid)) {
    return null;
  }
  const rawRelease = words(parsed.data.DateOfWebRelease ?? '');
  const releaseDay = rawRelease !== '' ? normalizeAuditDate(rawRelease.slice(0, 10)) : null;
  const dateOfWebRelease = releaseDay !== null && releaseDay !== '2000-01-01' ? releaseDay : null;

  const fyRaw = parsed.data.FiscalYear;
  const fyParsed =
    typeof fyRaw === 'number'
      ? fyRaw
      : typeof fyRaw === 'string'
        ? Number.parseInt(fyRaw.trim(), 10)
        : Number.NaN;
  const fiscalYear =
    Number.isInteger(fyParsed) && fyParsed >= 2000 && fyParsed <= 2100 ? fyParsed : null;

  return {
    finalReportFileGuid: guid,
    dateOfWebRelease,
    fiscalYear,
  };
}

/** Validates an OSA API or signed S3 download URL. */
export function isAllowedNmOsaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === NM_OSA_API_HOST ||
      host === NM_OSA_PORTAL_HOST ||
      host.endsWith('.s3.us-west-2.amazonaws.com') ||
      host === 's3.us-west-2.amazonaws.com'
    );
  } catch {
    return false;
  }
}

/** Parses and validates the JSON string URL returned by `GetPublicRealFileLink`. */
export function parseNmOsaSignedFileUrl(rawBody: string): string | null {
  const trimmed = rawBody.trim();
  if (trimmed === '') return null;
  let candidate = trimmed;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'string') {
      candidate = parsed.trim();
    } else if (
      parsed !== null &&
      typeof parsed === 'object' &&
      'url' in parsed &&
      typeof (parsed as { url?: unknown }).url === 'string'
    ) {
      candidate = (parsed as { url: string }).url.trim();
    }
  } catch {
    // Plain-text URL response is also accepted if valid HTTPS on an allowed host.
  }
  return isAllowedNmOsaUrl(candidate) ? candidate : null;
}

/** True when a row represents a county commission seat rather than a separate county officer. */
export function isNmCountyCommissionRow(row: DirectoryRow): boolean {
  if (row.unit.kind !== 'county') return false;
  const combined = `${row.officeTitle ?? ''} ${row.bodyName ?? ''}`.toLowerCase();
  return /\bcommissioner\b|\bcounty\s+commission\b|\bboard\s+of\s+county\s+commissioners\b/u.test(
    combined,
  );
}

/**
 * Drops county commission rows from pre-2027-01-01 audits because New Mexico county commissions
 * change on January 1, 2027 following the November 2026 election.
 */
export function filterNmCountyCommissionTurnover(
  rows: readonly DirectoryRow[],
  asOfDate: string | null,
): { readonly rows: readonly DirectoryRow[]; readonly droppedCountyCommission: number } {
  const effectiveAsOf = asOfDate ?? '';
  const isPreTurnover = effectiveAsOf === '' || effectiveAsOf < NM_COUNTY_COMMISSION_TURNOVER_DATE;
  if (!isPreTurnover) {
    return { rows, droppedCountyCommission: 0 };
  }
  const kept: DirectoryRow[] = [];
  let droppedCountyCommission = 0;
  for (const row of rows) {
    if (isNmCountyCommissionRow(row)) {
      droppedCountyCommission += 1;
      continue;
    }
    kept.push(row);
  }
  return { rows: kept, droppedCountyCommission };
}

const SWCD_APPOINTED_POSITION_RE = /\b(?:position|seat|pos\.?)\s*#?\s*[67]\b|\bappointed\b/iu;

/**
 * Guards New Mexico Soil & Water Conservation District boards (NMSA 73-20-37): each board has
 * 5 elected supervisors (Positions 1-5) and up to 2 appointed supervisors (Positions 6-7), often
 * printed together unmarked on the audit Official Roster.
 * - Explicit Position 6 / 7 or Appointed slots are dropped.
 * - Boards with <= 5 remaining rows are emitted as elected.
 * - Boards with > 5 unmarked rows are NEVER stamped as all elected: they are held out of `rows`
 *   and returned in `unverifiedRows` with `selection: null`.
 */
export function guardNmSwcdAppointedSlots(
  rows: readonly DirectoryRow[],
  entityName: string,
): NmSwcdGuardResult {
  if (!isNmSoilConservationDistrict(entityName)) {
    return { rows, unverifiedRows: [], droppedAppointedSlots: 0, heldAmbiguousCount: 0 };
  }

  let droppedAppointedSlots = 0;
  const remaining: DirectoryRow[] = [];
  for (const row of rows) {
    const labelText = `${row.officeTitle ?? ''} ${row.seat ?? ''} ${row.role ?? ''} ${row.quote}`;
    if (SWCD_APPOINTED_POSITION_RE.test(labelText)) {
      droppedAppointedSlots += 1;
      continue;
    }
    remaining.push(row);
  }

  if (remaining.length <= NM_SWCD_ELECTED_SEATS) {
    return {
      rows: remaining,
      unverifiedRows: [],
      droppedAppointedSlots,
      heldAmbiguousCount: 0,
    };
  }

  // More than 5 unmarked members (e.g., 7 supervisors without Position 6/7 labels): do NOT stamp
  // all 7 as elected because up to 2 are state-appointed.
  const unverifiedRows = remaining.map((row) => ({ ...row, selection: null }));
  return {
    rows: [],
    unverifiedRows,
    droppedAppointedSlots,
    heldAmbiguousCount: unverifiedRows.length,
  };
}

export type ReadNmOsaRostersOptions = {
  /** Fiscal year to query (defaults to current calendar year). */
  readonly fiscalYear?: number;
  /** Optional prior-day list snapshot so only pending-to-reported transitions are fetched. */
  readonly previousList?: readonly NmOsaAuditListEntry[];
  /** Maximum number of audit PDFs to fetch in one run. */
  readonly maxReports?: number;
  /** Optional entity-name filter (e.g. restricting to known tracked local units). */
  readonly entityFilter?: (entry: NmOsaAuditListEntry) => boolean;
  /** Resolves the most recent election date (`YYYY-MM-DD`) for a New Mexico local unit. */
  readonly resolveLastElectionDate?: (entry: NmOsaAuditListEntry) => string | null;
  /** Optional custom PDF extractor for unit testing. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
};

/** Default last regular local election date in New Mexico (November 4, 2025). */
export function defaultNmLastElectionDate(entry: NmOsaAuditListEntry): string {
  if (entry.unitKind === 'county') {
    return '2026-11-03';
  }
  return '2025-11-04';
}

/**
 * Reads New Mexico Office of the State Auditor Financial Audit Official Rosters.
 * Performs 1 list request + 3 requests per newly reported Financial Audit (detail -> signed S3
 * link -> PDF <= 25 MB), enforces county-commission turnover and SWCD appointed-slot guards, and
 * discards all staff/contact PII immediately in memory.
 */
export async function readNmOsaRosters(
  ctx: RunContext,
  options: ReadNmOsaRostersOptions = {},
): Promise<DirectoryRead> {
  const directory = NM_OSA_ROSTERS_KEY;
  const fiscalYear = options.fiscalYear ?? Number.parseInt(ctx.today.slice(0, 4), 10);
  const listUrl = buildNmOsaListUrl(fiscalYear);

  const listRes = await ctx.fetcher.fetch({
    url: listUrl,
    class: 'adapter',
    state: 'NM',
    headers: { Accept: 'application/json' },
    maxBytes: MAX_JSON_BYTES,
    followRedirect: isAllowedNmOsaUrl,
  });

  if (listRes.kind === 'not_modified') {
    return { kind: 'fetch_error', directory, url: listUrl };
  }
  if (listRes.kind !== 'ok') {
    return readFailure(directory, failureOf(listUrl, listRes));
  }
  const listBytes = await ctx.bucket.getBytes(listRes.cacheKey);
  if (listBytes === null) {
    return { kind: 'fetch_error', directory, url: listUrl };
  }

  let listJson: unknown;
  try {
    listJson = JSON.parse(Buffer.from(listBytes).toString('utf8'));
  } catch {
    return { kind: 'format', directory, url: listUrl };
  }

  const allEntries = parseNmOsaListResponse(listJson);
  if (allEntries === null) {
    return { kind: 'format', directory, url: listUrl };
  }

  const transitioned =
    options.previousList !== undefined
      ? diffNmOsaPendingToReported(options.previousList, allEntries)
      : allEntries.filter((entry) => entry.isFinancialAudit);

  const filtered =
    options.entityFilter !== undefined ? transitioned.filter(options.entityFilter) : transitioned;
  const targets =
    options.maxReports !== undefined
      ? filtered.slice(0, Math.max(0, options.maxReports))
      : filtered;

  const extractPdf = options.extractPdf ?? extractOfficersFromPdfBytes;
  const resolveLastElection = options.resolveLastElectionDate ?? defaultNmLastElectionDate;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    // Request 1 of 3: report detail (keep ONLY FinalReportFileGUID and DateOfWebRelease).
    const detailUrl = buildNmOsaDetailUrl(entry.type, entry.firmWorkflowId);
    const detailRes = await ctx.fetcher.fetch({
      url: detailUrl,
      class: 'adapter',
      state: 'NM',
      headers: { Accept: 'application/json' },
      maxBytes: MAX_JSON_BYTES,
      followRedirect: isAllowedNmOsaUrl,
    });

    if (detailRes.kind === 'not_modified') {
      failed.push(detailUrl);
      continue;
    }
    if (detailRes.kind !== 'ok') {
      const failure = failureOf(detailUrl, detailRes);
      if (failure.kind === 'refused') refused.push(detailUrl);
      else failed.push(detailUrl);
      continue;
    }

    const detailBytes = await ctx.bucket.getBytes(detailRes.cacheKey);
    if (detailBytes === null) {
      failed.push(detailUrl);
      continue;
    }

    let detailJson: unknown;
    try {
      detailJson = JSON.parse(Buffer.from(detailBytes).toString('utf8'));
    } catch {
      failed.push(detailUrl);
      continue;
    }

    const detail = parseNmOsaDetailResponse(detailJson);
    if (detail === null) {
      continue;
    }

    // Request 2 of 3: signed S3 file URL from FinalReportFileGUID.
    const signedLinkUrl = buildNmOsaSignedLinkUrl(detail.finalReportFileGuid);
    const signedRes = await ctx.fetcher.fetch({
      url: signedLinkUrl,
      class: 'adapter',
      state: 'NM',
      headers: { Accept: 'application/json' },
      maxBytes: 64_000,
      followRedirect: isAllowedNmOsaUrl,
    });

    if (signedRes.kind === 'not_modified') {
      failed.push(signedLinkUrl);
      continue;
    }
    if (signedRes.kind !== 'ok') {
      const failure = failureOf(signedLinkUrl, signedRes);
      if (failure.kind === 'refused') refused.push(signedLinkUrl);
      else failed.push(signedLinkUrl);
      continue;
    }

    const signedBytes = await ctx.bucket.getBytes(signedRes.cacheKey);
    if (signedBytes === null) {
      failed.push(signedLinkUrl);
      continue;
    }

    const pdfUrl = parseNmOsaSignedFileUrl(Buffer.from(signedBytes).toString('utf8'));
    if (pdfUrl === null) {
      failed.push(signedLinkUrl);
      continue;
    }

    // Request 3 of 3: audit PDF with strict 25 MB size ceiling.
    const pdfRes = await ctx.fetcher.fetch({
      url: pdfUrl,
      class: 'adapter',
      state: 'NM',
      maxBytes: MAX_NM_OSA_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedNmOsaUrl,
    });

    if (pdfRes.kind === 'not_modified') {
      failed.push(detailUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      // Oversized PDFs (> 25 MB, e.g. San Juan, Lea, Farmington) fail cleanly without crashing.
      const failure = failureOf(detailUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(detailUrl);
      else failed.push(detailUrl);
      continue;
    }

    const pdfBytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (pdfBytes === null || pdfBytes.byteLength > MAX_NM_OSA_PDF_BYTES) {
      failed.push(detailUrl);
      continue;
    }

    documents += 1;
    const unitName = normalizeNmOsaUnitName(entry.entityName, entry.unitKind);
    const extracted = await extractPdf(pdfBytes, {
      directory,
      unit: {
        state: 'NM',
        name: unitName,
        kind: entry.unitKind,
        county: null,
      },
      // Cite the stable OSA portal/detail URL rather than an expiring pre-signed S3 URL.
      sourceUrl: detailUrl,
      today: ctx.today,
      asOfDate: entry.fyEndDate,
      lastElectionDate: resolveLastElection(entry),
      maxPages: NM_OSA_MAX_ROSTER_PAGES,
    });

    droppedPii += extracted.droppedPiiCount;

    const afterCountyGuard = filterNmCountyCommissionTurnover(
      extracted.rows,
      extracted.asOfDate ?? entry.fyEndDate,
    );
    const afterSwcdGuard = guardNmSwcdAppointedSlots(afterCountyGuard.rows, entry.entityName);
    rows.push(...afterSwcdGuard.rows);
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
