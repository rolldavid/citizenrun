// Missouri State Auditor Local Government Annual Financial Reports (AFR) roster adapter.
// Reads the MO Auditor LocalGov search index (`SearchLatestFinancialReports?page=0&size=9000` JSON
// and legacy HTML table fallback) for fire, ambulance, road, water, sewer, nursing-home, and
// Type 19 county emergency services (911) boards, and routes each PDF/XLSX filing through the
// unified officer-page extractor.
//
// Statutory guard for Type 19 boards: under RSMo 190.335, most adopting counties elect a 7-member
// nonpartisan emergency services board (3 from each commission district + 1 at-large chair), while
// Greene and Stoddard (RSMo 190.335.11), Christian, Taney, and St. Francois (RSMo 190.335.12),
// and counties opting into RSMo 190.327.4 appoint their boards, and Scott has its own statutory
// rule (RSMo 190.328). Lawrence County is also named in 190.335.11, but official April 2024 and
// 2026 ballots show voters elect its board. Only counties verified elected by official ballot,
// result, filing, or board record pass the Type 19 elected guard; appointed and unverified
// counties are skipped so no appointed seat is ever opened or seated.
import { load } from 'cheerio';
import type { AddedUnitEntry } from '../../lib/data-files-added-units.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  failureOf,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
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
export const MO_MUNICIPAL_POLY_TYPE_CODE = '09';
export const MO_AUDITOR_SEARCH_URL = 'https://auditor.mo.gov/LocalGov/SearchLatestFinancialReports';
export const MO_AUDITOR_JSON_SEARCH_URL =
  'https://auditor.mo.gov/LocalGov/SearchLatestFinancialReports?page=0&size=9000';
export const MO_AUDITOR_REPORT_FILES_URL = 'https://auditor.mo.gov/LocalGov/ViewReportFilesData';
export const MO_AUDITOR_BASE_URL = 'https://auditor.mo.gov';

export const MO_AUDITOR_AFR: DirectorySource = {
  key: MO_AUDITOR_AFR_KEY,
  state: 'MO',
  name: 'Missouri State Auditor Local Government Annual Financial Reports',
  publisher: 'Missouri State Auditor',
  url: MO_AUDITOR_JSON_SEARCH_URL,
  hosts: ['auditor.mo.gov', 'www.auditor.mo.gov'],
  form: 'json',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://auditor.mo.gov/',
    sentence:
      'Public annual financial report filings of Missouri political subdivisions published by the Missouri State Auditor under RSMo 105.145; extracts governing-board officer pages and discards contact PII in memory.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'asOf'],
  notes:
    'Reads the Missouri State Auditor LocalGov JSON index for Type 09 municipalities (~984 cities/villages) and Type 19 county 911/emergency services boards, enforces the statutory appointed-vs-elected guard for Type 19 counties and strict elected-only filtering for municipal officers, resolves report PDF/XLSX files via ViewReportFilesData, and strips contact fields in memory.',
};

const ALLOWED_MO_HOSTS: ReadonlySet<string> = new Set(['auditor.mo.gov', 'www.auditor.mo.gov']);
const MAX_INDEX_BYTES = 20_000_000;
const MAX_REPORT_FILES_BYTES = 1_000_000;
const MAX_REPORT_BYTES = 25_000_000;

export type MoSpecialDistrictSubtype =
  | 'fire'
  | 'ambulance'
  | 'road'
  | 'water'
  | 'sewer'
  | 'nursing_home'
  | 'health_center'
  | 'e911'
  | 'other_special_district';

export type MoAfrReportFormat = 'pdf' | 'xlsx';

export type MoE911ElectionCycle = 'even_april' | 'odd_april';

export type MoE911Governance = 'elected' | 'appointed' | 'unverified';

/**
 * Missouri counties whose emergency services / 911 boards are appointed or governed by a separate
 * statutory exception rather than the general RSMo 190.335 elected county board rule:
 * - RSMo 190.335.11 (continuation of appointed 190.309 board): Greene, Stoddard
 *   (Lawrence County is also named in 190.335.11, but official April 2024 and 2026 county ballots
 *   confirm voters elect its board.)
 * - RSMo 190.335.12 (county commission appointment): Christian, Taney, St. Francois
 * - RSMo 190.328 (separate township-based statutory rule): Scott
 */
export const MO_APPOINTED_E911_COUNTIES: ReadonlySet<string> = new Set([
  'Christian County',
  'Greene County',
  'Scott County',
  'St. Francois County',
  'Stoddard County',
  'Taney County',
]);

/**
 * Missouri counties with active Type 19 AFR filings verified elected by official county ballots,
 * certified election results, candidate filings, or board election records, mapped to their
 * verified April municipal election parity (even vs. odd years).
 */
export const MO_ELECTED_E911_COUNTIES: Readonly<Record<string, MoE911ElectionCycle>> = {
  'Audrain County': 'odd_april',
  'Carroll County': 'odd_april',
  'Cass County': 'odd_april',
  'Chariton County': 'even_april',
  'Crawford County': 'even_april',
  'Daviess County': 'even_april',
  'Gasconade County': 'even_april',
  'Jefferson County': 'even_april',
  'Johnson County': 'even_april',
  'Lawrence County': 'even_april',
  'Nodaway County': 'even_april',
  'Phelps County': 'odd_april',
  'Ray County': 'even_april',
  'Saline County': 'even_april',
  'Washington County': 'even_april',
  'Webster County': 'even_april',
};

export type MoAuditorAfrEntry = {
  readonly entityName: string;
  readonly rawEntityType: string | null;
  readonly polyTypeCode?: string | null;
  readonly polysubKey?: string | null;
  readonly reportId?: number | null;
  readonly unitKind: DirectoryUnitKind;
  readonly districtSubtype: MoSpecialDistrictSubtype | null;
  readonly county: string | null;
  readonly fiscalYear: number | null;
  readonly fyEndDate: string | null;
  readonly filedDate: string | null;
  readonly reportFormat: MoAfrReportFormat | null;
  readonly reportUrl: string | null;
};

/** Normalizes a Missouri county name (or Type 19 board name) into canonical `<Name> County` form. */
export function normalizeMoCountyName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw);
  if (cleaned === '' || containsAnyPii(cleaned)) return null;
  const match =
    /^((?:Ste\.|St\.)\s+[A-Za-z]+|[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\s+County\b/iu.exec(cleaned);
  if (match?.[1] !== undefined) {
    const stem = match[1].replace(/^Ste\s+/iu, 'Ste. ').replace(/^St\s+/iu, 'St. ');
    return `${stem} County`;
  }
  if (/^[A-Za-z.\s'-]{2,40}$/u.test(cleaned)) {
    const stem = cleaned
      .replace(/\s+County$/iu, '')
      .replace(/^Ste\s+/iu, 'Ste. ')
      .replace(/^St\s+/iu, 'St. ');
    return `${stem} County`;
  }
  return null;
}

/** Classifies a Missouri county's Type 19 emergency services board under statutory & empirical guards. */
export function classifyMoE911Governance(countyOrEntityName: string | null): MoE911Governance {
  const county = normalizeMoCountyName(countyOrEntityName);
  if (county === null) return 'unverified';
  if (MO_APPOINTED_E911_COUNTIES.has(county)) return 'appointed';
  if (county in MO_ELECTED_E911_COUNTIES) return 'elected';
  return 'unverified';
}

/** First Tuesday after the first Monday in April of `year` (RSMo 115.121.3). */
function moAprilElectionDay(year: number): string {
  const apr1 = new Date(Date.UTC(year, 3, 1));
  const dow = apr1.getUTCDay(); // 0=Sun, 1=Mon, ...
  const firstMondayDay = dow <= 1 ? 1 + (1 - dow) : 1 + (8 - dow);
  const tuesdayDay = firstMondayDay + 1;
  return `${String(year)}-04-${String(tuesdayDay).padStart(2, '0')}`;
}

/** Resolves the most recent April municipal election date on or before `today` for a verified MO 911 county. */
export function moE911LastElectionDate(
  countyOrEntityName: string | null,
  today: string,
): string | null {
  const county = normalizeMoCountyName(countyOrEntityName);
  if (county === null) return null;
  const cycle = MO_ELECTED_E911_COUNTIES[county];
  if (cycle === undefined) return null;
  const targetMod = cycle === 'even_april' ? 0 : 1;
  const baseYear = Number.parseInt(today.slice(0, 4), 10);
  if (!Number.isInteger(baseYear)) return null;
  for (let year = baseYear; year >= baseYear - 4; year -= 1) {
    if (year % 2 !== targetMod) continue;
    const day = moAprilElectionDay(year);
    if (day <= today) return day;
  }
  return null;
}

/** Classifies a Missouri local government into a canonical unit kind and special-district subtype. */
export function classifyMoDistrictType(
  entityName: string,
  rawEntityType?: string | null,
  polyTypeCode?: string | null,
): {
  readonly unitKind: DirectoryUnitKind;
  readonly districtSubtype: MoSpecialDistrictSubtype | null;
} {
  if (polyTypeCode !== undefined && polyTypeCode !== null && polyTypeCode.trim() === '18') {
    return { unitKind: 'special_district', districtSubtype: 'health_center' };
  }
  if (polyTypeCode !== undefined && polyTypeCode !== null && polyTypeCode.trim() === '19') {
    return { unitKind: 'special_district', districtSubtype: 'e911' };
  }
  if (
    polyTypeCode !== undefined &&
    polyTypeCode !== null &&
    polyTypeCode.trim() === MO_MUNICIPAL_POLY_TYPE_CODE
  ) {
    return { unitKind: 'municipality', districtSubtype: null };
  }

  const combined = `${rawEntityType ?? ''} ${entityName}`.toLowerCase();

  if (
    /\b(?:health\s+center|county\s+(?:public\s+)?health(?:\s+(?:department|unit))?|community\s+health)\b/u.test(
      combined,
    )
  ) {
    return { unitKind: 'special_district', districtSubtype: 'health_center' };
  }

  if (/\b(?:fire\s+protection|fire\s+district|rural\s+fire)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'fire' };
  }
  if (/\b(?:ambulance\s+district|ems\s+district)\b/u.test(combined)) {
    return { unitKind: 'special_district', districtSubtype: 'ambulance' };
  }
  if (
    /\b(?:911|9-1-1|e-911|e911|ems\s+board|emergency\s+(?:services|dispatch|communications)(?:\s+(?:board|district))?)\b/u.test(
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

function normalizeIsoTimestampDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/u.test(trimmed)) return trimmed.slice(0, 10);
  return normalizeAuditDate(trimmed);
}

/**
 * Parses JSON from `https://auditor.mo.gov/LocalGov/SearchLatestFinancialReports?page=0&size=9000`
 * into structured AFR entries, keeping Type 19 (911 Boards) and all other political subdivisions.
 * Contact fields (`official`, `address`, `zip`, `phone`) are ignored and never stored.
 */
export function parseMoAuditorSearchJson(jsonText: string): readonly MoAuditorAfrEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const data = (parsed as { readonly data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const entries: MoAuditorAfrEntry[] = [];
  const seenKeys = new Set<string>();

  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as {
      readonly Polysub?: Record<string, unknown> | null;
      readonly PolysubType?: Record<string, unknown> | null;
      readonly Report?: Record<string, unknown> | null;
    };
    const polysub = record.Polysub;
    if (typeof polysub !== 'object' || polysub === null) continue;

    const rawName =
      typeof polysub['polysub_name'] === 'string' ? words(polysub['polysub_name']) : '';
    if (rawName === '' || containsAnyPii(rawName)) continue;

    const polysubKey =
      typeof polysub['polysub_key'] === 'string' && polysub['polysub_key'].trim() !== ''
        ? polysub['polysub_key'].trim()
        : null;
    const dedupeKey = polysubKey ?? rawName.toLowerCase();
    if (seenKeys.has(dedupeKey)) continue;

    const ptype = record.PolysubType;
    const polyTypeCode =
      typeof ptype?.['poly_type_cd'] === 'string' && ptype['poly_type_cd'].trim() !== ''
        ? ptype['poly_type_cd'].trim()
        : null;
    const rawTypeText =
      typeof ptype?.['poly_name_ds'] === 'string'
        ? words(ptype['poly_name_ds'])
        : typeof ptype?.['singluar_desc'] === 'string'
          ? words(ptype['singluar_desc'])
          : null;
    const rawEntityType =
      rawTypeText !== null && rawTypeText !== '' && !containsAnyPii(rawTypeText)
        ? rawTypeText
        : null;

    const report = record.Report;
    const rawReportId = report?.['report_id'];
    const reportId =
      typeof rawReportId === 'number' && Number.isInteger(rawReportId) && rawReportId > 0
        ? rawReportId
        : null;
    const filedDate = normalizeIsoTimestampDate(report?.['filed_date']);
    const fyEndDate = normalizeIsoTimestampDate(report?.['report_date']);
    const fiscalYear = fyEndDate !== null ? Number.parseInt(fyEndDate.slice(0, 4), 10) : null;

    const { unitKind, districtSubtype } = classifyMoDistrictType(
      rawName,
      rawEntityType,
      polyTypeCode,
    );
    const county =
      districtSubtype === 'e911' || districtSubtype === 'health_center' || unitKind === 'county'
        ? normalizeMoCountyName(rawName)
        : null;

    seenKeys.add(dedupeKey);
    entries.push({
      entityName: rawName,
      rawEntityType,
      polyTypeCode,
      polysubKey,
      reportId,
      unitKind,
      districtSubtype,
      county,
      fiscalYear: fiscalYear !== null && Number.isInteger(fiscalYear) ? fiscalYear : null,
      fyEndDate,
      filedDate,
      reportFormat: null,
      reportUrl: null,
    });
  }

  return entries;
}

export type MoAuditorReportFile = {
  readonly reportUrl: string;
  readonly reportFormat: MoAfrReportFormat;
  readonly fileName: string;
};

const MO_MUNICIPAL_STAFF_EXCLUDE_RE =
  /\b(?:clerk|city\s+administrator|administrator|city\s+manager|manager|finance|cfo|cao|ceo|treasurer|collector|attorney|counsel|solicitor|engineer|police|fire\s+chief|marshal|superintendent|public\s+works|accountant|auditor|cpa|bookkeeper|preparer|secretary|staff|deputy|assistant|interim|acting|appointed|ex[-\s]?officio)\b/iu;

const MO_MUNICIPAL_ELECTED_TITLE_RE =
  /\b(?:mayor(?:\s+pro\s+tem(?:pore)?)?|vice\s+mayor|alder(?:man|woman|person)|council\s*(?:member|man|woman|person)|councilmember|council(?:l)?or|trustee|board\s+member|chair(?:man|woman|person)?|president)\b/iu;

/**
 * True when an AFR entry represents a Missouri municipality (`PolyTypeCode: "09"` or municipal
 * `unitKind` `municipality` / `city` / `village` / `town`).
 */
export function isMoMunicipalEntry(entry: MoAuditorAfrEntry): boolean {
  return (
    entry.polyTypeCode?.trim() === MO_MUNICIPAL_POLY_TYPE_CODE ||
    entry.unitKind === 'municipality' ||
    entry.unitKind === 'city' ||
    entry.unitKind === 'village' ||
    entry.unitKind === 'town'
  );
}

/**
 * Strict elected-only filter for Missouri municipal AFRs (RSMo ch. 77 / 79 / 80): keeps Mayor,
 * Mayor Pro Tem, Aldermen/Alderpersons, Council Members, and Village Board of Trustees members
 * while strictly discarding appointed municipal staff (City Clerk, Finance Director, City
 * Administrator, Treasurer, Collector, City Attorney, Police/Fire Chief, etc.).
 */
export function isMoMunicipalElectedTitle(title: string): boolean {
  const clean = words(title);
  if (clean === '' || MO_MUNICIPAL_STAFF_EXCLUDE_RE.test(clean)) return false;
  return MO_MUNICIPAL_ELECTED_TITLE_RE.test(clean);
}

/**
 * Parses JSON from `https://auditor.mo.gov/LocalGov/ViewReportFilesData?reportId=<id>` and picks
 * the primary public PDF/XLSX financial report while skipping SAO acknowledgment letters.
 * Prefers full financial statements / audits (`FINST`, `ACFR`, `Audit`) over 1-page addenda (`MADDM`).
 */
export function parseMoAuditorReportFilesJson(
  jsonText: string,
  baseUrl = MO_AUDITOR_BASE_URL,
): MoAuditorReportFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const files = (parsed as { readonly files?: unknown }).files;
  if (!Array.isArray(files)) return null;

  const candidates: MoAuditorReportFile[] = [];
  for (const item of files) {
    if (typeof item !== 'object' || item === null) continue;
    const file = item as Record<string, unknown>;
    if (file['public_flag'] === false) continue;
    const fileName = typeof file['FileName'] === 'string' ? file['FileName'].trim() : '';
    const webUrl = typeof file['FileWebUrl'] === 'string' ? file['FileWebUrl'].trim() : '';
    if (fileName === '' || webUrl === '') continue;
    if (/acknowledgmentletter/iu.test(fileName)) continue;
    const resolved = moAuditorReportUrl(webUrl, baseUrl);
    if (resolved === null) continue;
    const format = detectFormat(fileName, resolved);
    if (format === null) continue;
    candidates.push({ reportUrl: resolved, reportFormat: format, fileName });
  }

  const isAddendum = (c: MoAuditorReportFile): boolean =>
    /(?:^|[_-])maddm(?:[_-]|$)|\(add\)/iu.test(c.fileName);
  const primary = candidates.filter((c) => !isAddendum(c));
  const pool = primary.length > 0 ? primary : candidates;

  // Prefer PDF financial statements/audits over spreadsheets when both exist, else first candidate.
  return pool.find((c) => c.reportFormat === 'pdf') ?? pool[0] ?? null;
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
  /** Pre-parsed entries if index was already loaded; otherwise fetches `indexUrl`. */
  readonly entries?: readonly MoAuditorAfrEntry[];
  /** Override search URL (defaults to `MO_AUDITOR_JSON_SEARCH_URL`). */
  readonly indexUrl?: string;
  /** When true (default), focuses strictly on Missouri special districts (fire, ambulance, road, water, sewer, nursing home, 911, etc.). */
  readonly specialDistrictsOnly?: boolean;
  /** When true, also reads Missouri Type 09 municipalities with strict elected-only filtering (Mayor, Aldermen, Council, Trustees). */
  readonly includeMunicipalities?: boolean;
  /** Optional allowlist of MO Auditor `PolyTypeCode` values (e.g. `['09']`, `['09', '19']`). */
  readonly polyTypeCodes?: readonly string[];
  /** Optional allowlist of Missouri special-district subtypes. */
  readonly districtSubtypes?: readonly MoSpecialDistrictSubtype[];
  /**
   * When true (default), skips Type 19 (911) entries for appointed or unverified Missouri counties
   * and maps verified elected Type 19 boards onto their parent county unit.
   */
  readonly enforceElectedE911Guard?: boolean;
  readonly maxReports?: number;
  /** Resolves the most recent election date (`YYYY-MM-DD`) for a Missouri entity entry. */
  readonly resolveLastElectionDate?: (entry: MoAuditorAfrEntry) => string | null;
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

function defaultLastElectionDate(entry: MoAuditorAfrEntry, today: string): string | null {
  if (entry.districtSubtype === 'e911') {
    return moE911LastElectionDate(entry.county ?? entry.entityName, today);
  }
  const year = Number.parseInt(today.slice(0, 4), 10);
  if (!Number.isInteger(year)) return null;
  const thisApril = moAprilElectionDay(year);
  return thisApril <= today ? thisApril : moAprilElectionDay(year - 1);
}

/**
 * Reads Missouri State Auditor LocalGov AFRs and extracts elected governing-board officers
 * through the unified officer-page extractor with mandatory post-election freshness gating
 * and non-destructive error reporting on failed index reads.
 */
export async function readMoAuditorAfrs(
  ctx: RunContext,
  options: ReadMoAuditorAfrsOptions = {},
): Promise<DirectoryRead> {
  const directory = MO_AUDITOR_AFR_KEY;
  const indexUrl = options.indexUrl ?? MO_AUDITOR_JSON_SEARCH_URL;
  let entries: readonly MoAuditorAfrEntry[];

  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    let indexRes = await ctx.fetcher.fetch({
      url: indexUrl,
      class: 'adapter',
      state: 'MO',
      maxBytes: MAX_INDEX_BYTES,
      followRedirect: isAllowedMoUrl,
    });
    if (
      indexRes.kind !== 'ok' &&
      indexUrl === MO_AUDITOR_JSON_SEARCH_URL &&
      options.indexUrl === undefined
    ) {
      // Fallback to bare SearchLatestFinancialReports path when test fixtures or servers bind it.
      const fallbackRes = await ctx.fetcher.fetch({
        url: MO_AUDITOR_SEARCH_URL,
        class: 'adapter',
        state: 'MO',
        maxBytes: MAX_INDEX_BYTES,
        followRedirect: isAllowedMoUrl,
      });
      if (fallbackRes.kind === 'ok') {
        indexRes = fallbackRes;
      }
    }
    if (indexRes.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: indexUrl };
    }
    if (indexRes.kind !== 'ok') {
      return readFailure(directory, failureOf(indexUrl, indexRes));
    }
    const indexBytes = await ctx.bucket.getBytes(indexRes.cacheKey);
    if (indexBytes === null) {
      return { kind: 'fetch_error', directory, url: indexUrl };
    }
    const text = Buffer.from(indexBytes).toString('utf8');
    const trimmed = text.trimStart();
    entries = trimmed.startsWith('{')
      ? parseMoAuditorSearchJson(text)
      : parseMoAuditorSearchHtml(text, MO_AUDITOR_BASE_URL);
    if (entries.length === 0) {
      return { kind: 'format', directory, url: indexUrl };
    }
  }

  const includeMunicipalities =
    options.includeMunicipalities === true ||
    options.polyTypeCodes?.includes(MO_MUNICIPAL_POLY_TYPE_CODE) === true;
  const polyTypeFilter =
    options.polyTypeCodes !== undefined
      ? new Set(options.polyTypeCodes.map((c) => c.trim()))
      : null;
  const specialOnly =
    options.specialDistrictsOnly ?? (polyTypeFilter === null && !includeMunicipalities);
  const enforceGuard = options.enforceElectedE911Guard ?? true;
  const subtypeFilter =
    options.districtSubtypes !== undefined ? new Set(options.districtSubtypes) : null;

  const filtered = entries.filter((entry) => {
    if (polyTypeFilter !== null) {
      const code = entry.polyTypeCode?.trim() ?? '';
      if (!polyTypeFilter.has(code)) return false;
    }
    const isMunicipal = isMoMunicipalEntry(entry);
    if (isMunicipal) {
      if (includeMunicipalities) return true;
      if (specialOnly || subtypeFilter !== null) return false;
      return true;
    }
    if (specialOnly && entry.unitKind !== 'special_district') return false;
    if (subtypeFilter !== null) {
      if (entry.districtSubtype === null || !subtypeFilter.has(entry.districtSubtype)) return false;
    }
    if (enforceGuard && entry.districtSubtype === 'e911') {
      if (classifyMoE911Governance(entry.county ?? entry.entityName) !== 'elected') {
        return false;
      }
    }
    return true;
  });

  const limit = options.maxReports ?? filtered.length;
  const targets = filtered.slice(0, Math.max(0, limit));
  const extractPdf = options.extractPdf ?? extractOfficersFromPdfBytes;
  const extractXlsx = options.extractXlsx ?? extractOfficersFromXlsxBytes;
  const resolveLastElection =
    options.resolveLastElectionDate ?? ((entry) => defaultLastElectionDate(entry, ctx.today));

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const entry of targets) {
    let reportUrl = entry.reportUrl;
    let reportFormat = entry.reportFormat;

    if ((reportUrl === null || reportFormat === null) && entry.reportId != null) {
      const filesUrl = `${MO_AUDITOR_REPORT_FILES_URL}?reportId=${String(entry.reportId)}`;
      const filesRes = await ctx.fetcher.fetch({
        url: filesUrl,
        class: 'adapter',
        state: 'MO',
        maxBytes: MAX_REPORT_FILES_BYTES,
        followRedirect: isAllowedMoUrl,
      });
      if (filesRes.kind !== 'ok') {
        if (filesRes.kind !== 'not_modified') {
          const failure = failureOf(filesUrl, filesRes);
          if (failure.kind === 'refused') refused.push(filesUrl);
          else failed.push(filesUrl);
        } else {
          failed.push(filesUrl);
        }
        continue;
      }
      const filesBytes = await ctx.bucket.getBytes(filesRes.cacheKey);
      if (filesBytes === null) {
        failed.push(filesUrl);
        continue;
      }
      const chosen = parseMoAuditorReportFilesJson(Buffer.from(filesBytes).toString('utf8'));
      if (chosen === null) continue;
      reportUrl = chosen.reportUrl;
      reportFormat = chosen.reportFormat;
    }

    if (reportUrl === null || reportFormat === null) continue;

    if (!isAllowedMoUrl(reportUrl)) {
      failed.push(reportUrl);
      continue;
    }

    const reportRes = await ctx.fetcher.fetch({
      url: reportUrl,
      class: 'adapter',
      state: 'MO',
      maxBytes: MAX_REPORT_BYTES,
      expectedKind: reportFormat === 'pdf' ? 'pdf' : 'zip',
      followRedirect: isAllowedMoUrl,
    });

    if (reportRes.kind === 'not_modified') {
      failed.push(reportUrl);
      continue;
    }
    if (reportRes.kind !== 'ok') {
      const failure = failureOf(reportUrl, reportRes);
      if (failure.kind === 'refused') refused.push(reportUrl);
      else failed.push(reportUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(reportRes.cacheKey);
    if (bytes === null) {
      failed.push(reportUrl);
      continue;
    }

    documents += 1;
    const isMunicipal = isMoMunicipalEntry(entry);
    const isElectedCountyE911 =
      enforceGuard &&
      entry.districtSubtype === 'e911' &&
      normalizeMoCountyName(entry.county ?? entry.entityName) !== null;
    const countyName = normalizeMoCountyName(entry.county ?? entry.entityName);

    const extractOpts: AuditOfficerExtractOptions = {
      directory,
      unit:
        isElectedCountyE911 && countyName !== null
          ? {
              state: 'MO',
              name: countyName,
              kind: 'county',
              county: null,
            }
          : isMunicipal
            ? {
                state: 'MO',
                name: entry.entityName,
                kind: 'municipality',
                county: entry.county,
              }
            : {
                state: 'MO',
                name: entry.entityName,
                kind: entry.unitKind,
                county: entry.county,
              },
      sourceUrl: reportUrl,
      today: ctx.today,
      asOfDate: entry.filedDate ?? entry.fyEndDate,
      lastElectionDate: resolveLastElection(entry),
      ...(isMunicipal ? { allowedOfficeTitle: isMoMunicipalElectedTitle } : {}),
    };

    const extracted =
      reportFormat === 'xlsx'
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

/** Verified cap on newly opened Missouri road, sewer, and ambulance districts missing from Census. */
export const MO_MISSING_DISTRICTS_CAP = 31;

const MO_LANDOWNER_OR_APPOINTED_EXCLUDE_RE =
  /\b(?:levee|drainage|metropolitan\s+(?:st\.?\s*louis\s+)?(?:swrd|sewer)|industrial|country\s+club)\b/iu;

const MO_MISSING_ELIGIBLE_SUBTYPES: ReadonlySet<MoSpecialDistrictSubtype> = new Set([
  'road',
  'sewer',
  'ambulance',
]);

function normalizeMoDistrictKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bsrd\b/gu, 'special road district')
    .replace(/\bswrd\b/gu, 'sewer district')
    .replace(/\breorg\.?\b/gu, 'reorganized')
    .replace(/\b(?:no\.?|#)\s*/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeMoDistrictCore(name: string): string {
  return normalizeMoDistrictKey(name)
    .replace(
      /\b(?:special\s+road\s+district|road\s+district|reorganized\s+common\s+sewer\s+district|common\s+sewer\s+district|public\s+sewer\s+district|sewer\s+district|ambulance\s+district|county)\b/gu,
      '',
    )
    .replace(/\s+/gu, '');
}

function moSlugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 72);
}

/**
 * Two-pass discovery of Missouri voter-elected road, sewer, and ambulance districts from Auditor
 * AFR index rows that are missing from existing Missouri Census units. Strictly excludes levee and
 * drainage districts (which may be chosen by landowners) as well as appointed metropolitan,
 * industrial, or private-club sewer boards.
 */
export function findMissingMoAuditorDistricts(
  entries: readonly MoAuditorAfrEntry[],
  existingUnitNames: readonly string[],
  cap: number = MO_MISSING_DISTRICTS_CAP,
): readonly AddedUnitEntry[] {
  const existingExact = new Set(
    existingUnitNames.map(normalizeMoDistrictKey).filter((k) => k !== ''),
  );
  const existingCore = new Set(
    existingUnitNames.map(normalizeMoDistrictCore).filter((k) => k.length >= 4),
  );

  const missing: AddedUnitEntry[] = [];
  const seenSlugs = new Set<string>();

  for (const entry of entries) {
    if (entry.unitKind !== 'special_district') continue;
    if (
      entry.districtSubtype === null ||
      !MO_MISSING_ELIGIBLE_SUBTYPES.has(entry.districtSubtype)
    ) {
      continue;
    }
    const combined = `${entry.entityName} ${entry.rawEntityType ?? ''}`;
    if (MO_LANDOWNER_OR_APPOINTED_EXCLUDE_RE.test(combined)) continue;

    // Pass 1: normalized full district name match.
    const exact = normalizeMoDistrictKey(entry.entityName);
    if (exact === '' || existingExact.has(exact)) continue;

    // Pass 2: stripped core name match.
    const core = normalizeMoDistrictCore(entry.entityName);
    if (core.length >= 4 && existingCore.has(core)) continue;

    const regId = entry.polysubKey ? moSlugOf(entry.polysubKey) : moSlugOf(entry.entityName);
    if (regId === '' || seenSlugs.has(regId)) continue;
    seenSlugs.add(regId);

    const boardSize =
      entry.districtSubtype === 'road' ? 3 : entry.districtSubtype === 'ambulance' ? 6 : 5;

    missing.push({
      key: `mo_afr:${regId}`,
      state: 'MO',
      state_register_id: regId,
      name: entry.entityName,
      kind: 'special_district',
      district_type: entry.rawEntityType ?? entry.districtSubtype,
      county_geoid: null,
      county_name: entry.county,
      board_size: boardSize,
      selection: 'elected',
      status_basis: 'state_register_active',
      source_url: MO_AUDITOR_JSON_SEARCH_URL,
      statute: 'RSMo ch. 190 / ch. 233 / ch. 249',
    });
    if (missing.length >= cap) break;
  }

  return missing;
}
