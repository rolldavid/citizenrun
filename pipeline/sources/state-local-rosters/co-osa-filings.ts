// Colorado Office of the State Auditor (OSA) financial-filing and exemption-from-audit
// board-of-directors extractor.
//
// Reads Application for Exemption from Audit and financial filing PDFs published via
// `https://apps.leg.co.gov/osa/lg/submissions` (queried via `/osa/lg/submissions/search`)
// strictly in memory (`transientStream: true`).
//
// Critical safeguards:
// 1. Wildwing 5-district consolidation guard: suppresses dissolved predecessor districts
//    (Wildwing Metropolitan Districts Nos. 1-5, DOLA IDs 65959, 65960, 66652, 66653, 66654)
//    so consolidated districts never emit duplicate or ghost boards; attributes service only
//    to the single consolidated Wildwing Metropolitan District (DOLA 68165, census:223440).
// 2. SHA-256 mislabeled-PDF and wrong-district attachment guard: hashes every downloaded PDF,
//    rejects duplicate hashes served under a different district link, and verifies that the
//    printed district legal name and exact district number inside the PDF match the requested
//    district before extracting any member rows.
// 3. Document-level REJECTED vs REVISED selection: when a Processed submission links both a
//    REJECTED and a REVISED PDF, selects only the REVISED attachment.
// 4. Starred 2029 vacancy / 2027 ballot trigger: flags starred or vacancy-appointed seats
//    carrying a printed 2029 term end as requiring a 2027 ballot check (`electionYears: [2027]`,
//    `needsEarlyBallotCheck: true`) instead of assuming an uninterrupted 2029 hold.
// 5. Strict privacy scrubbing: strips all phone numbers, email addresses, street/mailing
//    addresses, and preparer/CPA/notary/manager identities at parse time and passes every
//    emitted row through `cleanRows`.
import { createHash } from 'node:crypto';
import type { BJurisdiction } from '@citizenrun/shared';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfText, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  selectRotatingSlice,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['co-osa-filings'] as const;

export const CO_OSA_FILINGS_URL = 'https://apps.leg.co.gov/osa/lg/submissions';
export const CO_OSA_FILINGS_SEARCH_URL = 'https://apps.leg.co.gov/osa/lg/submissions/search';
const CO_OSA_BASE_URL = 'https://apps.leg.co.gov';

const ALLOWED_PORTAL_HOSTS: ReadonlySet<string> = new Set(['apps.leg.co.gov']);
const ALLOWED_PDF_S3_HOSTS: ReadonlySet<string> = new Set([
  's3.us-east-2.amazonaws.com',
  'lg.colorado.gov.s3.us-east-2.amazonaws.com',
]);
const ALLOWED_CO_S3_PREFIX = '/lg.colorado.gov/';
const MAX_HTML_BYTES = 10_000_000;
const MAX_PDF_BYTES = 25_000_000;
const MAX_BOARD_MEMBERS = 9;

/** Default number of OSA search result pages read per nightly rotating slice (25 results/page). */
export const DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES = 4;

export const CO_OSA_FILINGS: DirectorySource = {
  key: 'co-osa-filings',
  state: 'CO',
  name: 'Colorado State Auditor Local Government Financial Filings and Exemption Applications',
  publisher: 'Colorado Office of the State Auditor',
  url: CO_OSA_FILINGS_URL,
  hosts: ['apps.leg.co.gov', 's3.us-east-2.amazonaws.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://leg.colorado.gov/',
    sentence:
      'Public local government audit exemption and financial filing documents published by the Colorado Office of the State Auditor under C.R.S. 29-1-604; extracts governing-body member names, roles, and term expirations while stripping all personal contacts and preparers in memory.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'electionYears', 'asOf'],
  notes:
    'Reads Colorado State Auditor financial filing and exemption PDFs strictly in memory with SHA-256 mislabeled-PDF detection, Wildwing five-district consolidation suppression, REVISED-over-REJECTED attachment selection, starred 2029 vacancy / 2027 ballot check triggers, and full contact stripping.',
};

// ---------------------------------------------------------------------------------------------
// Wildwing five-district consolidation guard

export type ConsolidatedDistrictRule = {
  readonly successorLgId: string;
  readonly successorCensusKey: string;
  readonly successorName: string;
  readonly predecessorLgIds: ReadonlySet<string>;
  readonly predecessorNamePattern: RegExp;
  readonly consolidatedOn: string;
};

/**
 * Per Note 1 of the 2025 Wildwing Metropolitan District audit (OSA submission 64467),
 * Wildwing Metropolitan Districts Nos. 1-5 consolidated into a single five-member
 * Wildwing Metropolitan District (DOLA LG 68165, census:223440) in June 2025.
 * Predecessor IDs are suppressed so they never produce duplicate or ghost 25-seat boards.
 */
export const WILDWING_CONSOLIDATION: ConsolidatedDistrictRule = {
  successorLgId: '68165',
  successorCensusKey: 'census:223440',
  successorName: 'Wildwing Metropolitan District',
  predecessorLgIds: new Set(['65959', '65960', '66652', '66653', '66654']),
  predecessorNamePattern:
    /\bwildwing\s+metro(?:politan)?\.?\s+dist(?:rict)?\.?\s*(?:no\.?|number|#)?\s*[1-5]\b/iu,
  consolidatedOn: '2025-06',
};

export const CONSOLIDATED_DISTRICT_RULES: readonly ConsolidatedDistrictRule[] = [
  WILDWING_CONSOLIDATION,
];

export type ConsolidationGuardResult =
  | { readonly suppressed: false }
  | {
      readonly suppressed: true;
      readonly reason: 'consolidated_predecessor';
      readonly successorLgId: string;
      readonly successorCensusKey: string;
      readonly successorName: string;
      readonly consolidatedOn: string;
    };

/**
 * Checks whether a Colorado local government ID or district name belongs to a known consolidated
 * predecessor district (such as Wildwing Metropolitan Districts Nos. 1-5) and must be suppressed.
 */
export function resolveConsolidationGuard(params: {
  readonly lgId?: string | null;
  readonly districtName: string;
  readonly filingText?: string;
}): ConsolidationGuardResult {
  const cleanId = (params.lgId ?? '').trim();
  const cleanName = words(params.districtName);

  for (const rule of CONSOLIDATED_DISTRICT_RULES) {
    if (cleanId !== '' && cleanId === rule.successorLgId) {
      return { suppressed: false };
    }
    if (
      (cleanId !== '' && rule.predecessorLgIds.has(cleanId)) ||
      rule.predecessorNamePattern.test(cleanName)
    ) {
      return {
        suppressed: true,
        reason: 'consolidated_predecessor',
        successorLgId: rule.successorLgId,
        successorCensusKey: rule.successorCensusKey,
        successorName: rule.successorName,
        consolidatedOn: rule.consolidatedOn,
      };
    }
  }

  // Also detect consolidation orders stated directly inside filing text for a numbered predecessor.
  if (params.filingText !== undefined) {
    const filingLower = params.filingText.toLowerCase();
    if (
      /\bwildwing\b/u.test(cleanName.toLowerCase()) &&
      /\b(?:consolidation\s+order|consolidated\s+into|dissolved\s+upon\s+consolidation)\b/u.test(
        filingLower,
      ) &&
      extractDistrictNumber(cleanName) !== null
    ) {
      return {
        suppressed: true,
        reason: 'consolidated_predecessor',
        successorLgId: WILDWING_CONSOLIDATION.successorLgId,
        successorCensusKey: WILDWING_CONSOLIDATION.successorCensusKey,
        successorName: WILDWING_CONSOLIDATION.successorName,
        consolidatedOn: WILDWING_CONSOLIDATION.consolidatedOn,
      };
    }
  }

  return { suppressed: false };
}

// ---------------------------------------------------------------------------------------------
// URL validation & normalization

export function isAllowedOsaPortalUrl(raw: string): boolean {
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

export function isAllowedOsaAttachmentUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_PORTAL_HOSTS.has(host)) return parsed.pathname.startsWith('/osa/lg/');
    if (host === 'lg.colorado.gov.s3.us-east-2.amazonaws.com') return true;
    if (ALLOWED_PDF_S3_HOSTS.has(host)) {
      return parsed.pathname.toLowerCase().startsWith(ALLOWED_CO_S3_PREFIX);
    }
    return false;
  } catch {
    return false;
  }
}

function resolvePortalHref(href: string, baseUrl = CO_OSA_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    return isAllowedOsaPortalUrl(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

function resolveAttachmentHref(href: string, baseUrl = CO_OSA_BASE_URL): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return null;
  try {
    const resolved = new URL(trimmed.replace(/ @ /gu, ' %40 '), baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    return isAllowedOsaAttachmentUrl(resolved.href) ? resolved.href : null;
  } catch {
    return null;
  }
}

/** Normalizes a Colorado local government title for strict PDF-to-district identity matching. */
export function normalizeCoDistrictTitle(raw: string): string {
  return words(raw.normalize('NFKC'))
    .toLowerCase()
    .replace(/^the\s+/u, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\bctr\.?\b/gu, 'center')
    .replace(/\bmetropoltan\b/gu, 'metropolitan')
    .replace(/\bmetro\.?\s+dist(?:rict|\.)?/gu, 'metropolitan district')
    .replace(/\bprotect\.?\s+dist(?:rict|\.)?/gu, 'protection district')
    .replace(/\bdist\.(?=\s|$)/gu, 'district')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\b(?:nos?\.?|number)\s*(?=\d)/gu, '')
    .replace(/#\s*(?=\d)/gu, '')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[^a-z0-9'\s-]/gu, ' ')
    .replace(/-/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Extracts an explicit trailing or `No. N` district number (e.g. `No. 4` -> 4), or null. */
export function extractDistrictNumber(raw: string): number | null {
  const clean = words(raw.normalize('NFKC'));
  const explicit =
    /(?:district|dist\.?|metro(?:politan)?\.?|md|bid)\s*(?:no\.?|number|#)?\s*(\d{1,3})\b/iu.exec(
      clean,
    );
  if (explicit?.[1] !== undefined) return Number.parseInt(explicit[1], 10);
  const trailing = /(?:\bno\.?\s*|#\s*)(\d{1,3})$/iu.exec(clean);
  if (trailing?.[1] !== undefined) return Number.parseInt(trailing[1], 10);
  return null;
}

const DISTRICT_STOP_TOKENS = new Set([
  'the',
  'of',
  'and',
  'for',
  'at',
  'in',
  'on',
  'no',
  'nos',
  'number',
  'district',
  'districts',
  'dist',
  'metropolitan',
  'metro',
  'md',
  'fire',
  'protection',
  'water',
  'sanitation',
  'business',
  'improvement',
  'bid',
  'park',
  'recreation',
  'hospital',
  'health',
  'service',
  'drainage',
  'colorado',
  'county',
]);

function stemTokensOf(raw: string): readonly string[] {
  const norm = normalizeCoDistrictTitle(raw).replace(/\b\d+\b/gu, ' ');
  return norm.split(/\s+/u).filter((tok) => tok.length >= 2 && !DISTRICT_STOP_TOKENS.has(tok));
}

// ---------------------------------------------------------------------------------------------
// SHA-256 mislabeled-PDF & wrong-district attachment guard

/** Computes a lowercase hex SHA-256 digest of raw PDF bytes. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export type PdfScopeVerification =
  | {
      readonly ok: true;
      readonly sha256: string;
      readonly matchedHeaderText: string;
    }
  | {
      readonly ok: false;
      readonly sha256: string;
      readonly reason: 'mislabeled_duplicate_hash' | 'district_mismatch' | 'number_mismatch';
      readonly detail: string;
      readonly conflictingDistrict?: string;
    };

/**
 * Tracks downloaded PDF SHA-256 hashes across a run so that identical PDF bytes linked from a
 * second, incompatible district page (e.g. Gunnison Rising No. 4 linking Mead Place No. 4's
 * filing, or Eastern Hills No. 5 linking No. 4's filing) are rejected immediately.
 */
export class PdfDigestGuard {
  private readonly seenByHash = new Map<string, string>();

  /** Records or verifies a PDF digest against the canonical requested district key. */
  checkAndRegister(
    bytes: Uint8Array,
    requestedDistrictName: string,
    pdfHeaderPages: readonly string[],
  ): PdfScopeVerification {
    const hash = sha256Hex(bytes);
    const canonicalRequested = normalizeCoDistrictTitle(requestedDistrictName);

    const priorOwner = this.seenByHash.get(hash);
    if (priorOwner !== undefined && priorOwner !== canonicalRequested) {
      return {
        ok: false,
        sha256: hash,
        reason: 'mislabeled_duplicate_hash',
        detail: `PDF SHA-256 ${hash.slice(0, 12)} already verified for "${priorOwner}", rejecting duplicate attachment under "${canonicalRequested}"`,
        conflictingDistrict: priorOwner,
      };
    }

    const scopeCheck = verifyPdfMatchesDistrict(requestedDistrictName, pdfHeaderPages);
    if (!scopeCheck.ok) {
      return {
        ok: false,
        sha256: hash,
        reason: scopeCheck.reason,
        detail: scopeCheck.detail,
      };
    }

    this.seenByHash.set(hash, canonicalRequested);
    return {
      ok: true,
      sha256: hash,
      matchedHeaderText: scopeCheck.matchedHeaderText,
    };
  }

  /** Returns the canonical district name previously associated with a SHA-256 hash, if any. */
  ownerOf(hash: string): string | null {
    return this.seenByHash.get(hash) ?? null;
  }
}

/**
 * Verifies that the district legal name (and exact district number when numbered) printed on the
 * PDF's title/header pages (pages 1-3) matches the requested district. Prevents mislabeled
 * attachments and cross-number leakage (e.g. No. 4 PDF uploaded on a No. 5 page).
 */
export function verifyPdfMatchesDistrict(
  requestedDistrictName: string,
  pdfPages: readonly string[],
):
  | { readonly ok: true; readonly matchedHeaderText: string }
  | {
      readonly ok: false;
      readonly reason: 'district_mismatch' | 'number_mismatch';
      readonly detail: string;
    } {
  const headerSlice = pdfPages.slice(0, 3).join('\n');
  const normHeader = normalizeCoDistrictTitle(headerSlice);
  const normRequested = normalizeCoDistrictTitle(requestedDistrictName);
  if (normHeader === '' || normRequested === '') {
    return {
      ok: false,
      reason: 'district_mismatch',
      detail: 'Empty PDF header pages or requested district name',
    };
  }

  // Exact normalized title match on header pages (ensuring trailing number isn't a prefix of e.g. 10).
  const escapedExact = normRequested.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const exactRe = new RegExp(`(?:^|\\s)${escapedExact}(?:$|\\s)`, 'u');
  if (exactRe.test(normHeader)) {
    return { ok: true, matchedHeaderText: normRequested };
  }

  // Check stem tokens first.
  const stems = stemTokensOf(requestedDistrictName);
  if (stems.length === 0) {
    return {
      ok: false,
      reason: 'district_mismatch',
      detail: `No identifying stem tokens for "${requestedDistrictName}"`,
    };
  }
  const headerTokenSet = new Set(normHeader.split(/\s+/u));
  const missingStems = stems.filter((s) => !headerTokenSet.has(s));
  if (missingStems.length > 0) {
    return {
      ok: false,
      reason: 'district_mismatch',
      detail: `PDF header does not name "${requestedDistrictName}" (missing tokens: ${missingStems.join(', ')})`,
    };
  }

  // If the requested district is numbered, require that exact number to appear in a district
  // phrase alongside the stem on the header pages (rejecting e.g. No. 4 on a No. 5 request).
  const expectedNum = extractDistrictNumber(requestedDistrictName);
  if (expectedNum !== null) {
    const foundNums = extractAllDistrictNumbersInHeader(headerSlice);
    if (!foundNums.has(expectedNum)) {
      return {
        ok: false,
        reason: 'number_mismatch',
        detail: `PDF header references district number(s) [${[...foundNums].join(', ')}], not requested No. ${String(expectedNum)}`,
      };
    }
  }

  return { ok: true, matchedHeaderText: stems.join(' ') };
}

function extractAllDistrictNumbersInHeader(headerText: string): ReadonlySet<number> {
  const nums = new Set<number>();
  const re =
    /\b(?:(?:metro(?:politan)?|fire|water|sanitation|business\s+improvement)\s+districts?\s*(?:nos?\.?|numbers?|#)?|nos?\.?)\s*(\d{1,3}(?:\s*(?:[-–—]|to|through|and|&|,)\s*\d{1,3})*)/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(headerText)) !== null) {
    const spec = m[1] ?? '';
    for (const part of spec.split(/\s*(?:,|&|\band\b)\s*/iu)) {
      const range = /^(\d{1,3})\s*(?:[-–—]|to|through)\s*(\d{1,3})$/iu.exec(part.trim());
      if (range?.[1] !== undefined && range[2] !== undefined) {
        const lo = Number.parseInt(range[1], 10);
        const hi = Number.parseInt(range[2], 10);
        if (lo >= 1 && hi >= lo && hi - lo <= 20) {
          for (let n = lo; n <= hi; n += 1) nums.add(n);
        }
        continue;
      }
      const single = /^(\d{1,3})$/u.exec(part.trim());
      if (single?.[1] !== undefined) {
        nums.add(Number.parseInt(single[1], 10));
      }
    }
  }
  return nums;
}

// ---------------------------------------------------------------------------------------------
// OSA search & submission HTML parsing (including REJECTED vs REVISED attachment guard)

export type OsaSearchSubmission = {
  readonly submissionId: string;
  readonly submissionUrl: string;
  readonly entityName: string;
  readonly localGovId: string | null;
  readonly fiscalYear: number;
  readonly submissionType: string;
  readonly status: string;
};

export type OsaSearchPagination = {
  readonly totalPages: number;
  readonly nextPageUrl: string | null;
};

/**
 * Extracts pagination bounds (`totalPages` and `nextPageUrl`) from Colorado OSA search HTML
 * (`ul.pagination a.page-link`). Defaults to `totalPages: 1` when unpaginated.
 */
export function parseCoOsaSearchPagination(html: string): OsaSearchPagination {
  const $ = load(html);
  let maxPage = 1;
  let nextPageUrl: string | null = null;

  $('ul.pagination a[href], nav.pagination a[href], a.page-link[href]').each((_idx, el) => {
    const href = $(el).attr('href') ?? '';
    const resolved = resolvePortalHref(href);
    if (resolved === null) return;
    try {
      const parsed = new URL(resolved);
      const rawPage = parsed.searchParams.get('page');
      if (rawPage !== null && /^\d+$/u.test(rawPage)) {
        const pageNum = Number.parseInt(rawPage, 10);
        if (pageNum > maxPage) maxPage = pageNum;
      }
    } catch {
      // Ignore malformed query string.
    }
    if (nextPageUrl === null && ($(el).attr('rel') ?? '').toLowerCase() === 'next') {
      nextPageUrl = resolved;
    }
  });

  return { totalPages: maxPage, nextPageUrl };
}

/**
 * Selects a deterministic nightly rotating slice of 1-based OSA search page numbers across
 * `1..totalPages`, wrapping cleanly so every page is visited across consecutive nights.
 */
export function selectCoOsaSearchPagesSlice(
  totalPages: number,
  maxPages: number = DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES,
  today: string = new Date().toISOString().slice(0, 10),
): readonly number[] {
  const count = Math.max(0, Math.floor(totalPages));
  if (count === 0) return [];
  const pages = Array.from({ length: count }, (_, idx) => idx + 1);
  return selectRotatingSlice(pages, maxPages, today);
}

/**
 * Parses search results from `apps.leg.co.gov/osa/lg/submissions/search`: reads live
 * `div.submission-item` cards first and falls back to `table tbody tr` rows for legacy markup.
 */
export function parseCoOsaSearchHtml(
  html: string,
  options: { readonly minFiscalYear?: number } = {},
): readonly OsaSearchSubmission[] {
  const minYear = options.minFiscalYear ?? 2025;
  const $ = load(html);
  const results: OsaSearchSubmission[] = [];
  const seen = new Set<string>();

  const submissionItems = $('div.submission-item');
  if (submissionItems.length > 0) {
    submissionItems.each((_idx, item) => {
      const titleLink = $(item).find('.submission-title a[href*="/submissions/"]').first();
      const link =
        titleLink.length > 0 ? titleLink : $(item).find('a[href*="/submissions/"]').first();
      const href = link.attr('href') ?? '';
      const submissionUrl = resolvePortalHref(href);
      const idMatch = /\/submissions\/(\d+)(?:[/?#]|$)/u.exec(href);
      if (submissionUrl === null || idMatch?.[1] === undefined) return;
      const submissionId = idMatch[1];
      if (seen.has(submissionId)) return;

      const govLink = $(item).find('.submission-lg a[href*="/local_govs/"]').first();
      const fallbackGovLink =
        govLink.length > 0 ? govLink : $(item).find('a[href*="/local_govs/"]').first();
      const govIdMatch = /\/local_govs\/(\d+)(?:[/?#]|$)/u.exec(fallbackGovLink.attr('href') ?? '');
      const localGovId = govIdMatch?.[1] ?? null;

      const titleText = words($(item).find('.submission-title').first().text());
      const lgText = words(
        fallbackGovLink.length > 0
          ? fallbackGovLink.text()
          : $(item).find('.submission-lg').first().text(),
      );
      const titleEntityMatch = /\bfor\s+(.+)$/iu.exec(titleText);
      const entityName = words((lgText || titleEntityMatch?.[1] || '').replace(/\s+#\d+$/u, ''));
      if (entityName === '') return;

      const itemText = words($(item).text());
      const yearLabelMatch = /\bYear\s*:\s*(20\d{2})\b/iu.exec(itemText);
      const titleYearMatch = /^(20\d{2})\b/u.exec(titleText);
      const anyYearMatch = /\b(20\d{2})\b/u.exec(itemText);
      const rawYear = yearLabelMatch?.[1] ?? titleYearMatch?.[1] ?? anyYearMatch?.[1] ?? '';
      const fiscalYear = rawYear !== '' ? Number.parseInt(rawYear, 10) : 0;
      if (fiscalYear < minYear) return;

      const statusMatch =
        /\bStatus\s*:\s*(Processed|Received|Rejected|Pending|In\s+Review)\b/iu.exec(itemText) ??
        /\b(Processed|Received|Rejected|Pending|In\s+Review)\b/iu.exec(itemText);
      const status = statusMatch?.[1] ?? '';

      const typeMatch = /\b(Exemption|Audit|Extension|Inactivity)\b/iu.exec(
        titleText !== '' ? titleText : itemText,
      );
      const submissionType = typeMatch?.[1] ?? '';

      seen.add(submissionId);
      results.push({
        submissionId,
        submissionUrl,
        entityName,
        localGovId,
        fiscalYear,
        submissionType,
        status,
      });
    });
    return results;
  }

  $('table tbody tr').each((_idx, tr) => {
    const cells = $(tr).find('td');
    if (cells.length < 4) return;
    const link = $(tr).find('a[href*="/submissions/"]').first();
    const href = link.attr('href') ?? '';
    const submissionUrl = resolvePortalHref(href);
    const idMatch = /\/submissions\/(\d+)/u.exec(href);
    if (submissionUrl === null || idMatch?.[1] === undefined) return;
    const submissionId = idMatch[1];
    if (seen.has(submissionId)) return;

    const govLink = $(tr).find('a[href*="/local_govs/"]').first();
    const govIdMatch = /\/local_govs\/(\d+)/u.exec(govLink.attr('href') ?? '');
    const localGovId = govIdMatch?.[1] ?? null;

    const texts = cells.toArray().map((td) => words($(td).text()));
    const entityName = words(govLink.text()) || (texts[0] ?? '');
    const yearCell = texts.find((t) => /^20\d{2}$/u.test(t)) ?? '';
    const fiscalYear = yearCell !== '' ? Number.parseInt(yearCell, 10) : 0;
    if (fiscalYear < minYear) return;

    const status =
      texts.find((t) => /^(?:Processed|Received|Rejected|Pending|In Review)$/iu.test(t)) ?? '';
    const submissionType =
      texts.find((t) => /\b(?:Exemption|Audit|Extension|Inactivity)\b/iu.test(t)) ?? '';

    seen.add(submissionId);
    results.push({
      submissionId,
      submissionUrl,
      entityName,
      localGovId,
      fiscalYear,
      submissionType,
      status,
    });
  });

  return results;
}

export type OsaSubmissionAttachment = {
  readonly url: string;
  readonly label: string;
  readonly rejected: boolean;
  readonly revised: boolean;
};

export type OsaSubmissionDetail = {
  readonly entityName: string | null;
  readonly localGovId: string | null;
  readonly fiscalYear: number | null;
  readonly status: string | null;
  readonly attachments: readonly OsaSubmissionAttachment[];
  readonly selectedPdfUrl: string | null;
  readonly skippedRejectedAttachments: number;
};

/**
 * Parses an individual OSA submission page (`/osa/lg/submissions/:id`).
 * Enforces document-level REJECTED vs REVISED filtering: even when the submission status is
 * `Processed`, any attachment labeled `REJECTED` is excluded and `REVISED` is preferred.
 */
export function parseCoOsaSubmissionHtml(html: string): OsaSubmissionDetail {
  const $ = load(html);
  const bodyText = words($.root().text());

  const govLink = $('a[href*="/local_govs/"]').first();
  const govIdMatch = /\/local_govs\/(\d+)/u.exec(govLink.attr('href') ?? '');
  const localGovId = govIdMatch?.[1] ?? null;
  const entityName = words(govLink.text()) || null;

  const yearMatch = /Submission\s+Year\s*:?\s*(20\d{2})\b/iu.exec(bodyText);
  const fiscalYear = yearMatch?.[1] !== undefined ? Number.parseInt(yearMatch[1], 10) : null;

  const statusMatch =
    /Submission\s+Status\s*:?\s*(Processed|Rejected|Pending|Received|In\s+Review)\b/iu.exec(
      bodyText,
    );
  const status = statusMatch?.[1] ?? null;

  const attachments: OsaSubmissionAttachment[] = [];
  const seenUrls = new Set<string>();
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href') ?? '';
    if (!/\.pdf(?:$|[?#])/iu.test(href)) return;
    const url = resolveAttachmentHref(href);
    if (url === null || seenUrls.has(url)) return;
    seenUrls.add(url);
    const label = words($(el).text());
    const combined = `${decodeURIComponentSafe(url)} ${label}`;
    const rejected = /\brejected\b/iu.test(combined);
    const revised = /\brevised\b/iu.test(combined);
    attachments.push({ url, label, rejected, revised });
  });

  const nonRejected = attachments.filter((a) => !a.rejected);
  const skippedRejectedAttachments = attachments.length - nonRejected.length;
  const revisedCopy = nonRejected.find((a) => a.revised);
  const isRejectedSubmission = status !== null && /^rejected$/iu.test(status);
  const selectedPdfUrl = isRejectedSubmission
    ? null
    : (revisedCopy?.url ?? nonRejected[0]?.url ?? null);

  return {
    entityName,
    localGovId,
    fiscalYear,
    status,
    attachments,
    selectedPdfUrl,
    skippedRejectedAttachments,
  };
}

function decodeURIComponentSafe(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// ---------------------------------------------------------------------------------------------
// Strict PII scrubbing, starred 2029 vacancy / 2027 ballot trigger, and board member extraction

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE =
  /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,5})?/giu;
const STREET_ADDRESS_RE =
  /\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Cir(?:cle)?|Blvd|Boulevard|Way|Pl(?:ace)?|Ter(?:race)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Loop|Pass|Sq(?:uare)?)\.?(?:\s*(?:#|Apt\.?|Suite|Ste\.?|Unit)\s*[A-Za-z0-9-]+)?\b/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu;
const CITY_STATE_ZIP_RE = /,\s*[A-Za-z .'-]+,\s*CO\s+\d{5}(?:-\d{4})?\b/giu;

/** Strips all phone numbers, email addresses, street addresses, and PO boxes from raw text. */
export function stripContactDetails(raw: string): string {
  return words(
    raw
      .replace(EMAIL_RE, ' ')
      .replace(PHONE_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(STREET_ADDRESS_RE, ' ')
      .replace(CITY_STATE_ZIP_RE, ' ')
      .replace(/(?:^|\s)[,;]+(?=\s|$)/gu, ' ')
      .replace(/^[,\s;]+|[,\s;]+$/gu, ''),
  );
}

const VACANT_LABEL_RE =
  /^(?:\*?\s*)?(?:vacan(?:t|cy)(?:\s+(?:seat|position|director))?|open\s+(?:seat|position)|unfilled(?:\s+(?:seat|position))?)(?:\s*\*?)?$/iu;

const PLACEHOLDER_LABEL_RE =
  /^(?:name(?:\s*,?\s*position)?|print(?:ed)?\s+name|member\s+name|board\s+member(?:\s+\d+)?|director\s+name|signature|signed|title|term\s+expires?|tbd|n\/?a|none|not\s+applicable)$/iu;

const NON_BOARD_STAFF_RE =
  /\b(?:preparer|prepared\s+by|cpa|accountant|auditor|notary|district\s+manager|general\s+manager|legal\s+counsel|attorney|paralegal|paralegals|management\s+company|submitted\s+by|contact\s+person)\b/iu;

const ROLE_PATTERN =
  /\b((?:Vice[\s-]+|Assistant\s+|Asst\.?\s+)?(?:President|Chair(?:man|woman|person)?)|Secretary\s*(?:\/|&|and)\s*Treasurer|Treasurer\s*(?:\/|&|and)\s*Secretary|(?:Assistant\s+|Asst\.?\s+)?Secretary|(?:Assistant\s+|Asst\.?\s+)?Treasurer|Director|Board\s+Member|Member)\b/iu;

export type TermAndBallotInfo = {
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
  readonly starred: boolean;
  readonly appointedToFillVacancy: boolean;
  /** True when a 2029-expiring seat is starred / appointed to fill a vacancy and must be checked for the 2027 ballot. */
  readonly needsEarlyBallotCheck: boolean;
  readonly ballotCheckYear: number | null;
};

/**
 * Parses term expiration dates/years (repairing split PDF digits such as `202 9` -> `2029`)
 * and flags starred or vacancy-appointed 2029 seats as requiring a 2027 regular election ballot
 * check rather than assuming an uninterrupted 2029 hold.
 */
export function parseTermAndBallotTrigger(rawLine: string): TermAndBallotInfo {
  // Repair split PDF year digits like "202 9" or "202 7" on one baseline.
  const repaired = rawLine.replace(/\b(202)\s+([0-9])\b/gu, '$1$2');
  const starred = /\*/u.test(repaired);
  const appointedToFillVacancy =
    /\b(?:appointed\s+to\s+fill(?:\s+a)?\s+vacan\w*|fill(?:ing)?\s+vacan\w*|next\s+regular\s+election|on\s+the\s+may\s+4,?\s+2027\s+ballot|2027\s+ballot)\b/iu.test(
      repaired,
    );

  let termEnd: string | null = null;
  let termEndYear: number | null = null;

  const isoMatch = /\b(20[2-3]\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(repaired);
  if (isoMatch?.[1] !== undefined && isoMatch[2] !== undefined && isoMatch[3] !== undefined) {
    termEnd = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    termEndYear = Number.parseInt(isoMatch[1], 10);
  } else {
    const slashMatch = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20[2-3]\d)\b/u.exec(repaired);
    if (
      slashMatch?.[1] !== undefined &&
      slashMatch[2] !== undefined &&
      slashMatch[3] !== undefined
    ) {
      termEnd = `${slashMatch[3]}-${slashMatch[1].padStart(2, '0')}-${slashMatch[2].padStart(2, '0')}`;
      termEndYear = Number.parseInt(slashMatch[3], 10);
    } else {
      const monthYear =
        /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(20[2-3]\d)\b/iu.exec(
          repaired,
        );
      if (monthYear?.[1] !== undefined && monthYear[2] !== undefined) {
        const monthNum = monthNumberOf(monthYear[1]);
        termEndYear = Number.parseInt(monthYear[2], 10);
        termEnd = monthNum !== null ? `${monthYear[2]}-${monthNum}` : monthYear[2];
      } else {
        const bareYear = /\b(202[5-9]|203[0-5])\b/u.exec(repaired);
        if (bareYear?.[1] !== undefined) {
          termEndYear = Number.parseInt(bareYear[1], 10);
          termEnd = bareYear[1];
        }
      }
    }
  }

  // Starred or vacancy-appointed 2029 seats must trigger a 2027 regular election ballot check.
  const needsEarlyBallotCheck = termEndYear === 2029 && (starred || appointedToFillVacancy);
  const ballotCheckYear = needsEarlyBallotCheck ? 2027 : termEndYear === 2027 ? 2027 : null;

  return {
    termEnd,
    termEndYear,
    starred,
    appointedToFillVacancy,
    needsEarlyBallotCheck,
    ballotCheckYear,
  };
}

function monthNumberOf(raw: string): string | null {
  const key = raw.slice(0, 3).toLowerCase();
  const map: Readonly<Record<string, string>> = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12',
  };
  return map[key] ?? null;
}

function parseBoardMemberName(raw: string): HolderName | null {
  const cleaned = words(
    stripContactDetails(raw)
      .replace(/^\*+|\*+$/gu, '')
      .replace(/^(?:Dr|Mr|Mrs|Ms|Hon)\.?\s+/iu, '')
      .replace(/,?\s*(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu, (m) => m),
  );
  if (
    cleaned === '' ||
    PLACEHOLDER_LABEL_RE.test(cleaned) ||
    VACANT_LABEL_RE.test(cleaned) ||
    NON_BOARD_STAFF_RE.test(cleaned) ||
    looksPersonal(cleaned)
  ) {
    return null;
  }
  const holder = holderName(cleaned);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(cleaned, holder)
  ) {
    return null;
  }
  return holder;
}

export type ExtractedOsaMember = {
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
  readonly starred: boolean;
  readonly needsEarlyBallotCheck: boolean;
  readonly ballotCheckYear: number | null;
  readonly pageNumber: number;
  readonly quote: string;
};

export type CoOsaBoardExtraction = {
  readonly districtName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly fiscalYear: number | null;
  readonly members: readonly ExtractedOsaMember[];
  readonly rows: readonly DirectoryRow[];
  readonly starredVacancy2029Count: number;
  readonly vacantCount: number;
  readonly skippedPreparerOrPlaceholder: number;
  readonly rejectedReason:
    | 'consolidated_predecessor'
    | 'mislabeled_duplicate_hash'
    | 'district_mismatch'
    | 'number_mismatch'
    | 'board_overflow'
    | 'no_governing_body_section'
    | null;
};

const GOVERNING_BODY_HEADING_RE =
  /\b(?:governing\s+body(?:\s+signatures)?|board\s+members?|all\s+members\s+of\s+the\s+governing\s+body|print\s+the\s+names?\s+of\s+all\s+current\s+board\s+members)\b/iu;

const STOP_SECTION_RE =
  /\b(?:preparer(?:'s)?\s+certification|prepared\s+by|cpa\s+firm|notary\s+public|part\s+12|resolution\s+for\s+exemption\s+from\s+audit\s+certification\s+by\s+accountant)\b/iu;

export function classifyColoradoUnitKind(districtName: string): DirectoryUnitKind {
  const low = districtName.toLowerCase();
  if (/\b(?:school\s+district|re-?\d+|jt-?\d+|boces)\b/u.test(low)) return 'school_district';
  if (/^town\s+of\b|\btown$/u.test(low)) return 'town';
  if (/^city\s+of\b|\bcity$/u.test(low)) return 'city';
  return 'special_district';
}

/**
 * Extracts governing-body member rows from Colorado State Auditor financial filing / exemption
 * PDF pages. Handles short-form (pages 7, 10, 15-16) and long-form (page 29) layouts, enforces
 * Wildwing consolidation and SHA-256 / district-name verification when PDF bytes are provided,
 * flags starred 2029 vacancies for 2027 ballot checks, and strips all personal contacts.
 */
export function extractCoOsaFilingBoard(params: {
  readonly districtName: string;
  readonly lgId?: string | null;
  readonly county?: string | null;
  readonly fiscalYear?: number | null;
  readonly pages: readonly string[];
  readonly pdfBytes?: Uint8Array;
  readonly digestGuard?: PdfDigestGuard;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
}): CoOsaBoardExtraction {
  const unitKind = classifyColoradoUnitKind(params.districtName);
  const fullText = params.pages.join('\n');

  // 1. Wildwing 5-district consolidation guard.
  const consolidation = resolveConsolidationGuard({
    lgId: params.lgId ?? null,
    districtName: params.districtName,
    filingText: fullText,
  });
  if (consolidation.suppressed) {
    return emptyExtraction(
      params.districtName,
      unitKind,
      params.fiscalYear ?? null,
      'consolidated_predecessor',
    );
  }

  // 2. SHA-256 mislabeled-PDF and district-name verification guard.
  if (params.pdfBytes !== undefined && params.digestGuard !== undefined) {
    const verified = params.digestGuard.checkAndRegister(
      params.pdfBytes,
      params.districtName,
      params.pages,
    );
    if (!verified.ok) {
      return emptyExtraction(
        params.districtName,
        unitKind,
        params.fiscalYear ?? null,
        verified.reason,
      );
    }
  } else {
    const scope = verifyPdfMatchesDistrict(params.districtName, params.pages);
    if (!scope.ok) {
      return emptyExtraction(
        params.districtName,
        unitKind,
        params.fiscalYear ?? null,
        scope.reason,
      );
    }
  }

  // 3. Locate governing body section(s) dynamically (pages 7, 10, 15-16, 29, etc.).
  const members: ExtractedOsaMember[] = [];
  const seenNameKeys = new Set<string>();
  let foundGoverningSection = false;
  let skippedPreparerOrPlaceholder = 0;

  for (let pIdx = 0; pIdx < params.pages.length; pIdx += 1) {
    const pageText = params.pages[pIdx] ?? '';
    if (!GOVERNING_BODY_HEADING_RE.test(pageText)) continue;
    foundGoverningSection = true;

    const rawLines = pageText
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter((l) => l !== '');

    let inBlock = false;
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i] ?? '';
      if (GOVERNING_BODY_HEADING_RE.test(line)) {
        inBlock = true;
        continue;
      }
      if (!inBlock) continue;
      if (STOP_SECTION_RE.test(line)) {
        inBlock = false;
        continue;
      }
      if (NON_BOARD_STAFF_RE.test(line)) {
        skippedPreparerOrPlaceholder += 1;
        continue;
      }

      // Support paired two-line blocks (Line A: "Print Name: Alice Carter" / Line B: "Term Expires: May 2029*")
      const nextLine = rawLines[i + 1] ?? '';
      const isNameField =
        /^(?:print(?:ed)?\s+name|board\s+member(?:\s+\d+)?|member(?:\s+\d+)?|director(?:\s+\d+)?)\s*[:|-]/iu.test(
          line,
        );
      const nextIsTermField =
        /^(?:term\s+exp(?:ires?|iration)?|exp(?:ires?|iration)|my\s+term\s+expires?)\s*[:|-]/iu.test(
          nextLine,
        );

      const candidateLine = isNameField && nextIsTermField ? `${line} | ${nextLine}` : line;
      if (isNameField && nextIsTermField) {
        i += 1;
      }

      const parsed = parseSingleBoardLine(candidateLine, pIdx + 1);
      if (parsed === null) {
        if (PLACEHOLDER_LABEL_RE.test(words(line.replace(/^[^:]+:\s*/u, '')))) {
          skippedPreparerOrPlaceholder += 1;
        }
        continue;
      }
      if (parsed.holder !== null) {
        const dedupeKey = `${parsed.holder.first ?? ''}|${parsed.holder.last ?? ''}`.toLowerCase();
        if (seenNameKeys.has(dedupeKey)) continue;
        seenNameKeys.add(dedupeKey);
      }
      members.push(parsed);
    }
  }

  if (!foundGoverningSection) {
    return emptyExtraction(
      params.districtName,
      unitKind,
      params.fiscalYear ?? null,
      'no_governing_body_section',
    );
  }

  if (members.length > MAX_BOARD_MEMBERS) {
    return emptyExtraction(
      params.districtName,
      unitKind,
      params.fiscalYear ?? null,
      'board_overflow',
    );
  }

  const rows: DirectoryRow[] = [];
  for (const m of members) {
    const electionYears = m.ballotCheckYear !== null ? [m.ballotCheckYear] : [];
    rows.push(
      directoryRow({
        directory: CO_OSA_FILINGS.key,
        unit: {
          state: 'CO',
          name: params.districtName,
          kind: unitKind,
          county: params.county ?? null,
        },
        officeTitle: 'Board of Directors',
        bodyName: `${params.districtName} Board of Directors`,
        holder: m.holder,
        role: m.role,
        termEnd: m.termEnd,
        electionYears,
        ...(m.vacant ? { vacant: true } : {}),
        sourceUrl: params.sourceUrl,
        quote: m.quote,
        readOn: params.readOn,
        asOf: params.asOf ?? (params.fiscalYear !== null ? String(params.fiscalYear) : null),
      }),
    );
  }

  const cleaned = cleanRows(rows);
  return {
    districtName: params.districtName,
    unitKind,
    fiscalYear: params.fiscalYear ?? null,
    members,
    rows: cleaned.rows,
    starredVacancy2029Count: members.filter((m) => m.needsEarlyBallotCheck).length,
    vacantCount: members.filter((m) => m.vacant).length,
    skippedPreparerOrPlaceholder,
    rejectedReason: null,
  };
}

function emptyExtraction(
  districtName: string,
  unitKind: DirectoryUnitKind,
  fiscalYear: number | null,
  rejectedReason: CoOsaBoardExtraction['rejectedReason'],
): CoOsaBoardExtraction {
  return {
    districtName,
    unitKind,
    fiscalYear,
    members: [],
    rows: [],
    starredVacancy2029Count: 0,
    vacantCount: 0,
    skippedPreparerOrPlaceholder: 0,
    rejectedReason,
  };
}

function parseSingleBoardLine(rawLine: string, pageNumber: number): ExtractedOsaMember | null {
  // Strip any inline phone, email, or street address before parsing.
  const scrubbed = stripContactDetails(rawLine);
  if (scrubbed === '' || NON_BOARD_STAFF_RE.test(scrubbed)) return null;

  const termInfo = parseTermAndBallotTrigger(scrubbed);

  // Split labeled fields ("Print Name: Jane Doe | Term Expires: May 2029*") or tabular columns.
  let nameSegment = scrubbed
    .replace(
      /^(?:print(?:ed)?\s+name|board\s+member(?:\s+\d+)?|member(?:\s+\d+)?|director(?:\s+\d+)?)\s*[:|-]\s*/iu,
      '',
    )
    .replace(
      /\s*(?:\||—|–|\t|\s{2,})\s*(?:term\s+exp(?:ires?|iration)?|exp(?:ires?|iration)|my\s+term\s+expires?|signed|signature|date).*$/iu,
      '',
    )
    .replace(/\bterm\s+exp(?:ires?|iration)?\s*:?.*$/iu, '')
    .replace(
      /\b(?:may|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+20[2-3]\d\*?/giu,
      '',
    )
    .replace(/\b20[2-3]\d(?:-\d{2}-\d{2})?\*?/gu, '')
    .replace(/\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/20[2-3]\d\*?/gu, '')
    .replace(/\(\s*(?:appointed\s+to\s+fill[^)]*|2027\s+ballot[^)]*)\s*\)/giu, '')
    .trim();

  let role: string | null = null;
  const roleMatch = ROLE_PATTERN.exec(nameSegment);
  if (roleMatch?.[1] !== undefined) {
    role = words(roleMatch[1]);
    nameSegment = words(
      nameSegment
        .slice(0, roleMatch.index)
        .concat(' ', nameSegment.slice(roleMatch.index + roleMatch[0].length))
        .replace(/^[,;\s-]+|[,;\s-]+$/gu, ''),
    );
  }

  nameSegment = nameSegment
    .replace(/\s*\|\s*$/u, '')
    .replace(/,\s*$/u, '')
    .trim();

  // Check explicit printed vacancy (never infer vacancy from an unsigned blank line!).
  if (VACANT_LABEL_RE.test(nameSegment)) {
    const cleanQuote = words(
      [
        `p.${String(pageNumber)}`,
        'Vacant',
        role,
        termInfo.termEnd !== null ? `Term ${termInfo.termEnd}` : null,
        termInfo.needsEarlyBallotCheck ? '2027 ballot check' : null,
      ]
        .filter((part): part is string => part !== null && part !== '')
        .join(' — '),
    );
    return {
      holder: null,
      vacant: true,
      role,
      termEnd: termInfo.termEnd,
      termEndYear: termInfo.termEndYear,
      starred: termInfo.starred,
      needsEarlyBallotCheck: termInfo.needsEarlyBallotCheck,
      ballotCheckYear: termInfo.ballotCheckYear,
      pageNumber,
      quote: cleanQuote,
    };
  }

  // Reject explicit template placeholders like "Name, Position".
  if (PLACEHOLDER_LABEL_RE.test(nameSegment)) return null;

  const holder = parseBoardMemberName(nameSegment);
  if (holder === null) return null;

  // Require either a role, a term date, or a labeled field prefix so prose sentences don't match.
  const hasBoardCue =
    role !== null ||
    termInfo.termEnd !== null ||
    /^(?:print(?:ed)?\s+name|board\s+member|member\s+\d+|director\s+\d+)\s*[:|-]/iu.test(scrubbed);
  if (!hasBoardCue) return null;

  const cleanQuote = words(
    [
      `p.${String(pageNumber)}`,
      holder.full,
      role,
      termInfo.termEnd !== null ? `Term ${termInfo.termEnd}` : null,
      termInfo.needsEarlyBallotCheck ? '2027 ballot check' : null,
    ]
      .filter((part): part is string => part !== null && part !== '')
      .join(' — '),
  );
  if (looksPersonal(cleanQuote)) return null;

  return {
    holder,
    vacant: false,
    role,
    termEnd: termInfo.termEnd,
    termEndYear: termInfo.termEndYear,
    starred: termInfo.starred,
    needsEarlyBallotCheck: termInfo.needsEarlyBallotCheck,
    ballotCheckYear: termInfo.ballotCheckYear,
    pageNumber,
    quote: cleanQuote,
  };
}

// ---------------------------------------------------------------------------------------------
// Live / injectable runner

export type CoOsaFilingsMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | {
      readonly source_url: string;
      readonly unit_name: string;
      readonly unit_kind?: DirectoryUnitKind | null;
    };

function coOsaFilingsRowKey(row: CoOsaFilingsMergeRow): string {
  const name = 'unit' in row ? row.unit.name : row.unit_name;
  const kind = ('unit' in row ? row.unit.kind : row.unit_kind) ?? '';
  const norm = normalizeCoDistrictTitle(name);
  if (norm !== '') return `dist:${norm}|${kind}`;
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  return `url:${url.trim().toLowerCase()}`;
}

/**
 * Merges freshly fetched Colorado OSA filing slice rows into previously stored rows: replaces
 * only districts updated in `freshRows` and preserves all stored rows for districts on unvisited
 * search pages so nightly rotating slices accumulate cleanly across all pages.
 */
export function mergeCoOsaFilingsRows<T extends CoOsaFilingsMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedKeys ?? []);
  for (const row of freshRows) {
    replaced.add(coOsaFilingsRowKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(coOsaFilingsRowKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type CoOsaFilingTarget = {
  readonly lgId: string;
  readonly districtName: string;
  readonly county?: string | null;
  readonly submissionUrl: string;
};

export type ReadCoOsaFilingsOptions = {
  readonly targets?: readonly CoOsaFilingTarget[];
  readonly units?: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[];
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
  /** Fiscal year queried in OSA search (`q[year_eq]`, defaults to 2025). */
  readonly searchYear?: number;
  /** Number of paginated search pages visited per nightly slice (default 4). */
  readonly maxSearchPages?: number;
  /** Optional cap on matched submissions fetched per run (uses rotating slice when exceeded). */
  readonly maxSubmissions?: number;
  /** When true (default), rotates search pages deterministically by UTC day. */
  readonly rotateByDay?: boolean;
  /** Optional previously stored rows to merge with tonight's slice. */
  readonly priorRows?: readonly DirectoryRow[];
};

async function defaultExtractPages(bytes: Uint8Array): Promise<readonly string[]> {
  try {
    const extracted = await extractPdfText(bytes);
    return extracted.text.split('\f');
  } catch (err) {
    if (err instanceof PdfUnreadable) return [];
    throw err;
  }
}

async function streamBytesInMemory(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly finalUrl: string; readonly bytes: Uint8Array }
  | { readonly kind: 'error'; readonly failure: ReturnType<typeof failureOf> }
> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CO',
      maxBytes,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return { kind: 'error', failure: failureOf(url, streamed) };
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: streamed.finalUrl } };
  }
  return { kind: 'ok', finalUrl: streamed.finalUrl, bytes: Buffer.concat(chunks) };
}

/**
 * Reads Colorado State Auditor financial-filing and exemption-from-audit board declarations
 * strictly in memory, enforcing the Wildwing consolidation guard, SHA-256 mislabeled-PDF guard,
 * document-level REVISED-over-REJECTED selection, starred 2029/2027 ballot trigger, and full
 * personal-contact stripping.
 */
export async function readCoOsaFilings(
  ctx: RunContext,
  options: ReadCoOsaFilingsOptions = {},
): Promise<DirectoryRead> {
  const key = CO_OSA_FILINGS.key;
  const extractPages = options.extractPages ?? defaultExtractPages;
  const digestGuard = new PdfDigestGuard();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;

  let targets: readonly CoOsaFilingTarget[] = options.targets ?? [];
  if (targets.length === 0) {
    const searchYear = options.searchYear ?? 2025;
    const maxSearchPages = options.maxSearchPages ?? DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES;
    const page1Url = `${CO_OSA_FILINGS_SEARCH_URL}?q%5Byear_eq%5D=${String(searchYear)}`;
    const page1Res = await streamBytesInMemory(ctx, page1Url, MAX_HTML_BYTES);
    if (page1Res.kind !== 'ok') return readFailure(key, page1Res.failure);
    pagesRead += 1;
    const page1Html = new TextDecoder('utf-8').decode(page1Res.bytes);
    const pagination = parseCoOsaSearchPagination(page1Html);

    const selectedPages =
      pagination.totalPages <= 1
        ? [1]
        : options.rotateByDay === false
          ? Array.from(
              { length: Math.min(pagination.totalPages, Math.max(1, maxSearchPages)) },
              (_, i) => i + 1,
            )
          : selectCoOsaSearchPagesSlice(pagination.totalPages, maxSearchPages, ctx.today);

    const seenSubmissionIds = new Set<string>();
    const submissions: OsaSearchSubmission[] = [];
    const appendParsed = (parsed: readonly OsaSearchSubmission[]) => {
      for (const s of parsed) {
        if (seenSubmissionIds.has(s.submissionId)) continue;
        seenSubmissionIds.add(s.submissionId);
        submissions.push(s);
      }
    };

    for (const pageNum of selectedPages) {
      if (pageNum === 1) {
        appendParsed(parseCoOsaSearchHtml(page1Html, { minFiscalYear: searchYear }));
        continue;
      }
      const pageUrl = `${CO_OSA_FILINGS_SEARCH_URL}?page=${String(pageNum)}&q%5Byear_eq%5D=${String(searchYear)}`;
      const pageRes = await streamBytesInMemory(ctx, pageUrl, MAX_HTML_BYTES);
      if (pageRes.kind !== 'ok') {
        if (pageRes.failure.kind === 'refused' || pageRes.failure.kind === 'deferred') {
          refused.push(pageUrl);
          break;
        }
        failed.push(pageUrl);
        continue;
      }
      pagesRead += 1;
      const html = new TextDecoder('utf-8').decode(pageRes.bytes);
      appendParsed(parseCoOsaSearchHtml(html, { minFiscalYear: searchYear }));
    }

    const unitNames =
      options.units !== undefined
        ? new Set(
            options.units
              .filter((u) => u.state === 'CO')
              .map((u) => normalizeCoDistrictTitle(u.name)),
          )
        : null;
    const filtered = submissions.filter(
      (s) =>
        !/^rejected$/iu.test(s.status) &&
        (unitNames === null || unitNames.has(normalizeCoDistrictTitle(s.entityName))),
    );
    const chosen =
      options.maxSubmissions !== undefined && filtered.length > options.maxSubmissions
        ? options.rotateByDay === false
          ? filtered.slice(0, Math.max(0, options.maxSubmissions))
          : selectRotatingSlice(filtered, options.maxSubmissions, ctx.today)
        : filtered;
    targets = chosen.map((s) => ({
      lgId: s.localGovId ?? '',
      districtName: s.entityName,
      submissionUrl: s.submissionUrl,
    }));
  }

  for (const target of targets) {
    const consolidation = resolveConsolidationGuard({
      lgId: target.lgId,
      districtName: target.districtName,
    });
    if (consolidation.suppressed) {
      unread.push(
        `Suppressed consolidated predecessor ${target.districtName} (${target.lgId}) -> ${consolidation.successorName}`,
      );
      continue;
    }

    if (!isAllowedOsaPortalUrl(target.submissionUrl)) {
      refused.push(target.submissionUrl);
      continue;
    }

    const detailRes = await streamBytesInMemory(ctx, target.submissionUrl, MAX_HTML_BYTES);
    if (detailRes.kind !== 'ok') {
      if (detailRes.failure.kind === 'refused' || detailRes.failure.kind === 'deferred') {
        refused.push(target.submissionUrl);
      } else {
        failed.push(target.submissionUrl);
      }
      continue;
    }
    pagesRead += 1;

    const detail = parseCoOsaSubmissionHtml(new TextDecoder('utf-8').decode(detailRes.bytes));
    if (detail.selectedPdfUrl === null) {
      unread.push(`No valid non-rejected PDF on ${target.submissionUrl}`);
      continue;
    }

    const pdfRes = await streamBytesInMemory(ctx, detail.selectedPdfUrl, MAX_PDF_BYTES);
    if (pdfRes.kind !== 'ok') {
      if (pdfRes.failure.kind === 'refused' || pdfRes.failure.kind === 'deferred') {
        refused.push(detail.selectedPdfUrl);
      } else {
        failed.push(detail.selectedPdfUrl);
      }
      continue;
    }
    pagesRead += 1;

    const pages = await extractPages(pdfRes.bytes);
    const extracted = extractCoOsaFilingBoard({
      districtName: target.districtName,
      lgId: target.lgId,
      county: target.county ?? null,
      fiscalYear: detail.fiscalYear,
      pages,
      pdfBytes: pdfRes.bytes,
      digestGuard,
      sourceUrl: pdfRes.finalUrl,
      readOn: ctx.today,
    });

    if (extracted.rejectedReason !== null) {
      unread.push(`Rejected ${target.districtName}: ${extracted.rejectedReason}`);
      continue;
    }
    rows.push(...extracted.rows);
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeCoOsaFilingsRows(options.priorRows, rows)
      : rows;
  const clean = cleanRows(mergedRows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
