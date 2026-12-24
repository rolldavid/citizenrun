// Missouri State Auditor Local Government Annual Financial Reports (AFR) roster adapter.
// Reads the MO Auditor LocalGov search index (`SearchLatestFinancialReports`) for fire, ambulance,
// road, water, sewer, nursing-home, and 911 districts (as well as general-purpose local units) and
// routes each PDF/XLSX filing through the unified officer-page extractor.
import { load } from 'cheerio';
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
  extractOfficersFromXlsxBytes,
  normalizeAuditDate,
  type AuditOfficerExtractOptions,
  type AuditOfficerExtractionResult,
} from './officer-page-extract.ts';

export const SOURCE_IDS = ['mo-afr-audit'] as const;

export const MO_AUDITOR_AFR_KEY = 'mo-auditor-afr';
export const MO_AUDITOR_SEARCH_URL = 'https://auditor.mo.gov/LocalGov/SearchLatestFinancialReports';
export const MO_AUDITOR_BASE_URL = 'https://auditor.mo.gov';

const ALLOWED_MO_HOSTS: ReadonlySet<string> = new Set(['auditor.mo.gov', 'www.auditor.mo.gov']);
const MAX_INDEX_BYTES = 10_000_000;
const MAX_REPORT_BYTES = 25_000_000;

export type MoSpecialDistrictSubtype =
  | 'fire'
  | 'ambulance'
  | 'road'
  | 'water'
  | 'sewer'
  | 'nursing_home'
  | 'e911'
  | 'other_special_district';

export type MoAfrReportFormat = 'pdf' | 'xlsx';

export type MoAuditorAfrEntry = {
  readonly entityName: string;
  readonly rawEntityType: string | null;
  readonly unitKind: DirectoryUnitKind;
  readonly districtSubtype: MoSpecialDistrictSubtype | null;
  readonly county: string | null;
  readonly fiscalYear: number | null;
  readonly fyEndDate: string | null;
  readonly filedDate: string | null;
  readonly reportFormat: MoAfrReportFormat;
  readonly reportUrl: string;
};

/** Classifies a Missouri local government into a canonical unit kind and special-district subtype. */
export function classifyMoDistrictType(
  entityName: string,
  rawEntityType?: string | null,
): {
  readonly unitKind: DirectoryUnitKind;
  readonly districtSubtype: MoSpecialDistrictSubtype | null;
} {
  const combined = `${rawEntityType ?? ''} ${entityName}`.toLowerCase();

  if (/\b(?:fire\s+protection|fire\s+district|rural\s+fire)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'fire' };
  }
  if (/\b(?:ambulance\s+district|ems\s+district)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'ambulance' };
  }
  if (
    /\b(?:911|9-1-1|emergency\s+(?:services|dispatch|communications)\s+(?:board|district))\b/u.test(
      combined,
    )
  ) {
    return { unitKind: 'special_district', districtSubtype: 'e911' };
  }
  if (/\b(?:nursing\s+home\s+district|senior\s+care\s+district)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'nursing_home' };
  }
  if (/\b(?:special\s+road\s+district|road\s+district|highway\s+district)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'road' };
  }
  if (
    /\b(?:public\s+water\s+supply\s+district|pwsd|water\s+(?:supply\s+)?district)\b/u.test(combined)
  ) {
    return { unitKind: 'special_district', districtSubtype: 'water' };
  }
  if (/\b(?:sewer\s+district|sanitary\s+district|wastewater\s+district)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'sewer' };
  }
  if (/\b(?:school\s+district|r-[ivx0-9]+\s+school)\b/u.test(combined)) {
    return { unitKind: 'school_district', districtSubtype: null };
  }
  if (/\bcounty\b/u.test((rawEntityType ?? '').toLowerCase())) {
    return { unitKind: 'county', districtSubtype: null };
  }
  if (/\btownship\b/u.test(combined)) {
    return { unitKind: 'township', districtSubtype: null };
  }
  if (/\bvillage\b/u.test(combined)) {
    return { unitKind: 'village', districtSubtype: null };
  }
  if (/\btown\b/u.test(combined)) {
    return { unitKind: 'town', districtSubtype: null };
  }
  if (/\bcity\b/u.test(combined)) {
    return { unitKind: 'city', districtSubtype: null };
  }
  if (
    /\b(?:district|authority|levee|drainage|library|hospital|health|park|soil|water)\b/u.test(
      combined,
    )
  ) {
    return { unitKind: 'special_district', districtSubtype: 'other_special_district' };
  }
  return { unitKind: 'municipality', districtSubtype: null };
}

/** Validates and resolves a Missouri State Auditor report link strictly onto `auditor.mo.gov`. */
export function moAuditorReportUrl(href: string, baseUrl = MO_AUDITOR_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') return null;
    if (!ALLOWED_MO_HOSTS.has(resolved.hostname.toLowerCase())) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

function detectFormat(url: string, linkText: string): MoAfrReportFormat | null {
  const combined = `${url} ${linkText}`.toLowerCase();
  if (/\.xlsx?(?:[?#]|$)|\bexcel\b|\bxlsx\b/u.test(combined)) return 'xlsx';
  if (/\.pdf(?:[?#]|$)|\bpdf\b|\breport\b|\bafr\b|\bdownload\b/u.test(combined)) return 'pdf';
  return null;
}

/**
 * Parses HTML from `https://auditor.mo.gov/LocalGov/SearchLatestFinancialReports` into structured
 * AFR entries. Any preparer, treasurer, phone, email, or street address text is dropped immediately.
 */
export function parseMoAuditorSearchHtml(
  html: string,
  baseUrl = MO_AUDITOR_BASE_URL,
): readonly MoAuditorAfrEntry[] {
  const $ = load(html);
  const entries: MoAuditorAfrEntry[] = [];
  const seenUrls = new Set<string>();

  $('table').each((_tableIdx, table) => {
    const headers: string[] = [];
    $(table)
      .find('thead tr th, tr:first-child th')
      .each((_idx, th) => {
        headers.push(words($(th).text()).toLowerCase());
      });

    const entityCol = headers.findIndex((h) =>
      /\b(?:entity|political\s+subdivision|government|name|district)\b/u.test(h),
    );
    const typeCol = headers.findIndex((h) => /\b(?:type|category|subdivision\s+type)\b/u.test(h));
    const countyCol = headers.findIndex((h) => /\bcounty\b/u.test(h));
    const fyEndCol = headers.findIndex((h) =>
      /\b(?:fy\s*end|fiscal\s*year\s*end|period\s*end|year\s*end)\b/u.test(h),
    );
    const fyCol = headers.findIndex((h) =>
      /\b(?:fiscal\s*year|report\s*year|^year$|^fy$)\b/u.test(h),
    );
    const filedCol = headers.findIndex((h) =>
      /\b(?:filed|received|submitted|date\s+filed|upload)\b/u.test(h),
    );

    const rows = $(table).find('tbody tr');
    const targetRows = rows.length > 0 ? rows : $(table).find('tr').slice(1);

    targetRows.each((_rowIdx, tr) => {
      const cells = $(tr).find('td');
      if (cells.length === 0) return;

      const cellText = (idx: number): string =>
        idx >= 0 && idx < cells.length ? words($(cells[idx]).text()) : '';

      // Locate report download link inside the row.
      let reportUrl: string | null = null;
      let reportFormat: MoAfrReportFormat | null = null;
      for (const a of $(tr).find('a[href]').toArray()) {
        const href = $(a).attr('href') ?? '';
        const text = words($(a).text());
        const candidate = moAuditorReportUrl(href, baseUrl);
        if (candidate === null) continue;
        const format = detectFormat(candidate, text);
        if (format !== null) {
          reportUrl = candidate;
          reportFormat = format;
          break;
        }
      }

      if (reportUrl === null || reportFormat === null || seenUrls.has(reportUrl)) return;

      const rawName = entityCol >= 0 ? cellText(entityCol) : cellText(0);
      if (rawName === '' || containsAnyPii(rawName)) return;

      const rawType = typeCol >= 0 ? cellText(typeCol) : null;
      const rawCounty = countyCol >= 0 ? cellText(countyCol) : '';
      const county = rawCounty !== '' && !containsAnyPii(rawCounty) ? rawCounty : null;

      const fyEndDate = fyEndCol >= 0 ? normalizeAuditDate(cellText(fyEndCol)) : null;
      const filedDate = filedCol >= 0 ? normalizeAuditDate(cellText(filedCol)) : null;

      const fyText = fyCol >= 0 ? cellText(fyCol) : '';
      const fyParsed = Number.parseInt(fyText.replace(/[^0-9]/gu, ''), 10);
      let fiscalYear: number | null =
        Number.isInteger(fyParsed) && fyParsed >= 2000 && fyParsed <= 2100 ? fyParsed : null;
      if (fiscalYear === null && fyEndDate !== null) {
        const y = Number.parseInt(fyEndDate.slice(0, 4), 10);
        if (Number.isInteger(y)) fiscalYear = y;
      }

      const { unitKind, districtSubtype } = classifyMoDistrictType(rawName, rawType);
      seenUrls.add(reportUrl);
      entries.push({
        entityName: rawName,
        rawEntityType:
          rawType !== null && rawType !== '' && !containsAnyPii(rawType) ? rawType : null,
        unitKind,
        districtSubtype,
        county,
        fiscalYear,
        fyEndDate,
        filedDate,
        reportFormat,
        reportUrl,
      });
    });
  });

  return entries;
}

export type ReadMoAuditorAfrsOptions = {
  /** Pre-parsed entries if index HTML was already loaded; otherwise fetches `MO_AUDITOR_SEARCH_URL`. */
  readonly entries?: readonly MoAuditorAfrEntry[];
  /** When true (default), focuses strictly on Missouri special districts (fire, ambulance, road, water, sewer, nursing home, 911, etc.). */
  readonly specialDistrictsOnly?: boolean;
  /** Optional allowlist of Missouri special-district subtypes. */
  readonly districtSubtypes?: readonly MoSpecialDistrictSubtype[];
  readonly maxReports?: number;
  /** Resolves the most recent election date (`YYYY-MM-DD`) for a Missouri entity entry. */
  readonly resolveLastElectionDate: (entry: MoAuditorAfrEntry) => string | null;
  /** Optional custom PDF extractor for testing. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => Promise<AuditOfficerExtractionResult>;
  /** Optional custom XLSX extractor for testing. */
  readonly extractXlsx?: (
    bytes: Uint8Array,
    options: AuditOfficerExtractOptions,
  ) => AuditOfficerExtractionResult;
};

function isAllowedMoUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_MO_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Reads Missouri State Auditor LocalGov AFRs and extracts elected governing-board officers
 * through the unified officer-page extractor with mandatory post-election freshness gating.
 */
export async function readMoAuditorAfrs(
  ctx: RunContext,
  options: ReadMoAuditorAfrsOptions,
): Promise<DirectoryRead> {
  const directory = MO_AUDITOR_AFR_KEY;
  let entries: readonly MoAuditorAfrEntry[];

  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    const indexRes = await ctx.fetcher.fetch({
      url: MO_AUDITOR_SEARCH_URL,
      class: 'adapter',
      state: 'MO',
      maxBytes: MAX_INDEX_BYTES,
      followRedirect: isAllowedMoUrl,
    });
    if (indexRes.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: MO_AUDITOR_SEARCH_URL };
    }
    if (indexRes.kind !== 'ok') {
      return readFailure(directory, failureOf(MO_AUDITOR_SEARCH_URL, indexRes));
    }
    const indexBytes = await ctx.bucket.getBytes(indexRes.cacheKey);
    if (indexBytes === null) {
      return { kind: 'fetch_error', directory, url: MO_AUDITOR_SEARCH_URL };
    }
    const html = Buffer.from(indexBytes).toString('utf8');
    entries = parseMoAuditorSearchHtml(html, MO_AUDITOR_BASE_URL);
    if (entries.length === 0) {
      return { kind: 'format', directory, url: MO_AUDITOR_SEARCH_URL };
    }
  }

  const specialOnly = options.specialDistrictsOnly ?? true;
  const subtypeFilter =
    options.districtSubtypes !== undefined ? new Set(options.districtSubtypes) : null;

  const filtered = entries.filter((entry) => {
    if (specialOnly && entry.unitKind !== 'special_district') return false;
    if (subtypeFilter !== null) {
      return entry.districtSubtype !== null && subtypeFilter.has(entry.districtSubtype);
    }
    return true;
  });

  const limit = options.maxReports ?? filtered.length;
  const targets = filtered.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractOfficersFromPdfBytes;
  const extractXlsx = options.extractXlsx ?? extractOfficersFromXlsxBytes;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    if (!isAllowedMoUrl(entry.reportUrl)) {
      failed.push(entry.reportUrl);
      continue;
    }

    const reportRes = await ctx.fetcher.fetch({
      url: entry.reportUrl,
      class: 'adapter',
      state: 'MO',
      maxBytes: MAX_REPORT_BYTES,
      expectedKind: entry.reportFormat === 'pdf' ? 'pdf' : 'zip',
      followRedirect: isAllowedMoUrl,
    });

    if (reportRes.kind === 'not_modified') {
      failed.push(entry.reportUrl);
      continue;
    }
    if (reportRes.kind !== 'ok') {
      const failure = failureOf(entry.reportUrl, reportRes);
      if (failure.kind === 'refused') refused.push(entry.reportUrl);
      else failed.push(entry.reportUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(reportRes.cacheKey);
    if (bytes === null) {
      failed.push(entry.reportUrl);
      continue;
    }

    documents += 1;
    const extractOpts: AuditOfficerExtractOptions = {
      directory,
      unit: {
        state: 'MO',
        name: entry.entityName,
        kind: entry.unitKind,
        county: entry.county,
      },
      sourceUrl: entry.reportUrl,
      today: ctx.today,
      asOfDate: entry.filedDate ?? entry.fyEndDate,
      lastElectionDate: options.resolveLastElectionDate(entry),
    };

    const extracted =
      entry.reportFormat === 'xlsx'
        ? extractXlsx(bytes, extractOpts)
        : await extractPdf(bytes, extractOpts);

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
