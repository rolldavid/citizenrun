// Pennsylvania Department of the Auditor General Liquid Fuels Tax Fund audit reader
// (`pa-liquid-fuels-audits`):
// reads the Auditor General sitemap index (`https://www.paauditor.gov/sitemap_index.xml`), locates
// the newest Liquid Fuels Tax Fund audit PDF per Pennsylvania township, borough, or city, and
// extracts ONLY `"The Honorable ..."` lines after `"This report was initially distributed to"` for
// `Chairman of the Board of Supervisors`, `Supervisor`, or `President of Council` (explicitly
// excluding appointed `Secretary`, `Treasurer`, `Manager`, `Solicitor`, and state officials).
//
// Preserves distinct borough vs. township identity when sharing a name (e.g., Howard Borough vs.
// Howard Township in Centre County), marks the audit date cleanly (`asOf`) so pre-November-2025
// audits require corroboration with November 2025 certified election results rather than overriding
// newer certified winners, and strips all street addresses, emails, and phones in memory on parse.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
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
} from '../state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
} from '../state-local-rosters/types.ts';

export const SOURCE_IDS = ['pa-liquid-fuels-audits'] as const;

export const PA_AUDITOR_HOST = 'www.paauditor.gov';
export const PA_AUDITOR_SITEMAP_INDEX_URL = 'https://www.paauditor.gov/sitemap_index.xml';

/** Most recent Pennsylvania odd-year municipal general election date for audit-date corroboration. */
export const PA_LAST_MUNICIPAL_ELECTION_DATE = '2025-11-04';

/** Default nightly rotating report budget for `pa-liquid-fuels-audits` on `www.paauditor.gov`. */
export const DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS = 60;

export const PA_LIQUID_FUELS_AUDITS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Pennsylvania Auditor General Liquid Fuels Tax Fund Audits',
  publisher: 'Pennsylvania Department of the Auditor General',
  url: PA_AUDITOR_SITEMAP_INDEX_URL,
  hosts: [PA_AUDITOR_HOST, 'paauditor.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.paauditor.gov/',
    sentence:
      'Public municipal Liquid Fuels Tax Fund audit reports published by the Pennsylvania Department of the Auditor General; extracts only elected board chair/supervisor/council president lines from the report distribution list and strips all contact details in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads the PA Auditor General sitemap index, selects the newest Liquid Fuels audit per township/borough/city (preserving distinct borough vs. township identities), extracts only The Honorable Chairman of the Board of Supervisors, Supervisor, or President of Council lines after "This report was initially distributed to", excludes Secretary/Treasurer/Manager/Solicitor, strips all addresses/phones/emails in memory, and tags the audit date so pre-Nov-2025 audits require corroboration.',
};

const ALLOWED_PA_AUDITOR_HOSTS: ReadonlySet<string> = new Set([
  'www.paauditor.gov',
  'paauditor.gov',
]);
const MAX_XML_BYTES = 8_000_000;
const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 15_000_000;

export type PaLiquidFuelsAuditEntry = {
  readonly auditUrl: string;
  readonly pdfUrl: string | null;
  readonly unitName: string;
  readonly unitKind: Extract<DirectoryUnitKind, 'township' | 'borough' | 'city'>;
  readonly county: string;
  readonly periodEndYear: number;
  readonly periodEndDate: string;
  /** Disambiguation key: `<county>|<unitKind>|<normalizedUnitName>` (separates e.g. Howard Borough vs Township). */
  readonly bodyKey: string;
};

export type PaAuditExtractedOfficial = {
  readonly name: string;
  readonly officeTitle: 'Board of Supervisors' | 'Borough Council' | 'City Council';
  readonly bodyName: 'Board of Supervisors' | 'Borough Council' | 'City Council';
  readonly role: 'Chairman of the Board of Supervisors' | 'Supervisor' | 'President of Council';
  readonly auditDate: string;
  readonly requiresElectionCorroboration: boolean;
};

export type PaAuditPdfParseResult = {
  readonly auditDate: string | null;
  readonly officials: readonly PaAuditExtractedOfficial[];
  readonly excludedRoles: readonly string[];
  readonly droppedContactCount: number;
};

const MONTH_MAP: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const DISTRIBUTION_MARKER_RE = /this\s+report\s+was\s+initially\s+distributed\s+to\b/iu;
const HONORABLE_PREFIX_RE = /^the\s+honorable\s+(.+)$/iu;

const EXCLUDED_APPOINTED_ROLE_RE =
  /\b(?:secretary|treasurer|manager|solicitor|administrator|clerk|controller|auditor(?:\s+general)?|tax\s+collector|engineer|chief\s+of\s+police|governor|department\s+of\s+transportation|penndot|municipal\s+services|bureau\s+of|commonwealth\s+of\s+pennsylvania|director\s+of|attorney|counsel|accountant|cpa)\b/iu;

const CHAIR_SUPERVISORS_RE =
  /\b(?:chair(?:man|person|woman)?|president)\s+(?:of\s+(?:the\s+)?)?(?:board\s+of\s+)?supervisors?\b|\bboard\s+of\s+supervisors?\s+chair(?:man|person|woman)?\b/iu;

const PRESIDENT_COUNCIL_RE =
  /\bpresident\s+(?:of\s+(?:the\s+)?)?(?:borough\s+|city\s+|town\s+)?council\b|\bcouncil\s+president\b/iu;

const SUPERVISOR_ROLE_RE =
  /\b(?:vice[- ]?chair(?:man|person|woman)?\s+(?:of\s+(?:the\s+)?)?(?:board\s+of\s+)?supervisors?|township\s+supervisor|supervisor)\b/iu;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const URL_RE = /https?:\/\/\S+|www\.\S+/giu;
const PHONE_RE =
  /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,5})?/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const STREET_ADDR_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Blvd|Boulevard|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Pike|Route|Rt\.?|Terr(?:ace)?|Trl|Trail)\.?(?:,?\s+[A-Za-z .'-]+,?\s+PA\s+\d{5}(?:-\d{4})?)?\b/giu;
const CITY_STATE_ZIP_RE = /\b[A-Za-z][A-Za-z .'-]+,\s*PA\s+\d{5}(?:-\d{4})?\b/gu;

const CREDENTIAL_RE = /,?\s+(?:Jr\.?|Sr\.?|II|III|IV|Esq\.?|CPA|Ph\.?D\.?)$/u;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isAllowedPaAuditorUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' && ALLOWED_PA_AUDITOR_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function titleCaseWords(raw: string): string {
  return raw
    .trim()
    .split(/\s+/u)
    .filter((w) => w !== '')
    .map((w) => {
      if (w === 'of' || w === 'and' || w === 'the') return w;
      return `${(w[0] ?? '').toUpperCase()}${w.slice(1).toLowerCase()}`;
    })
    .join(' ');
}

/**
 * Strips street addresses, PO boxes, emails, URLs, city/state/ZIP lines, and phone numbers in
 * memory before any text is parsed or stored.
 */
export function stripPaAuditContactInfo(raw: string): {
  readonly cleaned: string;
  readonly strippedAny: boolean;
} {
  let out = raw;
  out = out.replace(EMAIL_RE, ' ');
  out = out.replace(URL_RE, ' ');
  out = out.replace(PHONE_RE, ' ');
  out = out.replace(PO_BOX_RE, ' ');
  out = out.replace(STREET_ADDR_RE, ' ');
  out = out.replace(CITY_STATE_ZIP_RE, ' ');
  const cleaned = out.replace(/[ \t]+/gu, ' ').trim();
  const strippedAny = cleaned !== raw.replace(/[ \t]+/gu, ' ').trim();
  return { cleaned, strippedAny };
}

/**
 * Builds the canonical disambiguation key `<county>|<unitKind>|<unitStem>` so a borough and a
 * township sharing a name in the same county (for example Howard Borough vs. Howard Township in
 * Centre County) are always tracked as separate bodies.
 */
export function paAuditBodyKey(
  county: string,
  unitKind: 'township' | 'borough' | 'city',
  unitName: string,
): string {
  const countyStem = words(county)
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const nameStem = words(unitName)
    .toLowerCase()
    .replace(/^(?:township|borough|city)\s+of\s+/u, '')
    .replace(/\s+(?:township|borough|city)$/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${countyStem}|${unitKind}|${nameStem}`;
}

/**
 * Extracts child audit sitemap URLs from `https://www.paauditor.gov/sitemap_index.xml`.
 */
export function parsePaAuditorSitemapIndex(xml: string): readonly string[] {
  const urls = new Set<string>();
  const locRe = /<loc>\s*([^<\s]+)\s*<\/loc>/giu;
  for (const match of xml.matchAll(locRe)) {
    const raw = (match[1] ?? '').trim();
    if (!isAllowedPaAuditorUrl(raw)) continue;
    if (/audit[^/]*sitemap|sitemap[^/]*audit/iu.test(raw)) {
      urls.add(raw);
    }
  }
  return [...urls].sort(byteOrder);
}

/**
 * Parses a single PA Auditor General liquid-fuels audit slug URL into structured unit metadata.
 * Supports both `township-of-<name>-<county>-county-liquid-fuels-...` and
 * `<name>-township-of-<county>-county-liquid-fuels-...` forms (plus `borough` and `city`).
 */
export function parsePaLiquidFuelsAuditUrl(rawUrl: string): PaLiquidFuelsAuditEntry | null {
  if (!isAllowedPaAuditorUrl(rawUrl)) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const path = parsed.pathname.replace(/^\/+|\/+$/gu, '').toLowerCase();
  const slugMatch = /^audits\/([^/]+)$/u.exec(path);
  const slug = slugMatch?.[1];
  if (slug === undefined || !slug.includes('liquid-fuels')) return null;

  // Match the ending period year (`to-december-31-2024` or fallback trailing 4-digit year).
  let periodEndYear: number | null = null;
  let periodEndDate: string | null = null;
  const endDateMatch =
    /to-(january|february|march|april|may|june|july|august|september|october|november|december)-(\d{1,2})-(20\d{2})\b/u.exec(
      slug,
    );
  if (
    endDateMatch?.[1] !== undefined &&
    endDateMatch[2] !== undefined &&
    endDateMatch[3] !== undefined
  ) {
    const month = MONTH_MAP[endDateMatch[1]];
    const day = Number(endDateMatch[2]);
    const year = Number(endDateMatch[3]);
    if (month !== undefined && day >= 1 && day <= 31 && year >= 2015 && year <= 2035) {
      periodEndYear = year;
      periodEndDate = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  if (periodEndYear === null || periodEndDate === null) {
    const years = [...slug.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
    const latestYear = years.at(-1);
    if (latestYear === undefined || latestYear < 2015 || latestYear > 2035) return null;
    periodEndYear = latestYear;
    periodEndDate = `${String(latestYear)}-12-31`;
  }

  // Extract the unit kind, name, and county from the portion before `-liquid-fuels`.
  const prefix = slug.split('-liquid-fuels')[0] ?? '';
  if (prefix === '') return null;

  let unitKind: 'township' | 'borough' | 'city' | null = null;
  let rawName = '';
  let rawCounty = '';

  // Form A: `borough-of-howard-centre-county` / `township-of-howard-centre-county` / `city-of-aliquippa-beaver-county`
  const formA = /^(township|borough|city)-of-([a-z0-9-]+)-([a-z-]+)-county$/u.exec(prefix);
  if (formA?.[1] !== undefined && formA[2] !== undefined && formA[3] !== undefined) {
    unitKind = formA[1] as 'township' | 'borough' | 'city';
    rawName = formA[2];
    rawCounty = formA[3];
  } else {
    // Form B: `howard-borough-of-centre-county` / `asylum-township-of-bradford-county` / `howard-township-centre-county`
    const formB = /^([a-z0-9-]+)-(township|borough|city)(?:-of)?-([a-z-]+)-county$/u.exec(prefix);
    if (formB?.[1] !== undefined && formB[2] !== undefined && formB[3] !== undefined) {
      rawName = formB[1];
      unitKind = formB[2] as 'township' | 'borough' | 'city';
      rawCounty = formB[3];
    }
  }

  if (unitKind === null || rawName === '' || rawCounty === '') return null;

  // Handle two-word PA county names (e.g., `elizabeth-township-allegheny-county` vs `...-...-county`).
  // Check known multi-word PA counties (none exist in PA! All 67 PA counties are single words:
  // Adams..York — McKean is one word `mckean`).
  const countyTitle = `${titleCaseWords(rawCounty.replaceAll('-', ' '))} County`;
  const baseUnitTitle = titleCaseWords(rawName.replaceAll('-', ' '));
  const kindSuffix =
    unitKind === 'township' ? 'Township' : unitKind === 'borough' ? 'Borough' : 'City';
  const unitName = `${baseUnitTitle} ${kindSuffix}`;

  return {
    auditUrl: parsed.href,
    pdfUrl: null,
    unitName,
    unitKind,
    county: countyTitle,
    periodEndYear,
    periodEndDate,
    bodyKey: paAuditBodyKey(countyTitle, unitKind, baseUnitTitle),
  };
}

/**
 * Parses one or more PA Auditor General audit sitemap XML documents and returns ONLY the newest
 * Liquid Fuels audit entry per distinct `(county, unitKind, unitName)` body (preserving Howard
 * Borough vs. Howard Township as separate entries).
 */
export function selectNewestPaLiquidFuelsAudits(
  sitemapXmls: readonly string[],
  opts: { readonly minEndYear?: number } = {},
): readonly PaLiquidFuelsAuditEntry[] {
  const minEndYear = opts.minEndYear ?? 2023;
  const newestByBody = new Map<string, PaLiquidFuelsAuditEntry>();
  const locRe = /<loc>\s*([^<\s]+)\s*<\/loc>/giu;

  for (const xml of sitemapXmls) {
    for (const match of xml.matchAll(locRe)) {
      const entry = parsePaLiquidFuelsAuditUrl((match[1] ?? '').trim());
      if (entry === null || entry.periodEndYear < minEndYear) continue;
      const existing = newestByBody.get(entry.bodyKey);
      if (
        existing === undefined ||
        entry.periodEndDate > existing.periodEndDate ||
        (entry.periodEndDate === existing.periodEndDate && entry.auditUrl > existing.auditUrl)
      ) {
        newestByBody.set(entry.bodyKey, entry);
      }
    }
  }

  return [...newestByBody.values()].sort((a, b) => byteOrder(a.bodyKey, b.bodyKey));
}

/**
 * Extracts the direct audit PDF link from a PA Auditor General HTML audit landing page.
 */
export function extractPaAuditPdfLink(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf(?:$|[?#])/iu.test(href)) continue;
    try {
      const resolved = new URL(href, pageUrl).href;
      if (isAllowedPaAuditorUrl(resolved)) return resolved;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * True when an audit date predates the most recent Pennsylvania municipal general election
 * (`2025-11-04` by default) and therefore requires corroboration with certified November 2025
 * election results rather than overriding newer certified winners.
 */
export function requiresPaAuditCorroboration(
  auditDate: string | null,
  lastMunicipalElectionDate: string = PA_LAST_MUNICIPAL_ELECTION_DATE,
): boolean {
  if (auditDate === null || !/^\d{4}-\d{2}-\d{2}$/u.test(auditDate)) return true;
  return auditDate < lastMunicipalElectionDate;
}

export type PaAuditCorroborationResult =
  | {
      readonly action: 'seat_from_audit';
      readonly holder: string;
      readonly auditDate: string;
      readonly corroborated: boolean;
    }
  | {
      readonly action: 'defer_to_certified_election';
      readonly holder: string;
      readonly auditDate: string;
      readonly reason: 'pre_election_audit_requires_corroboration' | 'newer_certified_winner';
    };

/**
 * Decides whether a PA liquid-fuels audit chair can be seated directly or must yield to newer
 * November 2025 certified election winners:
 * - Audits dated on/after `lastElectionDate` (2025-11-04) reflect post-election officeholders.
 * - Pre-2025-11-04 audits NEVER override newer certified winners; they seat only when corroborated
 *   with November 2025 results (or when the board has no certified winner on file and corroboration
 *   is not required by the caller).
 */
export function reconcilePaAuditChairWithElection(input: {
  readonly auditHolder: string;
  readonly auditDate: string;
  readonly certifiedElectionWinners: readonly string[];
  readonly lastElectionDate?: string;
}): PaAuditCorroborationResult {
  const lastElectionDate = input.lastElectionDate ?? PA_LAST_MUNICIPAL_ELECTION_DATE;
  const needsCorroboration = requiresPaAuditCorroboration(input.auditDate, lastElectionDate);
  const auditKey = input.auditHolder.trim().toLowerCase().replace(/\s+/gu, ' ');
  const certifiedKeys = new Set(
    input.certifiedElectionWinners.map((n) => n.trim().toLowerCase().replace(/\s+/gu, ' ')),
  );

  if (!needsCorroboration) {
    return {
      action: 'seat_from_audit',
      holder: input.auditHolder,
      auditDate: input.auditDate,
      corroborated: certifiedKeys.size === 0 || certifiedKeys.has(auditKey),
    };
  }

  if (certifiedKeys.size > 0) {
    if (certifiedKeys.has(auditKey)) {
      return {
        action: 'seat_from_audit',
        holder: input.auditHolder,
        auditDate: input.auditDate,
        corroborated: true,
      };
    }
    return {
      action: 'defer_to_certified_election',
      holder: input.auditHolder,
      auditDate: input.auditDate,
      reason: 'newer_certified_winner',
    };
  }

  return {
    action: 'defer_to_certified_election',
    holder: input.auditHolder,
    auditDate: input.auditDate,
    reason: 'pre_election_audit_requires_corroboration',
  };
}

/** Extracts the audit report date or period-end date (`YYYY-MM-DD`) from audit PDF text. */
export function extractPaAuditDateFromText(
  text: string,
  fallbackDate: string | null = null,
): string | null {
  const head = text.slice(0, 4000);
  const namedDateRe =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(20\d{2})\b/giu;
  const found: string[] = [];
  for (const match of head.matchAll(namedDateRe)) {
    const monthName = (match[1] ?? '').toLowerCase();
    const month = MONTH_MAP[monthName];
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (month !== undefined && day >= 1 && day <= 31 && year >= 2015 && year <= 2035) {
      found.push(
        `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      );
    }
  }
  if (found.length > 0) {
    // The audit report cover/issuance date is the newest date in the report header (after the
    // audited period dates).
    found.sort(byteOrder);
    return found.at(-1) ?? fallbackDate;
  }
  return fallbackDate;
}

function classifyEligibleRole(
  rawRole: string,
  unitKind: 'township' | 'borough' | 'city',
):
  | {
      readonly role: 'Chairman of the Board of Supervisors' | 'Supervisor' | 'President of Council';
      readonly officeTitle: 'Board of Supervisors' | 'Borough Council' | 'City Council';
      readonly bodyName: 'Board of Supervisors' | 'Borough Council' | 'City Council';
    }
  | { readonly excluded: true; readonly reason: string }
  | null {
  const cleaned = words(rawRole);
  if (cleaned === '') return null;
  if (EXCLUDED_APPOINTED_ROLE_RE.test(cleaned)) {
    return { excluded: true, reason: cleaned };
  }
  if (CHAIR_SUPERVISORS_RE.test(cleaned)) {
    return {
      role: 'Chairman of the Board of Supervisors',
      officeTitle: 'Board of Supervisors',
      bodyName: 'Board of Supervisors',
    };
  }
  if (PRESIDENT_COUNCIL_RE.test(cleaned)) {
    const councilLabel = unitKind === 'city' ? 'City Council' : 'Borough Council';
    return {
      role: 'President of Council',
      officeTitle: councilLabel,
      bodyName: councilLabel,
    };
  }
  if (SUPERVISOR_ROLE_RE.test(cleaned)) {
    return {
      role: 'Supervisor',
      officeTitle: 'Board of Supervisors',
      bodyName: 'Board of Supervisors',
    };
  }
  return null;
}

/**
 * Parses extracted text of a Pennsylvania Auditor General Liquid Fuels Tax Fund audit PDF.
 * Reads ONLY `"The Honorable ..."` entries appearing after `"This report was initially distributed to"`,
 * accepts ONLY `Chairman of the Board of Supervisors`, `Supervisor`, or `President of Council`,
 * explicitly excludes `Secretary`, `Treasurer`, `Manager`, `Solicitor`, and state officials, and
 * strips all street addresses, PO boxes, emails, and phones in memory.
 */
export function parsePaLiquidFuelsAuditText(
  text: string,
  opts: {
    readonly unitKind: 'township' | 'borough' | 'city';
    readonly fallbackAuditDate: string;
    readonly lastMunicipalElectionDate?: string;
  },
): PaAuditPdfParseResult {
  const auditDate =
    extractPaAuditDateFromText(text, opts.fallbackAuditDate) ?? opts.fallbackAuditDate;
  const needsCorroboration = requiresPaAuditCorroboration(
    auditDate,
    opts.lastMunicipalElectionDate ?? PA_LAST_MUNICIPAL_ELECTION_DATE,
  );

  const markerMatch = DISTRIBUTION_MARKER_RE.exec(text);
  if (markerMatch === null) {
    return {
      auditDate,
      officials: [],
      excludedRoles: [],
      droppedContactCount: 0,
    };
  }

  const afterMarker = text.slice(markerMatch.index + markerMatch[0].length);
  const rawLines = afterMarker.split(/\r?\n/u);
  const officials: PaAuditExtractedOfficial[] = [];
  const excludedRoles: string[] = [];
  const seenNames = new Set<string>();
  let droppedContactCount = 0;

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = (rawLines[i] ?? '').trim();
    if (rawLine === '') continue;

    // Stop if the PDF moves into a completely new report section footer/disclaimer.
    if (/^this\s+report\s+is\s+a\s+matter\s+of\s+public\s+record/iu.test(rawLine)) {
      break;
    }

    const strippedLine = stripPaAuditContactInfo(rawLine);
    if (strippedLine.strippedAny) droppedContactCount += 1;

    const honMatch = HONORABLE_PREFIX_RE.exec(strippedLine.cleaned);
    if (honMatch?.[1] === undefined) continue;

    const remainder = honMatch[1].trim();
    let candidateName = remainder;
    let roleLine = '';

    // Single-line form: `The Honorable Jane Sample, Chairman of the Board of Supervisors`
    const commaIdx = remainder.indexOf(',');
    if (commaIdx !== -1) {
      const beforeComma = remainder.slice(0, commaIdx).trim();
      const afterComma = remainder.slice(commaIdx + 1).trim();
      if (!/^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(afterComma)) {
        candidateName = beforeComma;
        roleLine = afterComma;
      }
    }

    // Multi-line form: `The Honorable Jane Sample\nChairman of the Board of Supervisors\n...`
    if (roleLine === '') {
      for (let j = i + 1; j < Math.min(rawLines.length, i + 4); j += 1) {
        const nextRaw = (rawLines[j] ?? '').trim();
        if (nextRaw === '') break;
        if (HONORABLE_PREFIX_RE.test(nextRaw)) break;
        const nextStripped = stripPaAuditContactInfo(nextRaw);
        if (nextStripped.strippedAny) droppedContactCount += 1;
        if (nextStripped.cleaned === '') continue;
        roleLine = nextStripped.cleaned;
        break;
      }
    }

    // Scrub trailing contact lines belonging to this distribution block so we track dropped PII.
    for (let j = i + 1; j < Math.min(rawLines.length, i + 7); j += 1) {
      const peek = (rawLines[j] ?? '').trim();
      if (peek === '' || HONORABLE_PREFIX_RE.test(peek)) break;
      const peekCheck = stripPaAuditContactInfo(peek);
      if (peekCheck.strippedAny) droppedContactCount += 1;
    }

    const classified = classifyEligibleRole(roleLine, opts.unitKind);
    if (classified === null) continue;
    if ('excluded' in classified) {
      excludedRoles.push(classified.reason);
      continue;
    }

    const cleanName = words(candidateName.replace(CREDENTIAL_RE, ''));
    if (cleanName === '' || looksPersonal(cleanName)) continue;
    const parsedHolder = holderName(cleanName);
    if (
      parsedHolder === null ||
      parsedHolder.first === null ||
      parsedHolder.last === null ||
      hasUnsafeComma(cleanName, parsedHolder)
    ) {
      continue;
    }

    const dedupeKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    officials.push({
      name: parsedHolder.full,
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      role: classified.role,
      auditDate,
      requiresElectionCorroboration: needsCorroboration,
    });
  }

  return {
    auditDate,
    officials,
    excludedRoles,
    droppedContactCount,
  };
}

/**
 * Converts parsed liquid-fuels audit officials for one township/borough/city into clean
 * `DirectoryRow` records with distinct `unit.kind` (`borough` vs `township` vs `city`) and `asOf`.
 */
export function paLiquidFuelsAuditRows(
  entry: PaLiquidFuelsAuditEntry,
  parsed: PaAuditPdfParseResult,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const sourceUrl = entry.pdfUrl ?? entry.auditUrl;
  const rawRows: DirectoryRow[] = [];

  for (const official of parsed.officials) {
    const holder = holderName(official.name);
    if (holder === null) continue;
    const corroborationTag = official.requiresElectionCorroboration
      ? ' | pre-2025-11-04 audit (requires election corroboration)'
      : ' | post-2025-11-04 audit';
    const quote = words(
      `${entry.unitName} (${entry.county}) | ${official.role} | ${holder.full} | audit ${official.auditDate}${corroborationTag}`,
    );
    rawRows.push(
      directoryRow({
        directory: PA_LIQUID_FUELS_AUDITS.key,
        unit: {
          state: 'PA',
          name: entry.unitName,
          kind: entry.unitKind,
          county: entry.county,
        },
        officeTitle: official.officeTitle,
        bodyName: official.bodyName,
        holder,
        role: official.role,
        selection: 'elected',
        sourceUrl,
        quote,
        readOn,
        asOf: official.auditDate,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact + parsed.droppedContactCount,
  };
}

async function streamBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly failure: ReturnType<typeof failureOf> }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > maxBytes) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { ok: false, failure: failureOf(url, result) };
  }
  if (result.aborted || result.status !== 200) {
    return { ok: false, failure: { kind: 'fetch_error', url } };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { ok: true, bytes: merged };
}

export type PaLiquidFuelsMergeRow =
  | {
      readonly unit: {
        readonly name: string;
        readonly kind: DirectoryUnitKind | null;
        readonly county: string | null;
      };
      readonly sourceUrl: string;
    }
  | {
      readonly unit_name: string;
      readonly unit_kind: DirectoryUnitKind | null;
      readonly unit_county?: string | null | undefined;
      readonly source_url: string;
    };

function paLiquidFuelsRowBodyKey(row: PaLiquidFuelsMergeRow): string {
  const name = 'unit' in row ? row.unit.name : row.unit_name;
  const kind = 'unit' in row ? row.unit.kind : row.unit_kind;
  const county = ('unit' in row ? row.unit.county : row.unit_county) ?? '';
  const unitKind: 'township' | 'borough' | 'city' =
    kind === 'borough' ? 'borough' : kind === 'city' ? 'city' : 'township';
  return paAuditBodyKey(county, unitKind, name);
}

function paLiquidFuelsRowUrl(row: PaLiquidFuelsMergeRow): string {
  return 'sourceUrl' in row ? row.sourceUrl : row.source_url;
}

/**
 * Merges freshly read PA Liquid Fuels audit rows into previously stored rows: replaces only
 * municipal bodies updated in `freshRows` (preserving Howard Borough vs. Howard Township
 * separately) and carries forward all stored rows for skipped or unvisited bodies.
 */
export function mergePaLiquidFuelsRows<T extends PaLiquidFuelsMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
): T[] {
  const replacedBodies = new Set<string>();
  const replacedUrls = new Set<string>();
  for (const row of freshRows) {
    replacedBodies.add(paLiquidFuelsRowBodyKey(row));
    replacedUrls.add(paLiquidFuelsRowUrl(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (
      replacedBodies.has(paLiquidFuelsRowBodyKey(row)) ||
      replacedUrls.has(paLiquidFuelsRowUrl(row))
    ) {
      continue;
    }
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/**
 * Skips audit landing or PDF URLs already read in stored state and selects a deterministic daily
 * rotating slice of up to `maxReports` (default 60) unread PA Liquid Fuels audits.
 */
export function selectPaLiquidFuelsAuditsBatch(
  entries: readonly PaLiquidFuelsAuditEntry[],
  options: {
    readonly maxReports?: number;
    readonly today: string;
    readonly skipReportUrls?: ReadonlySet<string>;
    readonly rotateByDay?: boolean;
  },
): {
  readonly batch: readonly PaLiquidFuelsAuditEntry[];
  readonly skippedCount: number;
  readonly unreadCount: number;
} {
  const skip = options.skipReportUrls;
  const unread =
    skip !== undefined && skip.size > 0
      ? entries.filter(
          (entry) =>
            !skip.has(entry.auditUrl) && (entry.pdfUrl === null || !skip.has(entry.pdfUrl)),
        )
      : entries;
  const skippedCount = entries.length - unread.length;
  const limit = options.maxReports ?? DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS;
  const batch =
    options.rotateByDay === false
      ? unread.slice(0, Math.max(0, limit))
      : selectRotatingSlice(unread, limit, options.today);
  return { batch, skippedCount, unreadCount: unread.length };
}

export type ReadPaLiquidFuelsAuditsOptions = {
  readonly minEndYear?: number;
  readonly maxSitemaps?: number;
  /** Maximum unread audits to read per night (alias of `maxReports`; defaults to 60). */
  readonly maxAudits?: number;
  /** Maximum unread audits to read per night (defaults to 60). */
  readonly maxReports?: number;
  /** Audit landing or PDF URLs already read in stored state; skipped without re-fetching. */
  readonly skipReportUrls?: ReadonlySet<string>;
  /** Optional previously retained rows to carry forward and merge with newly read audits. */
  readonly priorRows?: readonly DirectoryRow[];
  /** When true (default), rotates unread audits deterministically across UTC days. */
  readonly rotateByDay?: boolean;
  /** Called after each audit is checked cleanly so callers can record already-read report URLs. */
  readonly onReportRead?: (reportUrl: string) => void;
  readonly extractText?: (bytes: Uint8Array, sourceUrl: string) => Promise<string>;
};

/**
 * Reads the PA Auditor General sitemap index and child audit sitemaps, locates the newest Liquid
 * Fuels Tax Fund audit PDF per township/borough/city, skips already-read reports, reads a
 * deterministic daily rotating slice (default 60/night), extracts elected chairs/supervisors/council
 * presidents from the report distribution list strictly in memory, and merges into any `priorRows`.
 */
export async function readPaLiquidFuelsAudits(
  ctx: RunContext,
  options: ReadPaLiquidFuelsAuditsOptions = {},
): Promise<DirectoryRead> {
  const directory = PA_LIQUID_FUELS_AUDITS.key;
  const indexRes = await streamBytes(ctx, PA_AUDITOR_SITEMAP_INDEX_URL, MAX_XML_BYTES);
  if (!indexRes.ok) {
    return readFailure(directory, indexRes.failure);
  }

  const decoder = new TextDecoder('utf-8');
  const childSitemapUrls = parsePaAuditorSitemapIndex(decoder.decode(indexRes.bytes)).slice(
    0,
    options.maxSitemaps ?? 40,
  );
  if (childSitemapUrls.length === 0) {
    return { kind: 'format', directory, url: PA_AUDITOR_SITEMAP_INDEX_URL };
  }

  const sitemapXmls: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const sitemapUrl of childSitemapUrls) {
    const res = await streamBytes(ctx, sitemapUrl, MAX_XML_BYTES);
    if (!res.ok) {
      if (res.failure.kind === 'deferred') break;
      if (res.failure.kind === 'refused') {
        refused.push(sitemapUrl);
        break;
      }
      failed.push(sitemapUrl);
      continue;
    }
    sitemapXmls.push(decoder.decode(res.bytes));
  }

  const newestAudits = selectNewestPaLiquidFuelsAudits(sitemapXmls, {
    minEndYear: options.minEndYear ?? 2023,
  });
  const skipUrls = new Set<string>(options.skipReportUrls ?? []);
  for (const row of options.priorRows ?? []) {
    skipUrls.add(row.sourceUrl);
  }
  const maxReports = options.maxAudits ?? options.maxReports ?? DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS;
  const { batch: targets } = selectPaLiquidFuelsAuditsBatch(newestAudits, {
    maxReports,
    today: ctx.today,
    skipReportUrls: skipUrls,
    ...(options.rotateByDay !== undefined ? { rotateByDay: options.rotateByDay } : {}),
  });

  const extractText =
    options.extractText ??
    (async (bytes: Uint8Array, sourceUrl: string) => (await extractPdfText(bytes, sourceUrl)).text);

  const freshRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const entry of targets) {
    let pdfUrl = entry.pdfUrl;
    if (pdfUrl === null) {
      const pageRes = await streamBytes(ctx, entry.auditUrl, MAX_HTML_BYTES);
      if (!pageRes.ok) {
        if (pageRes.failure.kind === 'deferred') break;
        if (pageRes.failure.kind === 'refused') {
          refused.push(entry.auditUrl);
          break;
        }
        failed.push(entry.auditUrl);
        continue;
      }
      pdfUrl = extractPaAuditPdfLink(decoder.decode(pageRes.bytes), entry.auditUrl);
      if (pdfUrl === null) {
        options.onReportRead?.(entry.auditUrl);
        unreadLines.push(
          `PA liquid-fuels audit missing PDF link: ${entry.unitName} (${entry.county})`,
        );
        continue;
      }
    }

    if (skipUrls.has(pdfUrl)) {
      options.onReportRead?.(entry.auditUrl);
      continue;
    }

    const pdfRes = await streamBytes(ctx, pdfUrl, MAX_PDF_BYTES);
    if (!pdfRes.ok) {
      if (pdfRes.failure.kind === 'deferred') break;
      if (pdfRes.failure.kind === 'refused') {
        refused.push(pdfUrl);
        break;
      }
      failed.push(pdfUrl);
      continue;
    }

    documents += 1;
    options.onReportRead?.(entry.auditUrl);
    options.onReportRead?.(pdfUrl);
    let pdfText: string;
    try {
      pdfText = await extractText(pdfRes.bytes, pdfUrl);
    } catch {
      unreadLines.push(`PA liquid-fuels audit PDF unreadable: ${entry.unitName} (${entry.county})`);
      continue;
    }

    const parsed = parsePaLiquidFuelsAuditText(pdfText, {
      unitKind: entry.unitKind,
      fallbackAuditDate: entry.periodEndDate,
    });
    const built = paLiquidFuelsAuditRows({ ...entry, pdfUrl }, parsed, ctx.today);
    freshRows.push(...built.rows);
    droppedContact += built.droppedContact;
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergePaLiquidFuelsRows(options.priorRows, freshRows)
      : freshRows;

  if (mergedRows.length === 0 && refused.length > 0 && failed.length === 0) {
    return {
      kind: 'refused',
      directory,
      url: refused[0] ?? PA_AUDITOR_SITEMAP_INDEX_URL,
      status: 403,
    };
  }

  const cleaned = cleanRows(mergedRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      safeUnread.length,
    ),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
