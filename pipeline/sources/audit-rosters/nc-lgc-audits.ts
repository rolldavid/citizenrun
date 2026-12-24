// North Carolina Local Government Commission (LGC) Stamped Audit roster adapter.
// Reads the LGC Stamped Audit grid index (`POST StampedAuditFilesGrid_Read`) and pipes stamped
// municipal/county/special-district audit PDFs through the unified officer-page extractor.
// All preparer, CPA, and contact PII fields are dropped immediately in memory.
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

export const SOURCE_IDS = ['nc-lgc-audit'] as const;

export const NC_LGC_AUDITS_KEY = 'nc-lgc-audits';
export const NC_LGC_GRID_URL =
  'https://logos.nctreasurer.gov/Audit/StampedAuditFiles/StampedAuditFilesGrid_Read';
export const NC_LGC_BASE_URL = 'https://logos.nctreasurer.gov';

const ALLOWED_NC_HOSTS: ReadonlySet<string> = new Set([
  'logos.nctreasurer.gov',
  'www.nctreasurer.gov',
  'nctreasurer.gov',
]);
const MAX_GRID_BYTES = 10_000_000;
const MAX_PDF_BYTES = 25_000_000;

export type NcLgcAuditEntry = {
  readonly documentId: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly fiscalYear: number;
  readonly fyEndDate: string | null;
  readonly stampedDate: string | null;
  readonly pdfUrl: string;
};

export type NcLgcGridPage = {
  readonly entries: readonly NcLgcAuditEntry[];
  readonly total: number;
};

/** Parses ASP.NET `/Date(1751241600000)/` or standard date strings into `YYYY-MM-DD`. */
export function parseDotNetDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const msMatch = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/u.exec(trimmed);
  if (msMatch?.[1] !== undefined) {
    const ms = Number(msMatch[1]);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  }
  return normalizeAuditDate(trimmed);
}

/** Builds the Kendo grid POST body for `StampedAuditFilesGrid_Read`. */
export function buildNcLgcGridBody(opts: {
  readonly page: number;
  readonly pageSize: number;
  readonly fiscalYear?: number;
  readonly sort?: string;
}): Uint8Array {
  const params = new URLSearchParams();
  params.set('sort', opts.sort ?? '');
  params.set('page', String(Math.max(1, opts.page)));
  params.set('pageSize', String(Math.max(1, Math.min(500, opts.pageSize))));
  params.set('group', '');
  params.set(
    'filter',
    opts.fiscalYear !== undefined ? `FiscalYear~eq~${String(opts.fiscalYear)}` : '',
  );
  return new TextEncoder().encode(params.toString());
}

/** Validates and resolves an NC LGC audit PDF URL strictly onto allowed NC Treasurer hosts. */
export function ncLgcPdfUrl(rawPathOrId: string): string | null {
  const trimmed = rawPathOrId.trim();
  if (trimmed === '') return null;

  let candidate: string;
  if (/^https?:\/\//iu.test(trimmed)) {
    candidate = trimmed.replace(/^http:\/\//iu, 'https://');
  } else if (trimmed.startsWith('/')) {
    candidate = `${NC_LGC_BASE_URL}${trimmed}`;
  } else if (/^[A-Za-z0-9_-]{1,80}$/u.test(trimmed)) {
    candidate = `${NC_LGC_BASE_URL}/Audit/StampedAuditFiles/Download/${encodeURIComponent(trimmed)}`;
  } else {
    return null;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || !ALLOWED_NC_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/** Maps an NC LGC unit type label and unit name into a canonical `DirectoryUnitKind`. */
export function mapNcLgcUnitKind(
  unitType: string | null | undefined,
  unitName: string,
): DirectoryUnitKind {
  const combined = `${unitType ?? ''} ${unitName}`.toLowerCase();
  if (/\b(?:school|board\s+of\s+education)\b/u.test(combined)) return 'school_district';
  if (/\bcounty\b/u.test(unitType?.toLowerCase() ?? '')) return 'county';
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\btown\b/u.test(combined)) return 'town';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\bmunicipal/u.test(unitType?.toLowerCase() ?? '')) return 'municipality';
  if (
    /\b(?:water|sewer|sanitary|fire|airport|housing|tourism|abc\s+board|authority|district|special)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  return 'municipality';
}

const NcLgcRowSchema = z.object({
  Id: z.union([z.string(), z.number()]).optional(),
  DocumentId: z.union([z.string(), z.number()]).optional(),
  FileId: z.union([z.string(), z.number()]).optional(),
  UnitName: z.string().nullable().optional(),
  EntityName: z.string().nullable().optional(),
  UnitType: z.string().nullable().optional(),
  CountyName: z.string().nullable().optional(),
  County: z.string().nullable().optional(),
  FiscalYear: z.union([z.number(), z.string()]).nullable().optional(),
  FiscalYearEnd: z.string().nullable().optional(),
  AuditPeriodEnd: z.string().nullable().optional(),
  StampedDate: z.string().nullable().optional(),
  DateStamped: z.string().nullable().optional(),
  DownloadUrl: z.string().nullable().optional(),
  FileUrl: z.string().nullable().optional(),
});

const NcLgcGridResponseSchema = z.object({
  Data: z.array(NcLgcRowSchema),
  Total: z.number().int().nonnegative(),
});

/**
 * Parses a Kendo JSON response from `StampedAuditFilesGrid_Read`.
 * Drops all CPA/preparer/contact PII fields immediately in memory.
 */
export function parseNcLgcGridResponse(json: unknown): NcLgcGridPage | null {
  const parsed = NcLgcGridResponseSchema.safeParse(json);
  if (!parsed.success) return null;

  const entries: NcLgcAuditEntry[] = [];
  for (const row of parsed.data.Data) {
    const unitName = words(row.UnitName ?? row.EntityName ?? '');
    if (unitName === '' || containsAnyPii(unitName)) continue;

    const rawId = row.DocumentId ?? row.FileId ?? row.Id;
    const documentId = rawId !== undefined ? String(rawId).trim() : '';
    const pdfUrl = ncLgcPdfUrl(row.DownloadUrl ?? row.FileUrl ?? documentId);
    if (pdfUrl === null) continue;

    const fyEndDate = parseDotNetDate(row.FiscalYearEnd ?? row.AuditPeriodEnd);
    const stampedDate = parseDotNetDate(row.StampedDate ?? row.DateStamped);

    let fiscalYear =
      typeof row.FiscalYear === 'number'
        ? row.FiscalYear
        : Number.parseInt((row.FiscalYear ?? '').trim(), 10);
    if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) {
      const derivedYear = fyEndDate?.slice(0, 4) ?? stampedDate?.slice(0, 4) ?? '';
      fiscalYear = Number.parseInt(derivedYear, 10);
    }
    if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) continue;

    const rawCounty = words(row.CountyName ?? row.County ?? '');
    const county = rawCounty !== '' && !containsAnyPii(rawCounty) ? rawCounty : null;

    entries.push({
      documentId: documentId !== '' ? documentId : `${unitName}-${String(fiscalYear)}`,
      unitName,
      unitKind: mapNcLgcUnitKind(row.UnitType, unitName),
      county,
      fiscalYear,
      fyEndDate: fyEndDate ?? `${String(fiscalYear)}-06-30`,
      stampedDate,
      pdfUrl,
    });
  }

  return { entries, total: parsed.data.Total };
}

export type ReadNcLgcAuditsOptions = {
  readonly fiscalYear?: number;
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly maxReports?: number;
  /** Resolves the most recent election date (`YYYY-MM-DD`) for an NC unit entry. */
  readonly resolveLastElectionDate: (entry: NcLgcAuditEntry) => string | null;
  /** Optional custom PDF extractor for unit testing. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
};

function isAllowedNcUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_NC_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Queries the NC LGC Stamped Audit grid via POST pagination and extracts elected board rosters
 * from each stamped audit PDF with mandatory post-election freshness and appointed-board guards.
 */
export async function readNcLgcAudits(
  ctx: RunContext,
  options: ReadNcLgcAuditsOptions,
): Promise<DirectoryRead> {
  const directory = NC_LGC_AUDITS_KEY;
  const pageSize = options.pageSize ?? 100;
  const maxGridPages = options.maxPages ?? 25;
  const entries: NcLgcAuditEntry[] = [];

  for (let page = 1; page <= maxGridPages; page += 1) {
    const gridRes = await ctx.fetcher.fetch({
      url: NC_LGC_GRID_URL,
      class: 'adapter',
      method: 'POST',
      state: 'NC',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json',
      },
      body: buildNcLgcGridBody({
        page,
        pageSize,
        ...(options.fiscalYear !== undefined ? { fiscalYear: options.fiscalYear } : {}),
      }),
      maxBytes: MAX_GRID_BYTES,
      followRedirect: isAllowedNcUrl,
    });

    if (gridRes.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: NC_LGC_GRID_URL };
    }
    if (gridRes.kind !== 'ok') {
      return readFailure(directory, failureOf(NC_LGC_GRID_URL, gridRes));
    }
    const bytes = await ctx.bucket.getBytes(gridRes.cacheKey);
    if (bytes === null) {
      return { kind: 'fetch_error', directory, url: NC_LGC_GRID_URL };
    }

    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      return { kind: 'format', directory, url: NC_LGC_GRID_URL };
    }

    const parsedPage = parseNcLgcGridResponse(json);
    if (parsedPage === null) {
      return { kind: 'format', directory, url: NC_LGC_GRID_URL };
    }
    entries.push(...parsedPage.entries);
    if (entries.length >= parsedPage.total || parsedPage.entries.length === 0) {
      break;
    }
    if (options.maxReports !== undefined && entries.length >= options.maxReports) {
      break;
    }
  }

  const limit = options.maxReports ?? entries.length;
  const targets = entries.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractOfficersFromPdfBytes;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedNcUrl(entry.pdfUrl)) {
      failed.push(entry.pdfUrl);
      continue;
    }

    const pdfRes = await ctx.fetcher.fetch({
      url: entry.pdfUrl,
      class: 'adapter',
      state: 'NC',
      maxBytes: MAX_PDF_BYTES,
      expectedKind: 'pdf',
      followRedirect: isAllowedNcUrl,
    });

    if (pdfRes.kind === 'not_modified') {
      failed.push(entry.pdfUrl);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      const failure = failureOf(entry.pdfUrl, pdfRes);
      if (failure.kind === 'refused') refused.push(entry.pdfUrl);
      else failed.push(entry.pdfUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(pdfRes.cacheKey);
    if (bytes === null) {
      failed.push(entry.pdfUrl);
      continue;
    }

    documents += 1;
    const extracted = await extractPdf(bytes, {
      directory,
      unit: {
        state: 'NC',
        name: entry.unitName,
        kind: entry.unitKind,
        county: entry.county,
      },
      sourceUrl: entry.pdfUrl,
      today: ctx.today,
      asOfDate: entry.stampedDate ?? entry.fyEndDate,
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
