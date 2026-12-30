import type { Suffix } from '@citizenrun/shared';
// Colorado Office of the State Auditor (OSA) local government audit exemption forms adapter.
// Queries `https://apps.leg.co.gov/osa/lg/submissions/search` in batches of up to 80 boards per
// request for fiscal years 2025 and 2026, refuses fiscal year 2024 and earlier forms at every
// layer, reads the Governing Body Signatures page of each non-rejected exemption PDF, falls back
// to the attached board resolution when the signature/name block is blank, and strips all
// personal contact details, preparer/CPA identities, and non-board staff in memory.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfLines, extractPdfText, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import { rosterDue } from '../../stages/local/state.ts';

const execFileAsync = promisify(execFile);
const OCR_TAIL_PAGES = 8;
const OCR_LONG_SIDE_PX = 1700;
const OCR_TIMEOUT_MS = 30_000;
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
  type HolderName,
} from '../state-local-rosters/types.ts';
import { containsAnyPii, normalizeAuditDate, stripInlinePii } from './officer-page-extract.ts';

export const SOURCE_IDS = ['co-osa-exemptions'] as const;

export const CO_OSA_EXEMPTIONS_KEY = 'co-osa-exemptions';
export const CO_OSA_SEARCH_URL = 'https://apps.leg.co.gov/osa/lg/submissions/search';
export const CO_OSA_BASE_URL = 'https://apps.leg.co.gov';
export const CO_OSA_MAX_BATCH_SIZE = 80;
export const CO_OSA_ACCEPTED_FISCAL_YEARS = [2025, 2026] as const;
export const CO_OSA_CACHE_KEY = 'cache/co-osa-exemptions/parsed-forms-v1.json';
export const CO_OSA_CACHE_VERSION = 1;
export const CO_OSA_WEEKLY_CADENCE_DAYS = 7;
/** Colorado towns deferred until after 31 March 2027 (except Starkville and Sawpit). */
export const CO_OSA_TOWNS_UNLOCK_AFTER = '2027-03-31';

const CO_OSA_IMMEDIATE_TOWNS: ReadonlySet<string> = new Set([
  'town of starkville',
  'starkville',
  'town of sawpit',
  'sawpit',
]);
const CO_OSA_CACHE_FLUSH_INTERVAL = 25;

const ALLOWED_PORTAL_HOSTS: ReadonlySet<string> = new Set(['apps.leg.co.gov']);
const ALLOWED_PDF_S3_HOSTS: ReadonlySet<string> = new Set([
  's3.us-east-2.amazonaws.com',
  'lg.colorado.gov.s3.us-east-2.amazonaws.com',
]);
const ALLOWED_CO_S3_PATH_PREFIX = '/lg.colorado.gov/';
const MAX_HTML_BYTES = 10_000_000;
const MAX_PDF_BYTES = 25_000_000;
const MAX_PDF_PAGES = 60;
const MAX_BOARD_MEMBERS = 9;
const DEFAULT_MAX_SEARCH_PAGES = 10;

export const CO_OSA_EXEMPTIONS: DirectorySource = {
  key: CO_OSA_EXEMPTIONS_KEY,
  state: 'CO',
  name: 'Colorado Office of the State Auditor Local Government Audit Exemption Forms',
  publisher: 'Colorado Office of the State Auditor',
  url: CO_OSA_SEARCH_URL,
  hosts: ['apps.leg.co.gov', 's3.us-east-2.amazonaws.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://leg.colorado.gov/',
    sentence:
      'Public local government audit exemption filings published by the Colorado Office of the State Auditor under C.R.S. 29-1-604; extracts governing-body members and discards all contact and preparer details in memory.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'bodySize', 'asOf'],
  notes:
    'Batches up to 80 Colorado local government entity IDs per search request for fiscal years 2025 and 2026, refuses fiscal year 2024 forms, follows verified submission PDF links, reads Governing Body Signatures with fallback to the attached board resolution, and strips all contact and preparer fields.',
};

export type CoOsaEntityOption = {
  readonly localGovId: string;
  readonly name: string;
};

export type CoOsaEntityMatch = {
  readonly localGovId: string;
  readonly portalName: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
};

export type CoOsaSearchEntry = {
  readonly submissionId: string;
  readonly submissionUrl: string;
  readonly entityName: string;
  readonly fiscalYear: number;
  readonly submissionType: string;
  readonly status: string;
  readonly filedDate: string | null;
  readonly pdfUrl: string | null;
};

export type CoOsaSearchPage = {
  readonly entries: readonly CoOsaSearchEntry[];
  readonly refusedFiscalYearCount: number;
  readonly skippedRejectedCount: number;
  readonly nextPageUrl: string | null;
};

export type CoOsaSubmissionDetail = {
  readonly entityName: string | null;
  readonly fiscalYear: number | null;
  readonly status: string | null;
  readonly filedDate: string | null;
  readonly pdfUrl: string | null;
  readonly refusedReason: 'rejected_status' | 'refused_fiscal_year_2024' | 'no_valid_pdf' | null;
};

export type CoOsaExtractedFrom = 'signature_page' | 'resolution';

export type CoOsaRejectionReason =
  | 'refused_fiscal_year_2024'
  | 'excluded_county_recreation'
  | 'town_deferred_until_april_2027'
  | 'town_signed_before_april_election'
  | 'no_governing_body_names'
  | 'board_overflow';

export type CoOsaMember = {
  readonly holder: HolderName;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly quote: string;
};

export type CoOsaExtractOptions = {
  readonly entityName: string;
  readonly unitKind?: DirectoryUnitKind;
  readonly county?: string | null;
  readonly fiscalYear: number;
  readonly sourceUrl: string;
  readonly today: string;
  readonly asOfDate?: string | null;
};

export type CoOsaExtractionResult = {
  readonly rows: readonly DirectoryRow[];
  readonly extractedFrom: CoOsaExtractedFrom | null;
  readonly detectedFiscalYear: number | null;
  readonly asOfDate: string | null;
  readonly vacantSlots: number;
  readonly rejectedReason: CoOsaRejectionReason | null;
  readonly droppedExpired: number;
  readonly droppedPiiCount: number;
};

/**
 * Only fiscal years 2025 and 2026 are accepted. Fiscal year 2024 and earlier filings carry
 * pre-May-2025 terms and are always refused.
 */
export function isAcceptedCoOsaFiscalYear(year: number | null | undefined): year is 2025 | 2026 {
  return year === 2025 || year === 2026;
}

/** Validates that a portal search or submission URL is strictly on `apps.leg.co.gov/osa/lg/`. */
export function isAllowedCoOsaPortalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_PORTAL_HOSTS.has(parsed.hostname.toLowerCase()) &&
      parsed.pathname.startsWith('/osa/lg/')
    );
  } catch {
    return false;
  }
}

/**
 * Validates that a PDF download link points strictly to the Colorado OSA portal or the official
 * `lg.colorado.gov` S3 bucket in `us-east-2`.
 */
export function isAllowedCoOsaPdfUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_PORTAL_HOSTS.has(host)) {
      return parsed.pathname.startsWith('/osa/lg/');
    }
    if (host === 'lg.colorado.gov.s3.us-east-2.amazonaws.com') {
      return true;
    }
    if (ALLOWED_PDF_S3_HOSTS.has(host)) {
      return parsed.pathname.toLowerCase().startsWith(ALLOWED_CO_S3_PATH_PREFIX);
    }
    return false;
  } catch {
    return false;
  }
}

/** Resolves a relative or absolute portal link onto `https://apps.leg.co.gov/osa/lg/...`. */
export function resolveCoOsaPortalUrl(href: string, baseUrl = CO_OSA_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    return isAllowedCoOsaPortalUrl(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

/** Resolves a PDF link from a submission page onto allowed Colorado OSA / S3 hosts. */
export function resolveCoOsaPdfUrl(href: string, baseUrl = CO_OSA_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    return isAllowedCoOsaPdfUrl(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

/**
 * Splits local government entity IDs into deterministic chunks of at most `CO_OSA_MAX_BATCH_SIZE`
 * (80) unique numeric IDs per search request.
 */
export function chunkBoardIds(
  boardIds: readonly string[],
  batchSize = CO_OSA_MAX_BATCH_SIZE,
): readonly (readonly string[])[] {
  const clamped = Math.max(1, Math.min(CO_OSA_MAX_BATCH_SIZE, Math.floor(batchSize)));
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of boardIds) {
    const id = raw.trim();
    if (!/^\d{1,12}$/u.test(id) || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }
  const chunks: (readonly string[])[] = [];
  for (let i = 0; i < uniqueIds.length; i += clamped) {
    chunks.push(uniqueIds.slice(i, i + clamped));
  }
  return chunks;
}

/**
 * Builds an OSA portal search URL for a single accepted fiscal year (2025 or 2026) and up to 80
 * board IDs in one request. Square brackets are percent-encoded (`%5B`, `%5D`). Returns null for
 * fiscal year 2024 or any other unaccepted year.
 */
export function buildCoOsaSearchUrl(options: {
  readonly fiscalYear: number;
  readonly localGovIds?: readonly string[];
  readonly page?: number;
}): string | null {
  if (!isAcceptedCoOsaFiscalYear(options.fiscalYear)) return null;

  const params = new URLSearchParams();
  params.set('q[sub_type_eq]', '0');
  params.set('q[year_eq]', String(options.fiscalYear));

  if (options.localGovIds !== undefined && options.localGovIds.length > 0) {
    const firstChunk = chunkBoardIds(options.localGovIds, CO_OSA_MAX_BATCH_SIZE)[0] ?? [];
    for (const id of firstChunk) {
      params.append('q[local_gov_id_in][]', id);
    }
  }

  if (options.page !== undefined && options.page > 1) {
    params.set('page', String(Math.floor(options.page)));
  }

  return `${CO_OSA_SEARCH_URL}?${params.toString()}`;
}

/** Normalizes a Colorado district or municipal name for unambiguous portal matching. */
export function normalizeCoEntityName(raw: string): string {
  return words(raw.normalize('NFKC'))
    .toLowerCase()
    .replace(/^the\s+/u, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\bctr\.?\b/gu, 'center')
    .replace(/\bpointe\b/gu, 'point')
    .replace(/\b(?:no\.?|number)\s*(?=\d)/gu, '')
    .replace(/#\s*(?=\d)/gu, '')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\bmetro\.?\s+dist(?:rict|\.)?(?=(?:\s+\d+)?$)/u, 'metropolitan district')
    .replace(/\bprotect\.?\s+dist(?:rict|\.)?(?=(?:\s+\d+)?$)/u, 'protection district')
    .replace(/\bdist\.?(?=(?:\s+\d+)?$)/u, 'district')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[^a-z0-9'\s-]/gu, ' ')
    .replace(/-/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const EXCLUDED_COUNTY_RECREATION_RE =
  /\b(?:sheridan\s+lake[\s-]+brandon\s+recreation|west\s+kiowa\s+recreation|central\s+kiowa\s+recreation|county\s+recreation\s+district)\b/iu;

/**
 * County recreation districts organized under C.R.S. 30-20-703 are governed as decided by the
 * county board rather than proved elected Title 32 boards, so they are excluded.
 */
export function isExcludedCountyRecreationDistrict(entityName: string): boolean {
  return EXCLUDED_COUNTY_RECREATION_RE.test(entityName);
}

/** Classifies a Colorado OSA entity name into a canonical `DirectoryUnitKind`. */
export function classifyCoOsaUnitKind(entityName: string): DirectoryUnitKind {
  const lower = entityName.toLowerCase();
  if (/\b(?:school\s+district|re-?\d+[a-z]?|jt-?\d+|boces)\b/u.test(lower)) {
    return 'school_district';
  }
  if (/^town\s+of\b|\btown$/u.test(lower)) return 'town';
  if (/^city\s+of\b|\bcity$/u.test(lower)) return 'city';
  if (/\bcounty$/u.test(lower) && !/\bdistrict\b/u.test(lower)) return 'county';
  return 'special_district';
}

/** Extracts `(localGovId, name)` options from the OSA search page's local-government `<select>`. */
export function parseCoOsaEntityOptions(html: string): readonly CoOsaEntityOption[] {
  const $ = load(html);
  const select = $(
    'select[name*="local_gov_id"], select#q_local_gov_id_eq, select#q_local_gov_id_in',
  ).first();
  if (select.length === 0) return [];

  const options: CoOsaEntityOption[] = [];
  const seen = new Set<string>();
  select.find('option').each((_idx, el) => {
    const id = ($(el).attr('value') ?? '').trim();
    const name = words($(el).text());
    if (!/^\d{1,12}$/u.test(id) || name === '' || seen.has(id) || containsAnyPii(name)) return;
    seen.add(id);
    options.push({ localGovId: id, name });
  });
  return options;
}

/**
 * Returns the date (`YYYY-MM-DD`) of the most recent regular Colorado municipal election
 * (first Tuesday in April of even-numbered years under C.R.S. § 31-10-108) on or before `today`.
 */
export function lastColoradoAprilMunicipalElection(today: string): string {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const firstTuesdayOfApril = (y: number): string => {
    const april1Dow = new Date(Date.UTC(y, 3, 1)).getUTCDay(); // 0=Sun..6=Sat; Tue=2
    const day = 1 + ((2 - april1Dow + 7) % 7);
    return `${String(y)}-04-${String(day).padStart(2, '0')}`;
  };
  let candidateYear = year % 2 === 0 ? year : year - 1;
  let electionDate = firstTuesdayOfApril(candidateYear);
  if (electionDate > today) {
    candidateYear -= 2;
    electionDate = firstTuesdayOfApril(candidateYear);
  }
  return electionDate;
}

/** True when a Colorado town is in the immediate allowlist (Starkville or Sawpit). */
export function isImmediateCoOsaTown(entityName: string): boolean {
  return CO_OSA_IMMEDIATE_TOWNS.has(normalizeCoEntityName(entityName));
}

/**
 * True when a Colorado town is eligible to load on `today`.
 * Starkville and Sawpit load immediately; all other Colorado towns wait until after 31 March 2027.
 */
export function isCoOsaTownEligibleOn(entityName: string, today: string): boolean {
  return today > CO_OSA_TOWNS_UNLOCK_AFTER || isImmediateCoOsaTown(entityName);
}

/**
 * Unambiguously matches Colorado special districts and towns from pipeline units against the OSA
 * portal's entity dropdown options. Drops ambiguous names, excluded county recreation districts,
 * and (when `today` is supplied on or before 31 March 2027) Colorado towns outside Starkville and
 * Sawpit.
 */
export function matchCoOsaEntities(
  options: readonly CoOsaEntityOption[],
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today?: string,
): readonly CoOsaEntityMatch[] {
  const portalByNorm = new Map<string, CoOsaEntityOption | null>();
  for (const option of options) {
    if (isExcludedCountyRecreationDistrict(option.name)) continue;
    const key = normalizeCoEntityName(option.name);
    if (key === '') continue;
    portalByNorm.set(key, portalByNorm.has(key) ? null : option);
  }

  const unitByNorm = new Map<
    string,
    Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'> | null
  >();
  for (const unit of units) {
    if (unit.state !== 'CO') continue;
    if (unit.kind !== 'special_district' && unit.kind !== 'city') continue;
    if (isExcludedCountyRecreationDistrict(unit.name)) continue;
    const key = normalizeCoEntityName(unit.name);
    if (key === '') continue;
    unitByNorm.set(key, unitByNorm.has(key) ? null : unit);
  }

  const matches: CoOsaEntityMatch[] = [];
  const seenGovIds = new Set<string>();
  for (const [normKey, unit] of unitByNorm) {
    if (unit === null) continue;
    const option = portalByNorm.get(normKey);
    if (option === undefined || option === null || seenGovIds.has(option.localGovId)) continue;
    const unitKind: DirectoryUnitKind =
      unit.kind === 'special_district' ? 'special_district' : classifyCoOsaUnitKind(option.name);
    if (
      today !== undefined &&
      unitKind === 'town' &&
      !isCoOsaTownEligibleOn(option.name, today) &&
      !isCoOsaTownEligibleOn(unit.name, today)
    ) {
      continue;
    }
    seenGovIds.add(option.localGovId);
    matches.push({
      localGovId: option.localGovId,
      portalName: option.name,
      unitKey: unit.source_key,
      unitName: unit.name,
      unitKind,
    });
  }
  return matches;
}

function parseFiscalYearToken(raw: string): number | null {
  const match = /\b(20\d{2})\b/u.exec(raw);
  if (match?.[1] === undefined) return null;
  const year = Number.parseInt(match[1], 10);
  return year >= 2000 && year <= 2100 ? year : null;
}

function urlImpliesRefusedFiscalYear(url: string): boolean {
  const match = /\/published_exemptions\/(20\d{2})\//iu.exec(url);
  if (match?.[1] === undefined) return false;
  const year = Number.parseInt(match[1], 10);
  return !isAcceptedCoOsaFiscalYear(year);
}

function isRejectedText(raw: string): boolean {
  return /\breject(?:ed|ion)?\b|\bwithdrawn\b|\bvoid(?:ed)?\b|\bsuperseded\b/iu.test(raw);
}

function isExemptionSubmissionType(raw: string): boolean {
  if (raw === '') return true;
  if (/\bexemption\b/iu.test(raw)) return true;
  if (/\b(?:audit|extension|single\s+audit|financial\s+statement)\b/iu.test(raw)) return false;
  return true;
}

/**
 * Parses the OSA search results HTML (`div.submission-item` cards on the live portal, with
 * fallback to table rows) into accepted 2025/2026 exemption entries. Refuses fiscal year 2024
 * and earlier rows, rejected filings, and non-exemption audits/extensions.
 */
export function parseCoOsaSearchResultsHtml(
  html: string,
  baseUrl = CO_OSA_BASE_URL,
): CoOsaSearchPage {
  const $ = load(html);
  const entries: CoOsaSearchEntry[] = [];
  const seenIds = new Set<string>();
  let refusedFiscalYearCount = 0;
  let skippedRejectedCount = 0;

  const submissionItems = $('div.submission-item');
  if (submissionItems.length > 0) {
    submissionItems.each((_idx, item) => {
      const titleLink = $(item).find('.submission-title a[href]').first();
      let submissionId: string | null = null;
      let submissionUrl: string | null = null;
      let directPdfUrl: string | null = null;

      const anchors =
        titleLink.length > 0
          ? [titleLink[0], ...$(item).find('a[href]').toArray()]
          : $(item).find('a[href]').toArray();
      for (const anchor of anchors) {
        if (anchor === undefined) continue;
        const href = $(anchor).attr('href') ?? '';
        if (submissionId === null) {
          const portal = resolveCoOsaPortalUrl(href, baseUrl);
          if (portal !== null) {
            const idMatch = /\/osa\/lg\/submissions\/(\d+)(?:[/?#]|$)/u.exec(portal);
            if (idMatch?.[1] !== undefined) {
              submissionId = idMatch[1];
              submissionUrl = `${CO_OSA_BASE_URL}/osa/lg/submissions/${submissionId}`;
            }
          }
        }
        if (directPdfUrl === null) {
          const pdfCandidate = resolveCoOsaPdfUrl(href, baseUrl);
          if (pdfCandidate !== null && /\.pdf(?:[?#]|$)/iu.test(pdfCandidate)) {
            const linkText = words($(anchor).text());
            if (!isRejectedText(pdfCandidate) && !isRejectedText(linkText)) {
              directPdfUrl = pdfCandidate;
            }
          }
        }
      }

      if (submissionId === null || submissionUrl === null || seenIds.has(submissionId)) return;

      const titleText = words($(item).find('.submission-title').first().text());
      const itemText = words($(item).text());
      if (isRejectedText(titleText) || isRejectedText(itemText)) {
        skippedRejectedCount += 1;
        return;
      }
      if (!isExemptionSubmissionType(titleText)) return;

      const yearLabelMatch = /\bYear\s*:\s*(20\d{2})\b/iu.exec(itemText);
      const fiscalYear =
        yearLabelMatch?.[1] !== undefined
          ? Number.parseInt(yearLabelMatch[1], 10)
          : parseFiscalYearToken(titleText !== '' ? titleText : itemText);
      if (!isAcceptedCoOsaFiscalYear(fiscalYear)) {
        refusedFiscalYearCount += 1;
        return;
      }
      if (directPdfUrl !== null && urlImpliesRefusedFiscalYear(directPdfUrl)) {
        refusedFiscalYearCount += 1;
        return;
      }

      const lgRaw = words($(item).find('.submission-lg').first().text());
      const fallbackFromTitle = /\bfor\s+(.+)$/iu.exec(titleText)?.[1] ?? '';
      const entityName = words(
        (lgRaw !== '' ? lgRaw : fallbackFromTitle).replace(/\s+#\d+(?:\.\d+)?$/u, ''),
      );
      if (
        entityName === '' ||
        containsAnyPii(entityName) ||
        isExcludedCountyRecreationDistrict(entityName)
      ) {
        return;
      }

      const filedMatch = /\b(?:Received|Submitted|Filed)\s*:\s*([A-Za-z0-9, /-]{6,30})/iu.exec(
        itemText,
      );
      const filedDate = filedMatch?.[1] !== undefined ? normalizeAuditDate(filedMatch[1]) : null;

      seenIds.add(submissionId);
      entries.push({
        submissionId,
        submissionUrl,
        entityName,
        fiscalYear,
        submissionType: 'Exemption',
        status: 'Submitted',
        filedDate,
        pdfUrl: directPdfUrl,
      });
    });
  } else {
    $('table').each((_tableIdx, table) => {
      const headers: string[] = [];
      $(table)
        .find('thead tr th, tr:first-child th')
        .each((_idx, th) => {
          headers.push(words($(th).text()).toLowerCase());
        });

      const entityCol = headers.findIndex((h) =>
        /\b(?:local\s+government|entity|government|district|name)\b/u.test(h),
      );
      const yearCol = headers.findIndex((h) => /\b(?:fiscal\s+year|year|fy)\b/u.test(h));
      const typeCol = headers.findIndex((h) => /\b(?:submission\s+type|type|form)\b/u.test(h));
      const statusCol = headers.findIndex((h) => /\b(?:status|state|decision)\b/u.test(h));
      const filedCol = headers.findIndex((h) =>
        /\b(?:received|submitted|filed|date\s+received|submission\s+date)\b/u.test(h),
      );

      const bodyRows = $(table).find('tbody tr');
      const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);

      targetRows.each((_rowIdx, tr) => {
        const cells = $(tr).find('td');
        if (cells.length === 0) return;

        const cellText = (idx: number): string =>
          idx >= 0 && idx < cells.length ? words($(cells[idx]).text()) : '';

        let submissionId: string | null = null;
        let submissionUrl: string | null = null;
        let directPdfUrl: string | null = null;

        for (const anchor of $(tr).find('a[href]').toArray()) {
          const href = $(anchor).attr('href') ?? '';
          const portal = resolveCoOsaPortalUrl(href, baseUrl);
          if (portal !== null) {
            const idMatch = /\/osa\/lg\/submissions\/(\d+)(?:[/?#]|$)/u.exec(portal);
            if (idMatch?.[1] !== undefined) {
              submissionId = idMatch[1];
              submissionUrl = `${CO_OSA_BASE_URL}/osa/lg/submissions/${submissionId}`;
            }
          }
          const pdfCandidate = resolveCoOsaPdfUrl(href, baseUrl);
          if (pdfCandidate !== null && /\.pdf(?:[?#]|$)/iu.test(pdfCandidate)) {
            const linkText = words($(anchor).text());
            if (!isRejectedText(pdfCandidate) && !isRejectedText(linkText)) {
              directPdfUrl = pdfCandidate;
            }
          }
        }

        if (submissionId === null || submissionUrl === null || seenIds.has(submissionId)) return;

        const rowText = words($(tr).text());
        const status = statusCol >= 0 ? cellText(statusCol) : '';
        const submissionType = typeCol >= 0 ? cellText(typeCol) : '';

        if (isRejectedText(status) || isRejectedText(submissionType)) {
          skippedRejectedCount += 1;
          return;
        }
        if (!isExemptionSubmissionType(submissionType)) return;

        const yearText = yearCol >= 0 ? cellText(yearCol) : rowText;
        const fiscalYear = parseFiscalYearToken(yearText);
        if (!isAcceptedCoOsaFiscalYear(fiscalYear)) {
          refusedFiscalYearCount += 1;
          return;
        }

        if (directPdfUrl !== null && urlImpliesRefusedFiscalYear(directPdfUrl)) {
          refusedFiscalYearCount += 1;
          return;
        }

        const entityName = entityCol >= 0 ? cellText(entityCol) : cellText(0);
        if (
          entityName === '' ||
          containsAnyPii(entityName) ||
          isExcludedCountyRecreationDistrict(entityName)
        ) {
          return;
        }

        const filedDate = filedCol >= 0 ? normalizeAuditDate(cellText(filedCol)) : null;

        seenIds.add(submissionId);
        entries.push({
          submissionId,
          submissionUrl,
          entityName,
          fiscalYear,
          submissionType: submissionType !== '' ? submissionType : 'Exemption',
          status: status !== '' ? status : 'Submitted',
          filedDate,
          pdfUrl: directPdfUrl,
        });
      });
    });
  }

  let nextPageUrl: string | null = null;
  const nextAnchor = $('a[rel="next"], .pagination .next_page a, .pagination a.next').first();
  if (nextAnchor.length > 0) {
    const href = nextAnchor.attr('href') ?? '';
    nextPageUrl = resolveCoOsaPortalUrl(href, baseUrl);
  }

  return {
    entries,
    refusedFiscalYearCount,
    skippedRejectedCount,
    nextPageUrl,
  };
}

/**
 * Parses an OSA submission detail page (`/osa/lg/submissions/<id>`) and chooses the best verified
 * non-rejected exemption PDF link. Never guesses a file address; refuses rejected submissions and
 * fiscal year 2024 filings.
 */
export function parseCoOsaSubmissionDetailHtml(
  html: string,
  baseUrl = CO_OSA_BASE_URL,
): CoOsaSubmissionDetail {
  const $ = load(html);
  const fullText = words($.root().text());

  const labeledFields = new Map<string, string>();
  $('p').each((_idx, p) => {
    const strong = $(p).find('strong').first();
    if (strong.length === 0) return;
    const label = words(strong.text()).toLowerCase().replace(/:$/u, '');
    const value = words($(p).clone().find('strong').remove().end().text());
    if (label !== '' && value !== '') labeledFields.set(label, value);
  });

  const statusFromLabel =
    labeledFields.get('submission status') ?? labeledFields.get('status') ?? null;
  const statusMatch = /\bStatus\s*:\s*([A-Za-z][A-Za-z /-]{1,40})/iu.exec(fullText);
  const status = statusFromLabel ?? (statusMatch?.[1] !== undefined ? words(statusMatch[1]) : null);

  const yearFromLabel = parseFiscalYearToken(
    labeledFields.get('submission year') ??
      labeledFields.get('fiscal year') ??
      labeledFields.get('year') ??
      '',
  );
  const yearMatch = /\b(?:Submission|Fiscal)?\s*Year\s*:\s*(20\d{2})\b/iu.exec(fullText);
  const fiscalYear =
    yearFromLabel ?? (yearMatch?.[1] !== undefined ? Number.parseInt(yearMatch[1], 10) : null);

  const entityFromLabel =
    labeledFields.get('local government') ?? labeledFields.get('entity') ?? null;
  const entityMatch =
    /\b(?:Local\s+Government|Entity(?:\s+Name)?)\s*:\s*([^\n|]{3,140}?)(?=\s+(?:Fiscal\s+Year|Year|Submission|Status|Type|Received)\s*:|$)/iu.exec(
      fullText,
    );
  const rawEntity =
    (entityFromLabel ?? (entityMatch?.[1] !== undefined ? words(entityMatch[1]) : null))?.replace(
      /\s+#\d+(?:\.\d+)?$/u,
      '',
    ) ?? null;
  const entityName =
    rawEntity !== null && rawEntity !== '' && !containsAnyPii(rawEntity) ? rawEntity : null;

  const dateFromLabel =
    labeledFields.get('received') ??
    labeledFields.get('submitted') ??
    labeledFields.get('filed') ??
    labeledFields.get('submission date') ??
    null;
  const dateMatch =
    /\b(?:Received|Submitted|Filed|Submission\s+Date)\s*:\s*([A-Za-z0-9, /-]{6,30})/iu.exec(
      fullText,
    );
  const filedDate = normalizeAuditDate(dateFromLabel ?? dateMatch?.[1] ?? null);

  if (status !== null && isRejectedText(status)) {
    return {
      entityName,
      fiscalYear,
      status,
      filedDate,
      pdfUrl: null,
      refusedReason: 'rejected_status',
    };
  }

  if (fiscalYear !== null && !isAcceptedCoOsaFiscalYear(fiscalYear)) {
    return {
      entityName,
      fiscalYear,
      status,
      filedDate,
      pdfUrl: null,
      refusedReason: 'refused_fiscal_year_2024',
    };
  }

  type PdfCandidate = {
    readonly url: string;
    readonly label: string;
    readonly score: number;
  };
  const candidates: PdfCandidate[] = [];
  let sawRefusedYearPdf = false;
  let sawRejectedPdf = false;

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const resolved = resolveCoOsaPdfUrl(href, baseUrl);
    if (resolved === null) continue;
    if (!/\.pdf(?:[?#]|$)/iu.test(resolved) && !/\bpdf\b|\bdownload\b/iu.test($(el).text())) {
      continue;
    }

    const label = words($(el).text());
    const decodedPath = (() => {
      try {
        return decodeURIComponent(new URL(resolved).pathname);
      } catch {
        return resolved;
      }
    })();
    const combined = `${decodedPath} ${label}`;

    if (isRejectedText(combined)) {
      sawRejectedPdf = true;
      continue;
    }
    if (urlImpliesRefusedFiscalYear(resolved)) {
      sawRefusedYearPdf = true;
      continue;
    }

    // Ignore standalone board minutes / letters when an actual exemption application PDF exists.
    let score = 10;
    if (/\bpublished_exemptions\b|\bexemption\b/iu.test(combined)) score += 10;
    if (/\brevised\b|\bamended\b|\bupdated\b|\bfinal\b/iu.test(combined)) score += 5;
    if (/\bboard\s+minutes\b|\bminutes\b|\bextension\b|\bletter\b/iu.test(combined)) score -= 8;

    candidates.push({ url: resolved, label, score });
  }

  const firstCandidate = candidates[0];
  if (firstCandidate === undefined) {
    return {
      entityName,
      fiscalYear,
      status,
      filedDate,
      pdfUrl: null,
      refusedReason: sawRefusedYearPdf
        ? 'refused_fiscal_year_2024'
        : sawRejectedPdf
          ? 'rejected_status'
          : 'no_valid_pdf',
    };
  }

  // Pick highest-scoring non-rejected exemption PDF; break ties in favor of the latest listed link.
  let best = firstCandidate;
  for (const candidate of candidates.slice(1)) {
    if (candidate.score >= best.score) best = candidate;
  }

  return {
    entityName,
    fiscalYear,
    status,
    filedDate,
    pdfUrl: best.url,
    refusedReason: null,
  };
}

const FORM_FY_PATTERNS: readonly RegExp[] = [
  /\bfor\s+the\s+(?:fiscal\s+|calendar\s+)?year\s+ended\s+[a-z]+\s+\d{1,2},?\s*(20\d{2})\b/iu,
  /\bfor\s+the\s+(?:fiscal\s+|calendar\s+)?year\s+ended\s+\d{1,2}[/-]\d{1,2}[/-](20\d{2})\b/iu,
  /\b(?:fiscal|calendar)\s+year\s+(?:ended\s+)?(?:20\d{2}\s*-\s*)?(20\d{2})\b/iu,
  /\bapplication\s+for\s+exemption\s+from\s+audit[^\n]{0,80}?\b(20\d{2})\b/iu,
  /\bfiscal\s+year\s+end(?:ed|ing)?\s*[:#-]?\s*(?:[a-z]+\s+\d{1,2},?\s*)?(20\d{2})\b/iu,
];

/**
 * Inspects the exemption form's text pages to detect the form's actual fiscal year.
 * Catches fiscal year 2024 forms even when uploaded into a 2025 portal slot.
 */
export function detectCoOsaFormFiscalYear(pages: readonly string[]): number | null {
  const years = new Set<number>();
  // Check front pages and resolution/signature pages where the fiscal year is declared.
  const inspectPages = pages.length <= 10 ? pages : [...pages.slice(0, 5), ...pages.slice(-8)];

  for (const page of inspectPages) {
    for (const pattern of FORM_FY_PATTERNS) {
      for (const match of page.matchAll(new RegExp(pattern.source, 'giu'))) {
        if (match[1] !== undefined) {
          const y = Number.parseInt(match[1], 10);
          if (y >= 2015 && y <= 2100) years.add(y);
        }
      }
    }
  }

  if (years.size === 0) return null;
  if (years.has(2026)) return 2026;
  if (years.has(2025)) return 2025;
  return Math.max(...years);
}

const PREPARER_SECTION_RE =
  /\b(?:name\s+of\s+person\s+preparing|person\s+preparing\s+application|prepared\s+by|preparer(?:'s)?\s+(?:name|signature|firm)|firm\s+name|certified\s+public\s+accountant|\bcpa\b|accounting\s+firm|bookkeeper|notary\s+public|district\s+manager|general\s+manager|legal\s+counsel|attorney|fire\s+chief|chief\s+executive|superintendent|clerk\s+to\s+the\s+board)\b/iu;

const VACANT_TOKEN_RE =
  /^(?:vacant|vacancy|open|open\s+seat|unfilled|none|n\/?a|not\s+applicable|tbd|to\s+be\s+determined|blank|[-–—_.*]+)$/iu;

const BOARD_ROLE_RE =
  /\b(president|vice[\s-]?president|chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|secretary[\s/-]*treasurer|treasurer[\s/-]*secretary|secretary|treasurer|assistant\s+secretary|assistant\s+treasurer|mayor\s+pro\s+tem|mayor|trustee|director|member|board\s+member)\b/iu;

const TRAILING_ROLE_RE =
  /(?:,\s*|\s*[-–—/]\s*|\s*\()((?:vice[\s-]?)?(?:president|chair(?:man|woman|person)?)|secretary[\s/-]*treasurer|treasurer[\s/-]*secretary|assistant\s+(?:secretary|treasurer)|secretary|treasurer|mayor\s+pro\s+tem|mayor|trustee|director|board\s+member)\)?$/iu;

const LEADING_ROLE_RE =
  /^(?:(?:board\s+member(?:'s)?\s+name|printed\s+name|member\s+name|director\s+name|name)\s*[:#-]\s*)?((?:vice[\s-]?)?(?:president|chair(?:man|woman|person)?)|secretary[\s/-]*treasurer|treasurer[\s/-]*secretary|assistant\s+(?:secretary|treasurer)|secretary|treasurer|mayor\s+pro\s+tem|mayor|trustee|director|board\s+member)\s*[:–—-]\s*(.+)$/iu;

const NON_NAME_LINE_RE =
  /\b(?:governing\s+body|signature|attest|witness|resolved|whereas|district|authority|county|state\s+of\s+colorado|board\s+of\s+directors|board\s+of\s+trustees|exemption|audit|duly\s+elected|appointed|statute|section|c\.?r\.?s\.?|page\s+\d|application|part\s+\d|print\s+the\s+names|my\s+term\s+expires|term\s+expir|dated|signed|seal|approved|adopted|motion|ayes|nays|absent|abstain|quorum|majority|certification|verify|telephone|phone|email|address|mailing|street|zip|po\s+box|firm|accountant|preparer|cpa|manager|counsel|attorney|notary)\b/iu;

const SIGNATURE_PAGE_RE =
  /\bgoverning\s+body\s+(?:signatures|approval)\b|\bprint\s+(?:or\s+type\s+)?the\s+names\s+of\s+all\s+members\b|\bboard\s+member(?:'s)?\s+name\b|\bmy\s+term\s+expires\s+on\b/iu;

const SIGNATURE_BOILERPLATE_RE =
  /^(?:i\s+attest\b|member,\s+and\s+that\b|approved\s+this\b|print\s+(?:or\s+type\s+)?the\s+names\b|a\s+majority\s+of\s+the\s+members\b|part\s+\d+\s*:|governing\s+body\b|page\s+\d+\s+of\s+\d+)/iu;

const RESOLUTION_PAGE_RE =
  /\bresolution(?:\s*\/\s*ordinance)?\s+(?:for|approving|of)\s+(?:an?\s+)?exemption\s+from\s+audit\b|\bresolution\s+(?:no\.?|number|#)?\s*[0-9a-z-]*\s*(?:for\s+)?exemption\b|\bwhereas\b[\s\S]{0,600}\bexemption\s+from\s+audit\b|\bbe\s+it\s+resolved\b[\s\S]{0,600}\b(?:exemption|board\s+of\s+directors|governing\s+body)\b/iu;

function canonicalRole(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = words(raw)
    .toLowerCase()
    .replace(/\s*\/\s*/gu, '/');
  switch (cleaned) {
    case 'president':
      return 'President';
    case 'vice president':
    case 'vice-president':
      return 'Vice President';
    case 'chair':
    case 'chairman':
    case 'chairwoman':
    case 'chairperson':
      return 'Chair';
    case 'vice chair':
    case 'vice-chair':
    case 'vice chairman':
    case 'vice chairwoman':
    case 'vice chairperson':
      return 'Vice Chair';
    case 'secretary/treasurer':
    case 'secretary-treasurer':
    case 'secretary treasurer':
    case 'treasurer/secretary':
    case 'treasurer-secretary':
    case 'treasurer secretary':
      return 'Secretary/Treasurer';
    case 'secretary':
      return 'Secretary';
    case 'treasurer':
      return 'Treasurer';
    case 'assistant secretary':
      return 'Assistant Secretary';
    case 'assistant treasurer':
      return 'Assistant Treasurer';
    case 'mayor':
      return 'Mayor';
    case 'mayor pro tem':
      return 'Mayor Pro Tem';
    case 'trustee':
      return 'Trustee';
    case 'director':
    case 'board member':
    case 'member':
      return 'Director';
    default:
      return null;
  }
}

function parseCoTermEnd(
  raw: string | null | undefined,
  unitKind: DirectoryUnitKind,
): {
  readonly termEnd: string | null;
  readonly rawYear: number | null;
} {
  if (raw === null || raw === undefined) return { termEnd: null, rawYear: null };
  const cleaned = words(raw).replace(/^[:;,\s-]+|[:;,\s-]+$/gu, '');
  if (cleaned === '' || VACANT_TOKEN_RE.test(cleaned)) return { termEnd: null, rawYear: null };

  // Handle MM/YYYY or M/YYYY format common on Colorado exemption forms (e.g., "05/2027" or "5/2029").
  const mmYyyy = /\b(\d{1,2})\s*\/\s*(20\d{2})\b/u.exec(cleaned);
  let normalized: string | null = null;
  if (mmYyyy?.[1] !== undefined && mmYyyy[2] !== undefined) {
    const m = Number.parseInt(mmYyyy[1], 10);
    const y = Number.parseInt(mmYyyy[2], 10);
    if (m >= 1 && m <= 12 && y >= 2000 && y <= 2100) {
      normalized = `${String(y)}-${String(m).padStart(2, '0')}`;
    }
  }
  if (normalized === null && /^(20\d{2})$/u.test(cleaned)) {
    normalized = cleaned;
  }
  if (normalized === null) {
    normalized = normalizeAuditDate(cleaned);
  }
  if (normalized === null) return { termEnd: null, rawYear: null };

  const rawYear = Number.parseInt(normalized.slice(0, 4), 10);
  if (!Number.isInteger(rawYear)) return { termEnd: null, rawYear: null };

  // Title 32 special district regular terms end in odd-year May cycles; 2028 on a special district
  // form is a known misprint or old cycle, so keep the member name and hold the term as unknown.
  if (unitKind === 'special_district' && rawYear === 2028) {
    return { termEnd: null, rawYear };
  }

  return { termEnd: normalized, rawYear };
}

function isTermExpired(termEnd: string | null, rawYear: number | null, today: string): boolean {
  const todayYear = Number.parseInt(today.slice(0, 4), 10);
  if (termEnd === null) {
    // Only reject if rawYear was strictly before today's year and not the held 2028 special-district case.
    return rawYear !== null && rawYear !== 2028 && rawYear < todayYear;
  }
  if (termEnd.length === 10) return termEnd < today;
  if (termEnd.length === 7) return termEnd < today.slice(0, 7);
  if (termEnd.length === 4) return Number.parseInt(termEnd, 10) < todayYear;
  return false;
}

function splitNameAndRole(raw: string): {
  readonly holder: HolderName | null;
  readonly role: string | null;
  readonly isVacant: boolean;
} {
  const { cleaned } = stripInlinePii(raw);
  const trimmed = words(cleaned)
    .replace(/^(?:\d{1,2}\s*[.):-]\s*|[-•*]\s*)/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (trimmed === '' || VACANT_TOKEN_RE.test(trimmed)) {
    return { holder: null, role: null, isVacant: trimmed !== '' };
  }
  if (PREPARER_SECTION_RE.test(trimmed)) {
    return { holder: null, role: null, isVacant: false };
  }

  let namePart = trimmed;
  let role: string | null = null;

  const leading = LEADING_ROLE_RE.exec(namePart);
  if (leading?.[1] !== undefined && leading[2] !== undefined) {
    role = canonicalRole(leading[1]);
    namePart = words(leading[2]);
  }

  const trailing = TRAILING_ROLE_RE.exec(namePart);
  if (trailing?.[1] !== undefined) {
    role = role ?? canonicalRole(trailing[1]);
    namePart = words(namePart.slice(0, trailing.index));
  }

  // Strip trailing parenthetical credentials or empty markers, but never keep CPA/Esq preparers.
  if (/\b(?:cpa|esq\.?|attorney|manager|accountant)\b/iu.test(namePart)) {
    return { holder: null, role: null, isVacant: false };
  }

  if (VACANT_TOKEN_RE.test(namePart)) {
    return { holder: null, role: null, isVacant: true };
  }

  if (NON_NAME_LINE_RE.test(namePart)) {
    return { holder: null, role: null, isVacant: false };
  }

  const parsed = holderName(namePart);
  if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
    return { holder: null, role: null, isVacant: false };
  }
  return { holder: parsed, role, isVacant: false };
}

function extractSigningDate(pages: readonly string[]): string | null {
  const tail = pages.slice(-6);
  const patterns: readonly RegExp[] = [
    /\b(?:adopted|approved|dated|signed)\s+(?:this\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([a-z]+),?\s*(20\d{2})\b/iu,
    /\b(?:adopted|approved|dated|signed)\s*(?:on|:)?\s*([a-z]+\s+\d{1,2},?\s*20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})/iu,
    /\bdate\s*[:#-]\s*(\d{1,2}\/\d{1,2}\/20\d{2}|[a-z]+\s+\d{1,2},?\s*20\d{2}|20\d{2}-\d{2}-\d{2})/iu,
  ];
  for (const page of tail) {
    for (const pattern of patterns) {
      const match = pattern.exec(page);
      if (match === null) continue;
      const cleaned =
        match[1] !== undefined && match[2] !== undefined && match[3] !== undefined
          ? `${match[2]} ${match[1]}, ${match[3]}`
          : (match[1] ?? '');
      const date = normalizeAuditDate(cleaned);
      if (date !== null) return date;
    }
  }
  return null;
}

type RawBlockExtraction = {
  readonly members: readonly CoOsaMember[];
  readonly vacantSlots: number;
  readonly droppedExpired: number;
  readonly droppedPiiCount: number;
};

/**
 * Extracts members from the "Governing Body Signatures" page(s): handles the official OSA paired
 * block layout ("Board member's name:" / "My term expires on:") as well as tabular signature pages.
 * Never reads a name from a signature line alone and strips all contact/preparer PII.
 */
function parseSignaturePages(
  pages: readonly string[],
  unitKind: DirectoryUnitKind,
  today: string,
): RawBlockExtraction {
  const members: CoOsaMember[] = [];
  const seenKeys = new Set<string>();
  let vacantSlots = 0;
  let droppedExpired = 0;
  let droppedPiiCount = 0;

  for (const page of pages) {
    const rawLines = page.split(/\r?\n/u);
    let inPreparerBlock = false;
    let pending: {
      holder: HolderName;
      role: string | null;
      quoteParts: string[];
    } | null = null;
    let standaloneCandidate: {
      holder: HolderName;
      role: string | null;
    } | null = null;

    const flushPending = (termRaw: string | null): void => {
      if (pending === null) return;
      const { termEnd, rawYear } = parseCoTermEnd(termRaw, unitKind);
      if (isTermExpired(termEnd, rawYear, today)) {
        droppedExpired += 1;
        pending = null;
        return;
      }
      const key = pending.holder.full.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        const quote = words(pending.quoteParts.join(' | ')).slice(0, 240);
        if (containsAnyPii(quote)) {
          droppedPiiCount += 1;
        } else {
          members.push({
            holder: pending.holder,
            role: pending.role,
            termEnd,
            quote,
          });
        }
      }
      pending = null;
    };

    for (const rawLine of rawLines) {
      const { cleaned: line, stripped } = stripInlinePii(rawLine);
      if (stripped > 0) droppedPiiCount += stripped;
      if (line === '') continue;

      if (PREPARER_SECTION_RE.test(line)) {
        flushPending(null);
        standaloneCandidate = null;
        inPreparerBlock = true;
        continue;
      }
      if (SIGNATURE_PAGE_RE.test(line)) {
        inPreparerBlock = false;
      }
      if (inPreparerBlock) continue;

      // Skip signature-only lines ("Signed: ..." / "Signature: ...") and form boilerplate so
      // signatures and attestation text never become names.
      if (
        /^(?:signed|signature|date\s+signed|board\s+member(?:'s)?\s+signature)\s*[:#-]?/iu.test(
          line,
        ) ||
        SIGNATURE_BOILERPLATE_RE.test(line)
      ) {
        standaloneCandidate = null;
        continue;
      }

      // Pattern 1: Explicit OSA form prompt "Board member's name: <Name>" (with optional inline term).
      const namePrompt =
        /^(?:\d{1,2}\s*[.):-]?\s*)?(?:print\s+)?(?:board\s+member(?:'s)?\s+name|printed\s+name|member\s+name)\s*[:#-]\s*(.*)$/iu.exec(
          line,
        );
      if (namePrompt !== null) {
        flushPending(null);
        standaloneCandidate = null;
        const afterLabel = words(namePrompt[1] ?? '');
        const inlineTermSplit =
          /^(.+?)\s+(?:my\s+term\s+expires\s+on|term\s+expir(?:es|ation)(?:\s+on|\s+date)?)\s*[:#-]?\s*(.*)$/iu.exec(
            afterLabel,
          );
        const nameChunk = inlineTermSplit?.[1] ?? afterLabel;
        const inlineTerm = inlineTermSplit?.[2] ?? null;

        if (nameChunk === '' || VACANT_TOKEN_RE.test(nameChunk)) {
          vacantSlots += 1;
          continue;
        }
        const parsed = splitNameAndRole(nameChunk);
        if (parsed.isVacant) {
          vacantSlots += 1;
          continue;
        }
        if (parsed.holder !== null) {
          pending = {
            holder: parsed.holder,
            role: parsed.role,
            quoteParts: [
              `Board member's name: ${parsed.holder.full}${parsed.role !== null ? ` (${parsed.role})` : ''}`,
            ],
          };
          if (inlineTerm !== null && inlineTerm !== '') {
            pending.quoteParts.push(`Term expires: ${words(inlineTerm)}`);
            flushPending(inlineTerm);
          }
        }
        continue;
      }

      // Pattern 2: Term expiration line paired with the preceding board member name — handles both
      // colon-delimited ("My term expires on: May 2027") and live OSA form tab/space layout
      // ("My term expires on\tMay 2027" / "My term expires on\t2029").
      const termPrompt =
        /^(?:my\s+term\s+expires\s+on|term\s+expir(?:es|ation)(?:\s+on|\s+date)?)(?:\s*[:#-]\s*|\s+|$)(.*)$/iu.exec(
          line,
        );
      if (termPrompt !== null) {
        const termText = words(termPrompt[1] ?? '');
        if (pending !== null) {
          if (termText !== '') pending.quoteParts.push(`My term expires on: ${termText}`);
          flushPending(termText);
        } else if (standaloneCandidate !== null) {
          pending = {
            holder: standaloneCandidate.holder,
            role: standaloneCandidate.role,
            quoteParts: [
              `${standaloneCandidate.holder.full}${standaloneCandidate.role !== null ? ` (${standaloneCandidate.role})` : ''}`,
              ...(termText !== '' ? [`My term expires on: ${termText}`] : []),
            ],
          };
          standaloneCandidate = null;
          flushPending(termText);
        }
        continue;
      }

      // Pattern 3: Role line paired with pending member (e.g., "Title: President").
      const titlePrompt = /^(?:title|office|position|role)\s*[:#-]\s*(.+)$/iu.exec(line);
      if (titlePrompt?.[1] !== undefined && pending !== null) {
        const maybeRole = canonicalRole(titlePrompt[1]);
        if (maybeRole !== null && pending.role === null) {
          pending.role = maybeRole;
          pending.quoteParts.push(`Role: ${maybeRole}`);
        }
        continue;
      }

      // Pattern 4: Tabular row on a Governing Body Signatures page (`Name \t Title \t May 2027`).
      const columns = rawLine
        .split(/\t|\s{3,}|\s*\|\s*/u)
        .map((c) => stripInlinePii(c).cleaned)
        .filter((c) => c !== '');
      if (columns.length >= 2) {
        standaloneCandidate = null;
        const firstCol = columns[0];
        if (firstCol === undefined) continue;
        if (/^(?:name|board\s+member|printed\s+name|title|term|signature)/iu.test(firstCol)) {
          continue;
        }
        const parsed = splitNameAndRole(firstCol);
        if (parsed.isVacant) {
          vacantSlots += 1;
          continue;
        }
        if (parsed.holder !== null) {
          flushPending(null);
          let role = parsed.role;
          let termRaw: string | null = null;
          for (const col of columns.slice(1)) {
            if (role === null && BOARD_ROLE_RE.test(col)) {
              role = canonicalRole(col);
            }
            if (termRaw === null && /\b20\d{2}\b/u.test(col)) {
              termRaw = col;
            }
          }
          const { termEnd, rawYear } = parseCoTermEnd(termRaw, unitKind);
          if (isTermExpired(termEnd, rawYear, today)) {
            droppedExpired += 1;
            continue;
          }
          const key = parsed.holder.full.toLowerCase();
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            const quote = words(
              [parsed.holder.full, role, termEnd ?? termRaw]
                .filter((v) => v !== null && v !== '')
                .join(' | '),
            ).slice(0, 240);
            if (!containsAnyPii(quote)) {
              members.push({ holder: parsed.holder, role, termEnd, quote });
            } else {
              droppedPiiCount += 1;
            }
          }
        }
        continue;
      }

      // Pattern 5: Standalone name line immediately above "My term expires on\t<term>" on the
      // official Colorado OSA short/long exemption form.
      const standalone = splitNameAndRole(line);
      if (standalone.isVacant) {
        vacantSlots += 1;
        standaloneCandidate = null;
      } else if (standalone.holder !== null) {
        standaloneCandidate = { holder: standalone.holder, role: standalone.role };
      } else {
        standaloneCandidate = null;
      }
    }

    flushPending(null);
  }

  return { members, vacantSlots, droppedExpired, droppedPiiCount };
}

/**
 * Fallback parser for the attached Board Resolution ("Resolution for Exemption from Audit") behind
 * the exemption form when the Governing Body Signatures name block is blank.
 */
function parseResolutionPages(
  pages: readonly string[],
  unitKind: DirectoryUnitKind,
  today: string,
): RawBlockExtraction {
  const members: CoOsaMember[] = [];
  const seenKeys = new Set<string>();
  let vacantSlots = 0;
  let droppedExpired = 0;
  let droppedPiiCount = 0;

  for (const page of pages) {
    const rawLines = page.split(/\r?\n/u);
    let inPreparerOrNotary = false;
    let inTableOrSignatories = false;
    let pending: { holder: HolderName; role: string | null; quoteParts: string[] } | null = null;

    const flushPending = (termRaw: string | null): void => {
      if (pending === null) return;
      const { termEnd, rawYear } = parseCoTermEnd(termRaw, unitKind);
      if (isTermExpired(termEnd, rawYear, today)) {
        droppedExpired += 1;
        pending = null;
        return;
      }
      const key = pending.holder.full.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        const quote = words(pending.quoteParts.join(' | ')).slice(0, 240);
        if (containsAnyPii(quote)) {
          droppedPiiCount += 1;
        } else {
          members.push({
            holder: pending.holder,
            role: pending.role,
            termEnd,
            quote,
          });
        }
      }
      pending = null;
    };

    for (const rawLine of rawLines) {
      const { cleaned: line, stripped } = stripInlinePii(rawLine);
      if (stripped > 0) droppedPiiCount += stripped;
      if (line === '') continue;

      if (PREPARER_SECTION_RE.test(line)) {
        flushPending(null);
        inPreparerOrNotary = true;
        continue;
      }
      if (
        /\b(?:printed\s+name|board\s+member|directors?\s+signing|governing\s+body\s+members|adopted\s+this|approved\s+and\s+adopted|type\s+or\s+print\s+name)\b/iu.test(
          line,
        )
      ) {
        inPreparerOrNotary = false;
        inTableOrSignatories = true;
      }
      if (inPreparerOrNotary) continue;

      // Skip legal recitals ("WHEREAS...", "NOW, THEREFORE...", "BE IT RESOLVED...").
      if (
        /^(?:whereas\b|now,?\s*therefore\b|be\s+it\s+resolved\b|section\s+\d|resolution\b)/iu.test(
          line,
        )
      ) {
        continue;
      }

      // Skip pure signature lines.
      if (/^(?:signed|signature|date\s+signed|attest)\s*[:#-]?$/iu.test(line)) {
        continue;
      }

      // Pattern A: Explicit "Board Member's Name:" / "Printed Name:" / "Director:" / "President:" lines.
      const labeledName =
        /^(?:\d{1,2}\s*[.):-]?\s*)?(?:type\s+or\s+print\s+name|printed\s+name|board\s+member(?:'s)?\s+name|director\s+name|member\s+name)\s*[:#-]\s*(.+)$/iu.exec(
          line,
        );
      if (labeledName?.[1] !== undefined) {
        flushPending(null);
        const parsed = splitNameAndRole(labeledName[1]);
        if (parsed.isVacant) {
          vacantSlots += 1;
          continue;
        }
        if (parsed.holder !== null) {
          pending = {
            holder: parsed.holder,
            role: parsed.role,
            quoteParts: [`Resolution member: ${parsed.holder.full}`],
          };
        }
        continue;
      }

      // Pattern B: Term expiration line for pending resolution member.
      const termLine =
        /^(?:my\s+term\s+expires\s+on|term\s+expir(?:es|ation)(?:\s+on|\s+date)?)\s*[:#-]\s*(.*)$/iu.exec(
          line,
        );
      if (termLine !== null) {
        const termText = words(termLine[1] ?? '');
        if (pending !== null) {
          if (termText !== '') pending.quoteParts.push(`Term expires: ${termText}`);
          flushPending(termText);
        }
        continue;
      }

      // Pattern C: Leading role label (`President: Alice Example`, `Director: Bob Example - May 2027`).
      const roleMatch = LEADING_ROLE_RE.exec(line);
      if (roleMatch?.[1] !== undefined && roleMatch[2] !== undefined) {
        flushPending(null);
        const role = canonicalRole(roleMatch[1]);
        const rest = words(roleMatch[2]);
        const termMatch =
          /\b(?:term\s+expir(?:es|ation)(?:\s+on)?\s*[:#-]?\s*)?((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s*)?20\d{2}|\d{1,2}\/(?:\d{1,2}\/)?20\d{2}|20\d{2}-\d{2}(?:-\d{2})?)\b/iu.exec(
            rest,
          );
        const nameOnly =
          termMatch !== null
            ? words(rest.slice(0, termMatch.index).replace(/[,;|–—-]+$/u, ''))
            : rest;
        const parsed = splitNameAndRole(nameOnly);
        if (parsed.isVacant) {
          vacantSlots += 1;
          continue;
        }
        if (parsed.holder !== null) {
          const termRaw = termMatch?.[1] ?? null;
          const { termEnd, rawYear } = parseCoTermEnd(termRaw, unitKind);
          if (isTermExpired(termEnd, rawYear, today)) {
            droppedExpired += 1;
            continue;
          }
          const key = parsed.holder.full.toLowerCase();
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            const finalRole = role ?? parsed.role;
            const quote = words(
              `Resolution: ${finalRole !== null ? `${finalRole} ` : ''}${parsed.holder.full}${termEnd !== null ? ` (term ends ${termEnd})` : ''}`,
            ).slice(0, 240);
            if (!containsAnyPii(quote)) {
              members.push({ holder: parsed.holder, role: finalRole, termEnd, quote });
            } else {
              droppedPiiCount += 1;
            }
          }
        }
        continue;
      }

      // Pattern D: Tabular resolution signatory rows (`Alice Example | President | May 2027` or
      // `Alice Example    May 2027    /s/ ...`).
      const columns = rawLine
        .split(/\t|\s{3,}|\s*\|\s*/u)
        .map((c) => stripInlinePii(c).cleaned)
        .filter((c) => c !== '');
      if (columns.length >= 2) {
        const firstCol = columns[0];
        if (firstCol === undefined) continue;
        if (
          /^(?:type\s+or\s+print|printed\s+name|name|board\s+member|director|title|term|signature|date)/iu.test(
            firstCol,
          )
        ) {
          inTableOrSignatories = true;
          continue;
        }
        if (!inTableOrSignatories) continue;
        const parsed = splitNameAndRole(firstCol);
        if (parsed.isVacant) {
          vacantSlots += 1;
          continue;
        }
        if (parsed.holder !== null) {
          flushPending(null);
          let role = parsed.role;
          let termRaw: string | null = null;
          for (const col of columns.slice(1)) {
            if (PREPARER_SECTION_RE.test(col)) {
              role = null;
              termRaw = '__PREPARER__';
              break;
            }
            if (role === null && BOARD_ROLE_RE.test(col)) {
              role = canonicalRole(col);
            }
            if (termRaw === null && /\b20\d{2}\b/u.test(col)) {
              termRaw = col;
            }
          }
          if (termRaw === '__PREPARER__') continue;
          const { termEnd, rawYear } = parseCoTermEnd(termRaw, unitKind);
          if (isTermExpired(termEnd, rawYear, today)) {
            droppedExpired += 1;
            continue;
          }
          const key = parsed.holder.full.toLowerCase();
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            const quote = words(
              `Resolution: ${[parsed.holder.full, role, termEnd ?? termRaw].filter((v) => v !== null && v !== '').join(' | ')}`,
            ).slice(0, 240);
            if (!containsAnyPii(quote)) {
              members.push({ holder: parsed.holder, role, termEnd, quote });
            } else {
              droppedPiiCount += 1;
            }
          }
        }
      }
    }

    flushPending(null);
  }

  return { members, vacantSlots, droppedExpired, droppedPiiCount };
}

/**
 * Extracts elected governing-body members from the text pages of a Colorado OSA audit exemption
 * form. Refuses fiscal year 2024 forms, reads Governing Body Signatures first, falls back to the
 * attached board resolution when the signature/name block is blank, and strips all PII.
 */
export function extractCoOsaExemptionPages(
  pages: readonly string[],
  options: CoOsaExtractOptions,
): CoOsaExtractionResult {
  if (isExcludedCountyRecreationDistrict(options.entityName)) {
    return {
      rows: [],
      extractedFrom: null,
      detectedFiscalYear: null,
      asOfDate: options.asOfDate ?? null,
      vacantSlots: 0,
      rejectedReason: 'excluded_county_recreation',
      droppedExpired: 0,
      droppedPiiCount: 0,
    };
  }

  const detectedFiscalYear = detectCoOsaFormFiscalYear(pages);

  // Refuse fiscal year 2024 forms both by portal metadata AND by the fiscal year printed on the form.
  if (
    !isAcceptedCoOsaFiscalYear(options.fiscalYear) ||
    (detectedFiscalYear !== null && !isAcceptedCoOsaFiscalYear(detectedFiscalYear))
  ) {
    return {
      rows: [],
      extractedFrom: null,
      detectedFiscalYear,
      asOfDate: options.asOfDate ?? null,
      vacantSlots: 0,
      rejectedReason: 'refused_fiscal_year_2024',
      droppedExpired: 0,
      droppedPiiCount: 0,
    };
  }

  const unitKind = options.unitKind ?? classifyCoOsaUnitKind(options.entityName);
  const boundedPages = pages.slice(0, MAX_PDF_PAGES);
  const signingDate = extractSigningDate(boundedPages);
  const asOfDate = options.asOfDate ?? signingDate ?? `${String(options.fiscalYear)}-12-31`;

  // Colorado statutory towns hold regular elections on the first Tuesday of April in even years:
  // load only Starkville and Sawpit before 1 April 2027, and for every town refuse any form
  // signed before the last April municipal election so pre-election rosters never overwrite
  // post-election trustees.
  if (unitKind === 'town') {
    if (!isCoOsaTownEligibleOn(options.entityName, options.today)) {
      return {
        rows: [],
        extractedFrom: null,
        detectedFiscalYear,
        asOfDate,
        vacantSlots: 0,
        rejectedReason: 'town_deferred_until_april_2027',
        droppedExpired: 0,
        droppedPiiCount: 0,
      };
    }
    const lastAprilElection = lastColoradoAprilMunicipalElection(options.today);
    const effectiveSignDate = signingDate ?? options.asOfDate ?? null;
    if (effectiveSignDate === null || effectiveSignDate < lastAprilElection) {
      return {
        rows: [],
        extractedFrom: null,
        detectedFiscalYear,
        asOfDate,
        vacantSlots: 0,
        rejectedReason: 'town_signed_before_april_election',
        droppedExpired: 0,
        droppedPiiCount: 0,
      };
    }
  }

  const signaturePages = boundedPages.filter((page) => SIGNATURE_PAGE_RE.test(page));
  const resolutionPages = boundedPages.filter((page) => RESOLUTION_PAGE_RE.test(page));

  const sigResult = parseSignaturePages(signaturePages, unitKind, options.today);
  let chosen = sigResult;
  let extractedFrom: CoOsaExtractedFrom | null =
    sigResult.members.length > 0 ? 'signature_page' : null;
  let totalDroppedPii = sigResult.droppedPiiCount;

  // Fallback to the attached board resolution when the Governing Body Signatures page is blank.
  if (chosen.members.length === 0 && resolutionPages.length > 0) {
    const resResult = parseResolutionPages(resolutionPages, unitKind, options.today);
    totalDroppedPii += resResult.droppedPiiCount;
    if (resResult.members.length > 0) {
      chosen = resResult;
      extractedFrom = 'resolution';
    }
  }

  if (chosen.members.length === 0) {
    return {
      rows: [],
      extractedFrom: null,
      detectedFiscalYear,
      asOfDate,
      vacantSlots: chosen.vacantSlots,
      rejectedReason: 'no_governing_body_names',
      droppedExpired: chosen.droppedExpired,
      droppedPiiCount: totalDroppedPii,
    };
  }

  if (chosen.members.length > MAX_BOARD_MEMBERS) {
    return {
      rows: [],
      extractedFrom,
      detectedFiscalYear,
      asOfDate,
      vacantSlots: chosen.vacantSlots,
      rejectedReason: 'board_overflow',
      droppedExpired: chosen.droppedExpired,
      droppedPiiCount: totalDroppedPii,
    };
  }

  const bodyName = unitKind === 'town' ? 'Board of Trustees' : 'Board of Directors';
  const officeTitle = unitKind === 'town' ? 'Board of Trustees' : 'Board of Directors';
  const totalSlots = chosen.members.length + chosen.vacantSlots;
  const inferredBodySize = totalSlots === 5 || totalSlots === 7 ? totalSlots : null;

  const rawRows: DirectoryRow[] = chosen.members.map((member) =>
    directoryRow({
      directory: CO_OSA_EXEMPTIONS_KEY,
      unit: {
        state: 'CO',
        name: options.entityName,
        kind: unitKind,
        county: options.county ?? null,
      },
      officeTitle,
      bodyName,
      holder: member.holder,
      role: member.role,
      termEnd: member.termEnd,
      bodySize: inferredBodySize,
      sourceUrl: options.sourceUrl,
      quote: member.quote,
      readOn: options.today,
      asOf: asOfDate,
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    extractedFrom,
    detectedFiscalYear,
    asOfDate,
    vacantSlots: chosen.vacantSlots,
    rejectedReason: cleaned.rows.length === 0 ? 'no_governing_body_names' : null,
    droppedExpired: chosen.droppedExpired,
    droppedPiiCount: totalDroppedPii + cleaned.droppedContact,
  };
}

/**
 * Runs local OCR (`pdftoppm` at 1700 px on the long side + `tesseract`) on the last 8 pages of a
 * Colorado OSA exemption PDF (and pages 1–2 when the text layer lacks a fiscal year) so scanned
 * or custom-font signature and resolution pages can still be parsed. Returns `[]` cleanly when
 * `pdftoppm` or `tesseract` is unavailable in the runtime environment.
 */
export async function ocrCoOsaExemptionTailPages(
  bytes: Uint8Array,
  options?: { readonly includeFrontPages?: boolean; readonly pageCountHint?: number | null },
): Promise<readonly string[]> {
  const workDir = await mkdtemp(join(tmpdir(), 'co-osa-ocr-'));
  try {
    const pdfPath = join(workDir, 'exemption.pdf');
    await writeFile(pdfPath, bytes);

    let totalPages = options?.pageCountHint ?? null;
    if (totalPages === null) {
      try {
        const { stdout } = await execFileAsync('pdfinfo', [pdfPath], {
          timeout: OCR_TIMEOUT_MS,
          maxBuffer: 1_000_000,
        });
        const match = /^Pages:\s*(\d+)/imu.exec(stdout);
        if (match?.[1] !== undefined) {
          totalPages = Number.parseInt(match[1], 10);
        }
      } catch {
        totalPages = null;
      }
    }

    const renderRange = async (prefix: string, first: number, last: number): Promise<string[]> => {
      const args = [
        '-png',
        '-scale-to',
        String(OCR_LONG_SIDE_PX),
        '-f',
        String(first),
        '-l',
        String(last),
        pdfPath,
        join(workDir, prefix),
      ];
      await execFileAsync('pdftoppm', args, { timeout: OCR_TIMEOUT_MS });
      return (await readdir(workDir))
        .filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.png'))
        .sort()
        .map((f) => join(workDir, f));
    };

    const imagePaths: string[] = [];
    if (totalPages !== null && totalPages > 0) {
      const boundedTotal = Math.min(totalPages, MAX_PDF_PAGES);
      const tailStart = Math.max(1, boundedTotal - OCR_TAIL_PAGES + 1);
      if (options?.includeFrontPages === true && tailStart > 2) {
        imagePaths.push(...(await renderRange('front', 1, Math.min(2, tailStart - 1))));
      }
      imagePaths.push(...(await renderRange('tail', tailStart, boundedTotal)));
    } else {
      imagePaths.push(...(await renderRange('tail', 1, OCR_TAIL_PAGES)));
    }

    const pages: string[] = [];
    for (const imgPath of imagePaths) {
      const { stdout } = await execFileAsync('tesseract', [imgPath, 'stdout', '--psm', '6'], {
        timeout: OCR_TIMEOUT_MS,
        maxBuffer: 4_000_000,
      });
      pages.push(stdout);
    }
    return pages;
  } catch {
    return [];
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * Extracts text pages from a Colorado OSA exemption PDF, falling back to `pdftoppm` + `tesseract`
 * OCR on the last 8 pages when the embedded text layer contains no readable signature or
 * resolution page.
 */
export async function extractCoOsaPdfPages(
  bytes: Uint8Array,
  ocrFallback: typeof ocrCoOsaExemptionTailPages = ocrCoOsaExemptionTailPages,
): Promise<readonly string[]> {
  let textPages: readonly string[] = [];
  try {
    const lines = await extractPdfLines(bytes);
    textPages = lines.text.split('\f');
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      try {
        const text = await extractPdfText(bytes);
        textPages = text.text.split('\f');
      } catch {
        textPages = [];
      }
    }
  }

  const hasReadableTarget = textPages.some(
    (page) => SIGNATURE_PAGE_RE.test(page) || RESOLUTION_PAGE_RE.test(page),
  );
  if (hasReadableTarget) {
    return textPages;
  }

  const includeFrontPages = detectCoOsaFormFiscalYear(textPages) === null;
  const pageCountHint = textPages.length > 0 ? textPages.length : null;
  const ocrPages = await ocrFallback(bytes, { includeFrontPages, pageCountHint });
  if (ocrPages.length === 0) {
    return textPages;
  }
  return [...textPages, ...ocrPages];
}

/** Extracts text pages from a Colorado OSA exemption PDF and runs the governing-body parser. */
export async function extractCoOsaExemptionPdf(
  bytes: Uint8Array,
  options: CoOsaExtractOptions,
  extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>,
): Promise<CoOsaExtractionResult> {
  let pages: readonly string[];
  if (extractPages !== undefined) {
    pages = await extractPages(bytes);
  } else {
    try {
      const lines = await extractPdfLines(bytes);
      pages = lines.text.split('\f');
    } catch (error) {
      if (!(error instanceof PdfUnreadable)) {
        try {
          const text = await extractPdfText(bytes);
          pages = text.text.split('\f');
        } catch {
          return {
            rows: [],
            extractedFrom: null,
            detectedFiscalYear: null,
            asOfDate: options.asOfDate ?? null,
            vacantSlots: 0,
            rejectedReason: 'no_governing_body_names',
            droppedExpired: 0,
            droppedPiiCount: 0,
          };
        }
      } else {
        return {
          rows: [],
          extractedFrom: null,
          detectedFiscalYear: null,
          asOfDate: options.asOfDate ?? null,
          vacantSlots: 0,
          rejectedReason: 'no_governing_body_names',
          droppedExpired: 0,
          droppedPiiCount: 0,
        };
      }
    }
  }

  return extractCoOsaExemptionPages(pages, options);
}

const CoOsaCachedMemberSchema = z.strictObject({
  full: z.string(),
  first: z.string().nullable(),
  middle: z.string().nullable(),
  last: z.string().nullable(),
  suffix: z.string().nullable(),
  role: z.string().nullable(),
  termEnd: z.string().nullable(),
  quote: z.string(),
});

const CoOsaCachedFormSchema = z.strictObject({
  url: z.string(),
  sha256: z.string(),
  submissionId: z.string(),
  entityName: z.string(),
  unitKind: z.enum([
    'county',
    'city',
    'town',
    'village',
    'borough',
    'township',
    'municipality',
    'school_district',
    'special_district',
    'state',
    'parish',
  ]),
  fiscalYear: z.union([z.literal(2025), z.literal(2026)]),
  extractedFrom: z.enum(['signature_page', 'resolution']).nullable(),
  detectedFiscalYear: z.number().int().nullable(),
  asOfDate: z.string().nullable(),
  vacantSlots: z.number().int().nonnegative(),
  rejectedReason: z
    .enum([
      'refused_fiscal_year_2024',
      'excluded_county_recreation',
      'town_deferred_until_april_2027',
      'town_signed_before_april_election',
      'no_governing_body_names',
      'board_overflow',
    ])
    .nullable(),
  droppedExpired: z.number().int().nonnegative(),
  droppedPiiCount: z.number().int().nonnegative(),
  members: z.array(CoOsaCachedMemberSchema),
  cachedOn: z.string(),
});

/** Default time budget (30 minutes) so Colorado OSA exemptions never time out a nightly run. */
export const CO_OSA_TIME_BUDGET_MS = 30 * 60 * 1000;

const CoOsaParsedCacheSchema = z.strictObject({
  version: z.literal(CO_OSA_CACHE_VERSION),
  lastCompletedOn: z.string().nullable(),
  scopeKey: z.string().nullable(),
  checkpointSubmissionId: z.string().nullable().optional(),
  entries: z.record(z.string(), CoOsaCachedFormSchema),
});

type CoOsaCachedForm = z.infer<typeof CoOsaCachedFormSchema>;
type CoOsaParsedCache = z.infer<typeof CoOsaParsedCacheSchema>;

function emptyCoOsaCache(): CoOsaParsedCache {
  return {
    version: CO_OSA_CACHE_VERSION,
    lastCompletedOn: null,
    scopeKey: null,
    checkpointSubmissionId: null,
    entries: {},
  };
}

async function loadCoOsaCache(ctx: RunContext): Promise<CoOsaParsedCache> {
  try {
    const stored = await ctx.bucket.getJson(CO_OSA_CACHE_KEY, CoOsaParsedCacheSchema);
    return stored ?? emptyCoOsaCache();
  } catch {
    return emptyCoOsaCache();
  }
}

async function saveCoOsaCache(ctx: RunContext, cache: CoOsaParsedCache): Promise<void> {
  try {
    await ctx.bucket.putJson(CO_OSA_CACHE_KEY, cache, CoOsaParsedCacheSchema);
  } catch {
    // Non-fatal: cache write errors never fail a directory read.
  }
}

function materializeCachedFormRows(
  entry: CoOsaCachedForm,
  today: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedPii: number } {
  if (entry.rejectedReason !== null || entry.members.length === 0) {
    return { rows: [], droppedPii: 0 };
  }
  if (entry.unitKind === 'town') {
    if (!isCoOsaTownEligibleOn(entry.entityName, today)) {
      return { rows: [], droppedPii: 0 };
    }
    const lastAprilElection = lastColoradoAprilMunicipalElection(today);
    if (entry.asOfDate === null || entry.asOfDate < lastAprilElection) {
      return { rows: [], droppedPii: 0 };
    }
  }
  const dirUnitKind: DirectoryUnitKind | null =
    entry.unitKind === 'state' ? null : entry.unitKind === 'parish' ? 'county' : entry.unitKind;
  const activeMembers = entry.members.filter((m) => {
    const parsed = parseCoTermEnd(m.termEnd, dirUnitKind ?? 'special_district');
    return !isTermExpired(parsed.termEnd, parsed.rawYear, today);
  });
  if (activeMembers.length === 0 || activeMembers.length > MAX_BOARD_MEMBERS) {
    return { rows: [], droppedPii: 0 };
  }
  const bodyName = entry.unitKind === 'town' ? 'Board of Trustees' : 'Board of Directors';
  const officeTitle = entry.unitKind === 'town' ? 'Board of Trustees' : 'Board of Directors';
  const totalSlots = activeMembers.length + entry.vacantSlots;
  const inferredBodySize = totalSlots === 5 || totalSlots === 7 ? totalSlots : null;
  const rawRows: DirectoryRow[] = activeMembers.map((member) =>
    directoryRow({
      directory: CO_OSA_EXEMPTIONS_KEY,
      unit: {
        state: 'CO',
        name: entry.entityName,
        kind: dirUnitKind,
        county: null,
      },
      officeTitle,
      bodyName,
      holder: {
        full: member.full,
        first: member.first,
        middle: member.middle,
        last: member.last,
        suffix: member.suffix as Suffix | null,
        nickname: null,
      },
      role: member.role,
      termEnd: member.termEnd,
      bodySize: inferredBodySize,
      sourceUrl: entry.url,
      quote: member.quote,
      readOn: today,
      asOf: entry.asOfDate,
    }),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedPii: cleaned.droppedContact };
}

function cacheEntryFromResult(
  pdfUrl: string,
  sha256: string,
  submissionId: string,
  entityName: string,
  unitKind: DirectoryUnitKind,
  fiscalYear: 2025 | 2026,
  extracted: CoOsaExtractionResult,
  cachedOn: string,
): CoOsaCachedForm {
  return {
    url: pdfUrl,
    sha256,
    submissionId,
    entityName,
    unitKind,
    fiscalYear,
    extractedFrom: extracted.extractedFrom,
    detectedFiscalYear: extracted.detectedFiscalYear,
    asOfDate: extracted.asOfDate,
    vacantSlots: extracted.vacantSlots,
    rejectedReason: extracted.rejectedReason,
    droppedExpired: extracted.droppedExpired,
    droppedPiiCount: extracted.droppedPiiCount,
    members: extracted.rows
      .filter((row) => row.holder !== null)
      .map((row) => ({
        full: row.holder?.full ?? '',
        first: row.holder?.first ?? null,
        middle: row.holder?.middle ?? null,
        last: row.holder?.last ?? null,
        suffix: row.holder?.suffix ?? null,
        role: row.role,
        termEnd: row.termEnd,
        quote: row.quote,
      })),
    cachedOn,
  };
}

export type ReadCoOsaExemptionsOptions = {
  /** Colorado jurisdiction units from s01-base, used to match portal board IDs when `localGovIds` is omitted. */
  readonly units?: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[];
  /** Explicit OSA local government IDs to query in batches of up to 80 per request. */
  readonly localGovIds?: readonly string[];
  /** Fiscal years to query (defaults to `[2025, 2026]`; fiscal year 2024 and earlier are always refused). */
  readonly fiscalYears?: readonly number[];
  /** Maximum board IDs per search request (clamped to `CO_OSA_MAX_BATCH_SIZE` = 80). */
  readonly batchSize?: number;
  /** Maximum unbatched search index pages to walk per fiscal year when no board IDs are supplied. */
  readonly maxSearchPages?: number;
  /** Optional ceiling on exemption PDFs fetched in one run. */
  readonly maxSubmissions?: number;
  /** Maximum wall-clock duration (ms) for uncached form reads before checkpointing (default 30 min). */
  readonly timeBudgetMs?: number;
  /** Optional monotonic clock (ms) for testing time-budget checkpointing deterministically. */
  readonly clock?: () => number;
  /** Skip the weekly cadence short-circuit and re-query the portal (per-PDF cache still applies). */
  readonly forceRefresh?: boolean;
  /** Optional custom page-text extractor (e.g., OCR or unit-test stub). */
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
  /** Optional custom PDF extractor for testing. */
  readonly extractPdf?: (
    bytes: Uint8Array,
    options: CoOsaExtractOptions,
  ) => Promise<CoOsaExtractionResult>;
};

/**
 * Reads Colorado OSA audit exemption forms for fiscal years 2025 and 2026, batching up to 80
 * boards per request, refusing fiscal year 2024 forms, streaming PDFs in memory with
 * `transientStream: true`, caching sanitized parsed form records per URL + SHA-256 hash so
 * unchanged forms are never re-parsed or re-OCR'd, respecting weekly cadence, and reading the
 * attached board resolution whenever the name page is blank.
 */
export async function readCoOsaExemptions(
  ctx: RunContext,
  options: ReadCoOsaExemptionsOptions = {},
): Promise<DirectoryRead> {
  const directory = CO_OSA_EXEMPTIONS_KEY;
  const requestedYears = options.fiscalYears ?? CO_OSA_ACCEPTED_FISCAL_YEARS;
  const acceptedYears = [...new Set(requestedYears)].filter((y): y is 2025 | 2026 =>
    isAcceptedCoOsaFiscalYear(y),
  );
  if (acceptedYears.length === 0) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const cache = await loadCoOsaCache(ctx);
  const scopeSignature = createHash('sha256')
    .update(
      JSON.stringify({
        years: [...acceptedYears].sort(),
        ids: options.localGovIds ? [...options.localGovIds].sort() : null,
        unitCount: options.units?.length ?? null,
      }),
    )
    .digest('hex')
    .slice(0, 16);

  // Respect the source's weekly cadence: if a completed run for this scope succeeded within the
  // last 7 days, materialize current rows from the sanitized parsed-form cache without hitting
  // the portal or re-reading 843 PDFs.
  if (
    options.forceRefresh !== true &&
    cache.lastCompletedOn !== null &&
    cache.scopeKey === scopeSignature &&
    !rosterDue(cache.lastCompletedOn, ctx.today, CO_OSA_WEEKLY_CADENCE_DAYS)
  ) {
    const cachedRows: DirectoryRow[] = [];
    let cachedDocuments = 0;
    let cachedDroppedPii = 0;
    for (const entry of Object.values(cache.entries)) {
      if (!acceptedYears.includes(entry.fiscalYear)) continue;
      cachedDocuments += 1;
      const materialized = materializeCachedFormRows(entry, ctx.today);
      cachedRows.push(...materialized.rows);
      cachedDroppedPii += materialized.droppedPii;
    }
    return {
      kind: 'ok',
      directory,
      rows: cachedRows,
      counts: countsOf(cachedRows, cachedDocuments, cachedDroppedPii, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  let boardIds: readonly string[] = options.localGovIds ?? [];
  const unitKindByEntity = new Map<string, DirectoryUnitKind>();

  if (boardIds.length === 0 && options.units !== undefined && options.units.length > 0) {
    const landingRes = await ctx.fetcher.fetch({
      url: CO_OSA_SEARCH_URL,
      class: 'adapter',
      state: 'CO',
      maxBytes: MAX_HTML_BYTES,
      followRedirect: isAllowedCoOsaPortalUrl,
    });
    if (landingRes.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: CO_OSA_SEARCH_URL };
    }
    if (landingRes.kind !== 'ok') {
      return readFailure(directory, failureOf(CO_OSA_SEARCH_URL, landingRes));
    }
    const landingBytes = await ctx.bucket.getBytes(landingRes.cacheKey);
    if (landingBytes === null) {
      return { kind: 'fetch_error', directory, url: CO_OSA_SEARCH_URL };
    }
    const landingHtml = Buffer.from(landingBytes).toString('utf8');
    const entityOptions = parseCoOsaEntityOptions(landingHtml);
    const matched = matchCoOsaEntities(entityOptions, options.units, ctx.today);
    boardIds = matched.map((m) => m.localGovId);
    for (const m of matched) {
      unitKindByEntity.set(normalizeCoEntityName(m.portalName), m.unitKind);
      unitKindByEntity.set(normalizeCoEntityName(m.unitName), m.unitKind);
    }
  }

  const chunks = chunkBoardIds(boardIds, options.batchSize ?? CO_OSA_MAX_BATCH_SIZE);
  const maxSearchPages = Math.max(1, options.maxSearchPages ?? DEFAULT_MAX_SEARCH_PAGES);
  const bestByEntity = new Map<string, CoOsaSearchEntry>();
  const refused: string[] = [];
  const failed: string[] = [];
  let deferredHit = false;
  let searchSucceeded = 0;

  const collectSearchPage = async (startUrl: string): Promise<boolean> => {
    let nextUrl: string | null = startUrl;
    let pagesWalked = 0;
    while (nextUrl !== null && pagesWalked < maxSearchPages) {
      const currentUrl = nextUrl;
      nextUrl = null;
      pagesWalked += 1;

      const res = await ctx.fetcher.fetch({
        url: currentUrl,
        class: 'adapter',
        state: 'CO',
        maxBytes: MAX_HTML_BYTES,
        followRedirect: isAllowedCoOsaPortalUrl,
      });
      if (res.kind === 'not_modified') {
        failed.push(currentUrl);
        break;
      }
      if (res.kind !== 'ok') {
        const failure = failureOf(currentUrl, res);
        if (failure.kind === 'deferred') {
          return true;
        }
        if (failure.kind === 'refused') refused.push(currentUrl);
        else failed.push(currentUrl);
        break;
      }

      const bytes = await ctx.bucket.getBytes(res.cacheKey);
      if (bytes === null) {
        failed.push(currentUrl);
        break;
      }

      searchSucceeded += 1;
      const html = Buffer.from(bytes).toString('utf8');
      const parsed = parseCoOsaSearchResultsHtml(html, CO_OSA_BASE_URL);
      for (const entry of parsed.entries) {
        const key = normalizeCoEntityName(entry.entityName);
        if (key === '') continue;
        const prior = bestByEntity.get(key);
        const entryNum = Number.parseInt(entry.submissionId, 10);
        const priorNum = prior !== undefined ? Number.parseInt(prior.submissionId, 10) : -1;
        if (
          prior === undefined ||
          entry.fiscalYear > prior.fiscalYear ||
          (entry.fiscalYear === prior.fiscalYear && entryNum > priorNum)
        ) {
          bestByEntity.set(key, entry);
        }
      }
      nextUrl = parsed.nextPageUrl;
    }
    return false;
  };

  for (const fiscalYear of acceptedYears) {
    if (deferredHit) break;
    if (chunks.length > 0) {
      for (const chunk of chunks) {
        if (deferredHit) break;
        const searchUrl = buildCoOsaSearchUrl({ fiscalYear, localGovIds: chunk });
        if (searchUrl !== null) {
          deferredHit = await collectSearchPage(searchUrl);
        }
      }
    } else {
      const searchUrl = buildCoOsaSearchUrl({ fiscalYear });
      if (searchUrl !== null) {
        deferredHit = await collectSearchPage(searchUrl);
      }
    }
  }

  if (searchSucceeded === 0) {
    if (deferredHit) return { kind: 'deferred', directory };
    const firstRefused = refused[0];
    if (firstRefused !== undefined) {
      return { kind: 'refused', directory, url: firstRefused, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? CO_OSA_SEARCH_URL };
  }

  const allEntries = [...bestByEntity.values()];
  if (allEntries.length === 0) {
    ctx.log.warn('co_osa_exemptions.zero_forms', {
      directory,
      fiscalYears: acceptedYears,
      batches: chunks.length,
      searchSucceeded,
    });
  }
  const targets =
    options.maxSubmissions !== undefined
      ? allEntries.slice(0, Math.max(0, options.maxSubmissions))
      : allEntries;

  const extractPdf =
    options.extractPdf ??
    ((bytes: Uint8Array, extractOpts: CoOsaExtractOptions) =>
      extractCoOsaExemptionPdf(bytes, extractOpts, options.extractPages));

  const updatedEntries: Record<string, CoOsaCachedForm> = { ...cache.entries };
  const cachedBySubmissionId = new Map<string, CoOsaCachedForm>();
  for (const cached of Object.values(updatedEntries)) {
    if (cached.submissionId !== '') {
      cachedBySubmissionId.set(cached.submissionId, cached);
    }
  }
  let cacheDirtyCount = 0;

  const clock = options.clock ?? Date.now;
  const startedAtMs = clock();
  const timeBudgetMs = Math.max(0, options.timeBudgetMs ?? CO_OSA_TIME_BUDGET_MS);

  const orderedTargets = targets;
  const resumeAfter =
    cache.scopeKey === scopeSignature && cache.checkpointSubmissionId != null
      ? cache.checkpointSubmissionId
      : null;
  const resumeIndex =
    resumeAfter === null
      ? 0
      : Math.max(
          0,
          orderedTargets.findIndex((entry) => entry.submissionId === resumeAfter),
        );

  const rows: DirectoryRow[] = [];
  let documents = 0;
  let droppedPii = 0;
  let cacheHits = 0;
  let budgetExhausted = false;
  let nextCheckpointId: string | null = null;

  for (let i = 0; i < orderedTargets.length; i += 1) {
    const entry = orderedTargets[i];
    if (entry === undefined) continue;

    const normName = normalizeCoEntityName(entry.entityName);
    const unitKind = unitKindByEntity.get(normName) ?? classifyCoOsaUnitKind(entry.entityName);
    if (unitKind === 'town' && !isCoOsaTownEligibleOn(entry.entityName, ctx.today)) {
      continue;
    }

    // Check the store BEFORE downloading the detail page or PDF: any form number or URL already
    // read is reused directly from the sanitized cache with zero network requests.
    const priorByIdOrUrl =
      (entry.pdfUrl !== null ? updatedEntries[entry.pdfUrl] : undefined) ??
      cachedBySubmissionId.get(entry.submissionId);
    if (priorByIdOrUrl !== undefined) {
      documents += 1;
      cacheHits += 1;
      const materialized = materializeCachedFormRows(priorByIdOrUrl, ctx.today);
      rows.push(...materialized.rows);
      droppedPii += materialized.droppedPii;
      continue;
    }

    // Once deferred or over time budget, skip further network fetches while still materializing
    // remaining already-cached forms above.
    if (deferredHit || budgetExhausted) {
      continue;
    }

    if (i < resumeIndex) {
      continue;
    }

    if (clock() - startedAtMs >= timeBudgetMs) {
      budgetExhausted = true;
      nextCheckpointId = entry.submissionId;
      ctx.log.warn('co_osa_exemptions.time_budget_reached', {
        directory,
        documents,
        cacheHits,
        remaining: orderedTargets.length - i,
        checkpointSubmissionId: nextCheckpointId,
      });
      continue;
    }

    let pdfUrl = entry.pdfUrl;
    let effectiveFiscalYear = entry.fiscalYear;
    let effectiveFiledDate = entry.filedDate;

    if (pdfUrl === null) {
      const detailRes = await ctx.fetcher.fetch({
        url: entry.submissionUrl,
        class: 'adapter',
        state: 'CO',
        maxBytes: MAX_HTML_BYTES,
        followRedirect: isAllowedCoOsaPortalUrl,
      });
      if (detailRes.kind === 'not_modified') {
        failed.push(entry.submissionUrl);
        continue;
      }
      if (detailRes.kind !== 'ok') {
        const failure = failureOf(entry.submissionUrl, detailRes);
        if (failure.kind === 'deferred') {
          deferredHit = true;
          nextCheckpointId = entry.submissionId;
          continue;
        }
        if (failure.kind === 'refused') refused.push(entry.submissionUrl);
        else failed.push(entry.submissionUrl);
        continue;
      }

      const detailBytes = await ctx.bucket.getBytes(detailRes.cacheKey);
      if (detailBytes === null) {
        failed.push(entry.submissionUrl);
        continue;
      }

      const detailHtml = Buffer.from(detailBytes).toString('utf8');
      const detail = parseCoOsaSubmissionDetailHtml(detailHtml, CO_OSA_BASE_URL);
      if (detail.refusedReason !== null || detail.pdfUrl === null) {
        continue;
      }
      pdfUrl = detail.pdfUrl;
      if (detail.fiscalYear !== null) effectiveFiscalYear = detail.fiscalYear;
      if (detail.filedDate !== null) effectiveFiledDate = detail.filedDate;
    }

    if (!isAcceptedCoOsaFiscalYear(effectiveFiscalYear) || !isAllowedCoOsaPdfUrl(pdfUrl)) {
      continue;
    }

    const priorCached = updatedEntries[pdfUrl];
    if (priorCached !== undefined) {
      documents += 1;
      cacheHits += 1;
      const materialized = materializeCachedFormRows(priorCached, ctx.today);
      rows.push(...materialized.rows);
      droppedPii += materialized.droppedPii;
      continue;
    }

    // Stream each PDF strictly in memory (`transientStream: true`) so raw forms containing
    // personal phone numbers and handwritten signatures are never written into the bucket.
    const streamedChunks: Buffer[] = [];
    const pdfRes = await ctx.fetcher.stream(
      {
        url: pdfUrl,
        class: 'adapter',
        state: 'CO',
        maxBytes: MAX_PDF_BYTES,
        expectedKind: 'pdf',
        followRedirect: isAllowedCoOsaPdfUrl,
        transientStream: true,
      },
      async (stream) => {
        for await (const chunk of stream) {
          streamedChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        return 'done' as const;
      },
    );

    if (pdfRes.kind === 'not_modified') {
      failed.push(pdfUrl);
      continue;
    }
    if (pdfRes.kind !== 'streamed') {
      const failure = failureOf(pdfUrl, pdfRes);
      if (failure.kind === 'deferred') {
        deferredHit = true;
        nextCheckpointId = entry.submissionId;
        continue;
      }
      if (failure.kind === 'refused') refused.push(pdfUrl);
      else failed.push(pdfUrl);
      continue;
    }

    const pdfBytes = Buffer.concat(streamedChunks);
    const sha256 = createHash('sha256').update(pdfBytes).digest('hex');

    documents += 1;

    const extracted = await extractPdf(pdfBytes, {
      entityName: entry.entityName,
      unitKind,
      fiscalYear: effectiveFiscalYear,
      sourceUrl: pdfUrl,
      today: ctx.today,
      ...(effectiveFiledDate !== null ? { asOfDate: effectiveFiledDate } : {}),
    });

    const cachedForm = cacheEntryFromResult(
      pdfUrl,
      sha256,
      entry.submissionId,
      entry.entityName,
      unitKind,
      effectiveFiscalYear,
      extracted,
      ctx.today,
    );
    updatedEntries[pdfUrl] = cachedForm;
    if (entry.submissionId !== '') {
      cachedBySubmissionId.set(entry.submissionId, cachedForm);
    }
    cacheDirtyCount += 1;

    droppedPii += extracted.droppedPiiCount;
    rows.push(...extracted.rows);

    if (cacheDirtyCount >= CO_OSA_CACHE_FLUSH_INTERVAL) {
      await saveCoOsaCache(ctx, {
        version: CO_OSA_CACHE_VERSION,
        lastCompletedOn: cache.lastCompletedOn,
        scopeKey: scopeSignature,
        checkpointSubmissionId: entry.submissionId,
        entries: updatedEntries,
      });
      cacheDirtyCount = 0;
    }
  }

  const completed = !deferredHit && !budgetExhausted && failed.length === 0;
  if (cacheDirtyCount > 0 || completed || budgetExhausted || deferredHit) {
    await saveCoOsaCache(ctx, {
      version: CO_OSA_CACHE_VERSION,
      lastCompletedOn: completed ? ctx.today : cache.lastCompletedOn,
      scopeKey: scopeSignature,
      checkpointSubmissionId: completed ? null : nextCheckpointId,
      entries: updatedEntries,
    });
  }

  if (cacheHits > 0) {
    ctx.log.info('co_osa_exemptions.cache_reused', {
      directory,
      documents,
      cacheHits,
    });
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
