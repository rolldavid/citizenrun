// Oklahoma small-town FY 2027 budget filings and press legal-notice budget certificate readers:
// - `ok-sai-town-budgets`: Oklahoma State Auditor and Inspector municipal FY 2027 budget filings
//   (`https://www.sai.ok.gov/audit-reports/?type=47&rpp=500&years=2027`, paginated `pg=1..3`).
// - `ok-opa-budget-notices`: Oklahoma Press Association public legal-notice budget publication
//   sheets (`http://opa.eclipping.org/opa/legals/`, weekly August-December search for
//   `"governing officers"` with `MM-DD-YYYY` date formatting and all 259 newspaper IDs).
//
// Strict extraction and privacy rules:
// - Reads ONLY typed/printed names (`/s/` lines above Chairman/Mayor/Member/Trustee, typed
//   governing-board/principal-officials tables, typed letterhead, or typed roll-call minutes).
// - NEVER reads handwritten signature-only certificate lines (returns zero rows if unsigned or
//   hand-signed only).
// - Stops strictly before `Attest` (the attesting clerk is staff, not a board trustee).
// - Excludes county commissions, school boards, attorneys, and non-municipal filings.
// - Strips all street addresses, PO boxes, phone numbers, and email addresses in memory before
//   emitting rows (`rowCarriesContact` guard).
// - Provides two-reading / two-paper OCR consensus corroboration (`corroborateOkScanBoardNames`)
//   so misread OCR single-letter errors are held until corroborated.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  isPdfBytes,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  readFailure,
  rowCarriesContact,
  selectRotatingSlice,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['ok-sai-town-budgets', 'ok-opa-budget-notices'] as const;

export const OK_SAI_BUDGET_INDEX_URL =
  'https://www.sai.ok.gov/audit-reports/?type=47&rpp=500&years=2027';

export const OK_OPA_LEGALS_URL = 'http://opa.eclipping.org/opa/legals/';

/** Total Oklahoma Press Association newspaper checkboxes required by the OPA legals form. */
export const OK_OPA_PAPER_COUNT = 259;

/** Statutory next Oklahoma municipal general election day ending FY 2027 town terms. */
export const OK_MUNICIPAL_ELECTION_TERM_END = '2027-04-06';

/**
 * Default nightly PDF budget for `ok-sai-town-budgets`, coordinated with
 * `DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS` (35) for a combined 60 reports/night on `www.sai.ok.gov`.
 */
export const DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS = 25;

export const OK_SAI_TOWN_BUDGETS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma State Auditor Municipal Budget Filings',
  publisher: 'Oklahoma State Auditor and Inspector',
  url: OK_SAI_BUDGET_INDEX_URL,
  hosts: ['www.sai.ok.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.sai.ok.gov/audit-reports/',
    sentence:
      'Public municipal budget filings published by the Oklahoma State Auditor and Inspector under the Oklahoma Open Records Act.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'seat', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads typed governing-board lists, typed roll-call minutes, and bound typed budget publication clippings from municipal FY 2027 filings while rejecting handwritten signature-only lines, stopping before Attest, and stripping all home addresses, phones, and emails.',
};

export const OK_OPA_BUDGET_NOTICES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OK',
  name: 'Oklahoma Press Association Budget Publication Notices',
  publisher: 'Oklahoma Press Association',
  url: 'https://opa.eclipping.org/opa/legals/',
  hosts: ['opa.eclipping.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://opa.eclipping.org/opa/legals/',
    sentence:
      'Public statutory budget publication notices required under 68 O.S. § 3002 and published in Oklahoma legal newspapers.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Searches Oklahoma Press Association public legal notices weekly from August through December for governing officers budget certificates, formatting dates as MM-DD-YYYY and sending all 259 newspaper IDs while stopping before Attest and stripping PII.',
};

const DEFAULT_MAX_BYTES = 12_000_000;

const OK_COUNTY_TYPO_FIXES: Readonly<Record<string, string>> = Object.freeze({
  pittsbuirg: 'Pittsburg',
  pottawatomie: 'Pottawatomie',
  okfuskee: 'Okfuskee',
});

export type OkSaiBudgetIndexEntry = {
  readonly county: string;
  readonly townName: string;
  readonly unitKind: 'city' | 'town';
  readonly fiscalYear: number;
  readonly pdfUrl: string;
};

/** Normalizes Oklahoma county spelling quirks found in State Auditor PDF filenames. */
export function normalizeOkCountyName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  const fixed = OK_COUNTY_TYPO_FIXES[cleaned.toLowerCase()];
  return fixed ?? cleaned;
}

/**
 * Parses one Oklahoma State Auditor municipal budget listing HTML page
 * (`?type=47&rpp=500&years=2027&pg=N`) into structured PDF entries, handling county typos
 * (e.g. `Pittsbuirg-`) and double-space filenames cleanly.
 */
export function parseOkSaiBudgetIndexHtml(
  html: string,
  baseUrl: string = OK_SAI_BUDGET_INDEX_URL,
): readonly OkSaiBudgetIndexEntry[] {
  const $ = load(html);
  const entries: OkSaiBudgetIndexEntry[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (!/\.pdf(?:$|[?#])/iu.test(href)) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).href;
    } catch {
      return;
    }
    if (seen.has(resolved)) return;

    const decodedPath = decodeURIComponent(new URL(resolved).pathname);
    const fileName = decodedPath.split('/').at(-1) ?? '';
    const match =
      /^(?<county>[A-Za-z.\s]+?)\s*-\s*(?<place>.+?),\s*(?<kind>Town|City)\s+of\s+FY(?<fy>\d{2,4})\s*\.pdf$/iu.exec(
        fileName.replace(/\s+/gu, ' ').trim(),
      );
    if (!match?.groups) return;

    const county = normalizeOkCountyName(match.groups['county'] ?? '');
    const rawPlace = words(match.groups['place'] ?? '');
    const kindWord = (match.groups['kind'] ?? 'Town').toLowerCase();
    const rawFy = Number(match.groups['fy'] ?? '27');
    const fiscalYear = rawFy < 100 ? 2000 + rawFy : rawFy;
    if (county === '' || rawPlace === '') return;

    const unitKind: 'city' | 'town' = kindWord === 'city' ? 'city' : 'town';
    const townName = /\b(?:town|city)$/iu.test(rawPlace) ? rawPlace : `${rawPlace} ${unitKind}`;

    seen.add(resolved);
    entries.push({
      county,
      townName,
      unitKind,
      fiscalYear,
      pdfUrl: resolved,
    });
  });

  return entries;
}

// --- OPA Public Legal Notices Form & Date Helpers -----------------------------------------------

/** Formats an ISO date (`YYYY-MM-DD`) into the `MM-DD-YYYY` format required by `opa.eclipping.org`. */
export function formatOpaSearchDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate.trim());
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    throw new Error(`Invalid ISO date for OPA search: ${isoDate}`);
  }
  return `${match[2]}-${match[3]}-${match[1]}`;
}

/** Extracts the inner search-form frame URL when `opa.eclipping.org/opa/legals/` returns an HTML frameset or iframe wrapper. */
export function extractOpaInnerFrameUrl(
  html: string,
  baseUrl: string = OK_OPA_LEGALS_URL,
): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('frame[src], iframe[src]').each((_idx, el) => {
    if (found !== null) return;
    const rawSrc = $(el).attr('src')?.trim() ?? '';
    if (rawSrc === '' || /^(?:about:|javascript:|data:)/iu.test(rawSrc)) return;
    try {
      const resolved = new URL(rawSrc, baseUrl);
      const baseHost = new URL(baseUrl).hostname.toLowerCase();
      if (
        (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
        (resolved.hostname.toLowerCase() === baseHost ||
          resolved.hostname.toLowerCase().endsWith('.eclipping.org'))
      ) {
        found = resolved.href;
      }
    } catch {
      return;
    }
  });
  return found;
}

/** Extracts all numeric newspaper IDs from the `opa.eclipping.org/opa/legals/` search form HTML. */
export function extractOpaPaperIds(formHtml: string): readonly string[] {
  const $ = load(formHtml);
  const ids: string[] = [];
  const seen = new Set<string>();
  $('input[name*="paper" i], select[name*="paper" i] option, input[name="pubs[]"]').each(
    (_idx, el) => {
      const value = $(el).attr('value')?.trim() ?? '';
      if (/^\d{1,6}$/u.test(value) && !seen.has(value)) {
        seen.add(value);
        ids.push(value);
      }
    },
  );
  return ids;
}

/**
 * Builds the `opa.eclipping.org/opa/legals/` search parameters for weekly August–December
 * budget-certificate queries (`"governing officers"`), formatting dates as `MM-DD-YYYY` and
 * including all newspaper IDs from the form (259 statewide papers).
 */
export function buildOpaLegalsSearchParams(input: {
  readonly query?: string;
  readonly fromIso: string;
  readonly toIso: string;
  readonly paperIds: readonly string[];
}): URLSearchParams {
  const params = new URLSearchParams();
  params.set('search', input.query ?? '"governing officers"');
  params.set('date_from', formatOpaSearchDate(input.fromIso));
  params.set('date_to', formatOpaSearchDate(input.toIso));
  for (const id of input.paperIds) {
    if (/^\d{1,6}$/u.test(id)) {
      params.append('papers[]', id);
    }
  }
  return params;
}

// --- Typed Board / Certificate / Roll-Call Parser -----------------------------------------------

const OK_PII_RESIDUAL_RE = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/giu,
  /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/gu,
  /\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s]+,?\s*OK\s*\d{5}(?:-\d{4})?)?/giu,
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Za-z'.-]+\s+){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Ct|Court|Pl|Place|Way|Hwy|Highway|Route|Rt|Box)\b\.?(?:,\s*[A-Za-z.\s]+,?\s*(?:OK|Oklahoma)\s*\d{5}(?:-\d{4})?)?/giu,
  /,\s*[A-Za-z.\s]+,\s*OK\s+\d{5}(?:-\d{4})?\b/giu,
] as const;

/** Strips home addresses, PO boxes, phones, and email addresses from one Oklahoma filing line. */
export function stripOkContactPii(raw: string): string {
  let text = raw;
  for (const re of OK_PII_RESIDUAL_RE) {
    text = text.replace(re, ' ');
  }
  return words(text)
    .replace(/(?:\s*[,;-]+\s*)+$/u, '')
    .trim();
}

const OK_NON_MUNICIPAL_RE =
  /\b(?:board\s+of\s+county\s+commissioners|county\s+excise\s+board|independent\s+school\s+district|dependent\s+school\s+district|board\s+of\s+education|district\s+attorney|sheriff['’]?s\s+sale|probate|foreclosure|quiet\s+title|estate\s+of)\b/iu;

const OK_ATTEST_STOP_RE =
  /\b(?:attest\s*:?|subscribed\s+and\s+sworn|notary\s+public|my\s+commission\s+expires|affidavit\s+of\s+publication|county\s+excise\s+board|approved\s+by\s+the\s+excise\s+board)\b/iu;

const OK_STAFF_ROLE_RE =
  /\b(?:town\s+clerk|city\s+clerk|clerk[-\s/]+treasurer|deputy\s+clerk|town\s+treasurer|city\s+treasurer|city\s+manager|town\s+administrator|attorney|legal\s+counsel|cpa\b|accountant|auditor|preparer|police\s+chief|fire\s+chief|superintendent|public\s+works|utility\s+clerk|guest|visitor|secretary\s+to\s+the\s+board)\b/iu;

const OK_VACANT_RE = /\b(?:vacant|vacancy|open\s+seat|unfilled|none|n\/a|tbd)\b/iu;

const OK_BOARD_ROLE_RE =
  /\b(mayor|vice\s+mayor|chairman\s+of\s+(?:the\s+)?board|chairperson|chairman|chairwoman|chair|president\s+of\s+(?:the\s+)?board|president|vice\s+president|council\s*member|councilman|councilwoman|councilperson|alderman|alderwoman|trustee|board\s+member|member)\b/iu;

export type OkExtractedBoardMember = {
  readonly holder: HolderName;
  readonly role: string;
  readonly seat: string | null;
  readonly method: 'typed_certificate' | 'typed_list' | 'typed_minutes';
};

export type OkBudgetParseResult = {
  readonly townName: string;
  readonly county: string | null;
  readonly members: readonly OkExtractedBoardMember[];
  readonly vacantSeats: number;
  readonly rejectedHandwrittenOnly: boolean;
  readonly excludedNonMunicipal: boolean;
};

function normalizeOkRole(rawRole: string | null): string {
  if (rawRole === null) return 'Trustee';
  const lower = words(rawRole).toLowerCase();
  if (/^vice\s+mayor/u.test(lower)) return 'Vice Mayor';
  if (/^mayor/u.test(lower)) return 'Mayor';
  if (/^chair/u.test(lower)) return 'Chair';
  if (/^vice\s+pres/u.test(lower)) return 'Vice President';
  if (/^pres/u.test(lower)) return 'President';
  if (/^council|^alder/u.test(lower)) return 'Councilmember';
  return 'Trustee';
}

function extractSeatLabel(raw: string): string | null {
  const match = /\b(Ward|Seat|District|Position|Pos\.?)\s*(?:No\.?\s*|#\s*)?(\d{1,2})\b/iu.exec(
    raw,
  );
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const kind = match[1].toLowerCase().startsWith('pos')
    ? 'Position'
    : `${match[1].charAt(0).toUpperCase()}${match[1].slice(1).toLowerCase()}`;
  return `${kind} ${match[2]}`;
}

function cleanCandidateSegment(raw: string): HolderName | null {
  const scrubbed = stripOkContactPii(raw)
    .replace(/^(?:\/s\/|s\/)\s*/iu, '')
    .replace(/\b(?:Ward|Seat|District|Position|Pos\.?)\s*(?:No\.?\s*|#\s*)?\d{1,2}\b/giu, ' ')
    .replace(
      /\b(?:Chairman\s+of\s+(?:the\s+)?Board|President\s+of\s+(?:the\s+)?Board|Vice\s+Mayor|Mayor|Chairperson|Chairman|Chairwoman|Chair|Vice\s+President|President|Council\s*member|Councilman|Councilwoman|Councilperson|Alderman|Alderwoman|Board\s+Member|Trustees?|Members?)\b/giu,
      ' ',
    )
    .replace(/\b(?:elected|appointed|incumbent|present|absent|yes|aye|nay)\b/giu, ' ')
    .replace(/^[:.,;\-–—\d.)\s]+|[:.,;\-–—\s]+$/gu, '')
    .trim();
  if (scrubbed === '' || OK_VACANT_RE.test(scrubbed) || OK_STAFF_ROLE_RE.test(scrubbed)) {
    return null;
  }
  // Reject signature-placeholder underscores or blank lines
  if (/_{2,}/u.test(scrubbed)) return null;
  return cleanHolder(scrubbed);
}

/**
 * Extracts typed governing-board members from an Oklahoma FY 2027 municipal budget filing or
 * published legal-notice budget certificate sheet.
 *
 * Enforces:
 * - Refuses county commissions, school districts, and non-municipal legal notices.
 * - Stops strictly before `Attest` (excluding town clerk signatures).
 * - Reads typed `/s/` certificate lines, typed governing-board/principal-officials tables,
 *   and typed roll-call minutes; refuses blank or handwritten signature-only certificates.
 * - Strips all personal home addresses, PO boxes, phone numbers, and emails in memory.
 */
export function parseOkBudgetFilingText(
  rawText: string,
  options: {
    readonly townName: string;
    readonly county?: string | null;
  },
): OkBudgetParseResult {
  const normalizedText = rawText.replace(/\r\n?/gu, '\n');

  if (OK_NON_MUNICIPAL_RE.test(normalizedText)) {
    return {
      townName: options.townName,
      county: options.county ?? null,
      members: [],
      vacantSeats: 0,
      rejectedHandwrittenOnly: false,
      excludedNonMunicipal: true,
    };
  }

  const members: OkExtractedBoardMember[] = [];
  const seen = new Set<string>();
  let vacantSeats = 0;

  const pushMember = (
    holder: HolderName | null,
    roleRaw: string | null,
    seat: string | null,
    method: OkExtractedBoardMember['method'],
  ): void => {
    if (holder === null) return;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    members.push({
      holder,
      role: normalizeOkRole(roleRaw),
      seat,
      method,
    });
  };

  // 1. Certificate of Governing Board (`CERTIFICATE - GOVERNING BOARD` with `/s/` typed lines)
  const certMatch =
    /\bCERTIFICATE\s*[-–—:]?\s*(?:OF\s+)?(?:THE\s+)?GOVERNING\s+(?:BOARD|BODY|OFFICERS?)\b/iu.exec(
      normalizedText,
    );
  let sawCertificate = false;
  if (certMatch !== null) {
    sawCertificate = true;
    const afterCert = normalizedText.slice(certMatch.index);
    const stopMatch = OK_ATTEST_STOP_RE.exec(afterCert);
    const certSection = stopMatch !== null ? afterCert.slice(0, stopMatch.index) : afterCert;
    const lines = certSection
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (!/(?:^|\s)(?:\/s\/|s\/)\s*/iu.test(line)) continue;
      const nextLine = lines[i + 1] ?? '';
      const combined = `${line} ${nextLine}`;
      if (OK_STAFF_ROLE_RE.test(line)) continue;
      const roleMatch = OK_BOARD_ROLE_RE.exec(line) ?? OK_BOARD_ROLE_RE.exec(nextLine);
      const seat = extractSeatLabel(combined);
      const holder = cleanCandidateSegment(line);
      pushMember(holder, roleMatch?.[1] ?? 'Trustee', seat, 'typed_certificate');
    }
  }

  // 2. Typed governing-board / principal officials / town board letterhead list
  if (members.length === 0) {
    const listStart =
      /\b(?:PRINCIPAL\s+OFFICIALS|GOVERNING\s+(?:BOARD|BODY|OFFICERS?)|TOWN\s+BOARD\s+OF\s+TRUSTEES|BOARD\s+OF\s+TRUSTEES|CITY\s+COUNCIL|ELECTED\s+OFFICIALS)\b/iu.exec(
        normalizedText,
      );
    if (listStart !== null) {
      const afterList = normalizedText.slice(listStart.index);
      const lines = afterList
        .split('\n')
        .map((l) => words(l))
        .filter((l) => l !== '')
        .slice(1, 35);

      for (const line of lines) {
        if (OK_ATTEST_STOP_RE.test(line)) break;
        if (
          /^(?:general\s+fund|budget\s+summary|estimated\s+revenues|appropriations|page\s+\d)/iu.test(
            line,
          )
        ) {
          break;
        }
        if (OK_STAFF_ROLE_RE.test(line)) continue;
        if (OK_VACANT_RE.test(line) && (OK_BOARD_ROLE_RE.test(line) || extractSeatLabel(line))) {
          vacantSeats += 1;
          continue;
        }
        const roleMatch = OK_BOARD_ROLE_RE.exec(line);
        const seat = extractSeatLabel(line);
        if (roleMatch === null && seat === null) continue;
        const holder = cleanCandidateSegment(line);
        pushMember(holder, roleMatch?.[1] ?? 'Trustee', seat, 'typed_list');
      }
    }
  }

  // 3. Typed board-meeting minutes roll call bound into the budget packet
  if (members.length === 0) {
    const rollMatch =
      /\b(?:roll\s+call|members?\s+present|trustees?\s+present|board\s+members?\s+present|present\s+were)\s*[:.-]?\s*([^\n]{8,400})/iu.exec(
        normalizedText,
      );
    if (rollMatch?.[1] !== undefined) {
      const segment = rollMatch[1].split(
        /\b(?:absent|also\s+present|staff|guests?|visitors?|clerk|attest)\b/iu,
      )[0];
      if (segment !== undefined) {
        const parts = segment.split(/[;,]+|\band\b/iu);
        for (const part of parts) {
          const trimmed = words(part);
          if (trimmed === '') continue;
          if (OK_STAFF_ROLE_RE.test(trimmed)) continue;
          if (OK_VACANT_RE.test(trimmed)) {
            vacantSeats += 1;
            continue;
          }
          const roleMatch = OK_BOARD_ROLE_RE.exec(trimmed);
          const seat = extractSeatLabel(trimmed);
          const holder = cleanCandidateSegment(trimmed);
          pushMember(holder, roleMatch?.[1] ?? 'Trustee', seat, 'typed_minutes');
        }
      }
    }
  }

  const rejectedHandwrittenOnly = sawCertificate && members.length === 0;
  return {
    townName: options.townName,
    county: options.county ?? null,
    members,
    vacantSeats,
    rejectedHandwrittenOnly,
    excludedNonMunicipal: false,
  };
}

/**
 * Enforces two-reading / two-paper agreement on OCR-extracted Oklahoma scan names:
 * only returns members whose normalized full name appears in at least `minAgreements` (default 2)
 * independent readings or papers, preventing single-letter OCR typos from landing uncorroborated.
 */
export function corroborateOkScanBoardNames(
  readings: readonly (readonly OkExtractedBoardMember[])[],
  minAgreements = 2,
): readonly OkExtractedBoardMember[] {
  const counts = new Map<string, { count: number; sample: OkExtractedBoardMember }>();
  for (const reading of readings) {
    const seenInReading = new Set<string>();
    for (const member of reading) {
      const key = member.holder.full.toLowerCase();
      if (seenInReading.has(key)) continue;
      seenInReading.add(key);
      const prev = counts.get(key);
      if (prev === undefined) {
        counts.set(key, { count: 1, sample: member });
      } else {
        prev.count += 1;
      }
    }
  }
  return [...counts.values()]
    .filter((item) => item.count >= minAgreements)
    .map((item) => item.sample);
}

/** Converts parsed Oklahoma town budget members into zero-PII `DirectoryRow` records. */
export function okBudgetMembersToDirectoryRows(input: {
  readonly directory: string;
  readonly parsed: OkBudgetParseResult;
  readonly unitKind: 'city' | 'town';
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
}): readonly DirectoryRow[] {
  const { directory, parsed, unitKind, sourceUrl, readOn, asOf = '2026' } = input;
  const bodyName = unitKind === 'city' ? 'City Council' : 'Board of Trustees';
  const rows: DirectoryRow[] = [];

  for (const member of parsed.members) {
    const officeTitle =
      member.role === 'Mayor' || member.role === 'Vice Mayor'
        ? member.role
        : unitKind === 'city'
          ? 'City Council'
          : 'Board of Trustees';
    const seatNote = member.seat !== null ? ` (${member.seat})` : '';
    const quote = `${parsed.townName} | ${officeTitle} | ${member.holder.full}${seatNote}`;
    const row = directoryRow({
      directory,
      unit: {
        state: 'OK',
        name: parsed.townName,
        kind: unitKind,
        county: parsed.county,
      },
      officeTitle,
      bodyName,
      seat: member.seat,
      holder: member.holder,
      role: member.role,
      termEnd: OK_MUNICIPAL_ELECTION_TERM_END,
      selection: 'elected',
      sourceUrl,
      quote,
      readOn,
      asOf,
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }
  return rows;
}

function pagesToPlainText(pages: readonly (readonly PdfLine[])[]): string {
  return pages
    .map((page) => page.map((line) => words(line.map((item) => item.str).join(' '))).join('\n'))
    .join('\n');
}

/** Optional OCR callback for image-only scanned Oklahoma PDFs; returns 2 independent readings for consensus. */
export type OkPdfOcrHook = (
  bytes: Buffer,
  meta: { readonly url: string; readonly townName: string },
) => Promise<readonly string[] | string | null>;

/**
 * Extracts parsed board members from an Oklahoma municipal budget PDF byte buffer.
 * Uses the PDF text layer first; when the PDF is a scan lacking an embedded text layer, invokes
 * `ocrPdf` and enforces two-reading consensus (`corroborateOkScanBoardNames`) before emitting
 * any scanned member names.
 */
export async function parseOkBudgetPdfBytesWithOcrFallback(
  bytes: Buffer,
  meta: {
    readonly url: string;
    readonly townName: string;
    readonly county?: string | null;
  },
  ocrPdf?: OkPdfOcrHook,
): Promise<OkBudgetParseResult> {
  let text = '';
  try {
    const pages = await pdfPageLines(bytes);
    text = pagesToPlainText(pages);
  } catch {
    text = '';
  }

  if (text.replace(/\s+/gu, '').length >= 20) {
    return parseOkBudgetFilingText(text, {
      townName: meta.townName,
      county: meta.county ?? null,
    });
  }

  if (ocrPdf === undefined) {
    return {
      townName: meta.townName,
      county: meta.county ?? null,
      members: [],
      vacantSeats: 0,
      rejectedHandwrittenOnly: false,
      excludedNonMunicipal: false,
    };
  }

  const rawOcr = await ocrPdf(bytes, { url: meta.url, townName: meta.townName });
  if (rawOcr === null) {
    return {
      townName: meta.townName,
      county: meta.county ?? null,
      members: [],
      vacantSeats: 0,
      rejectedHandwrittenOnly: false,
      excludedNonMunicipal: false,
    };
  }

  const readings = typeof rawOcr === 'string' ? [rawOcr] : rawOcr;
  if (readings.length < 2) {
    // Two independent OCR readings are required so single-letter OCR typos never land uncorroborated.
    return {
      townName: meta.townName,
      county: meta.county ?? null,
      members: [],
      vacantSeats: 0,
      rejectedHandwrittenOnly: false,
      excludedNonMunicipal: false,
    };
  }

  const parsedReadings = readings.map((reading) =>
    parseOkBudgetFilingText(reading, {
      townName: meta.townName,
      county: meta.county ?? null,
    }),
  );
  if (parsedReadings.some((r) => r.excludedNonMunicipal)) {
    return {
      townName: meta.townName,
      county: meta.county ?? null,
      members: [],
      vacantSeats: 0,
      rejectedHandwrittenOnly: false,
      excludedNonMunicipal: true,
    };
  }
  const corroborated = corroborateOkScanBoardNames(
    parsedReadings.map((r) => r.members),
    2,
  );
  return {
    townName: meta.townName,
    county: meta.county ?? null,
    members: corroborated,
    vacantSeats: Math.min(...parsedReadings.map((r) => r.vacantSeats)),
    rejectedHandwrittenOnly: parsedReadings.every((r) => r.rejectedHandwrittenOnly),
    excludedNonMunicipal: false,
  };
}

export type OkSaiTownBudgetMergeRow =
  | {
      readonly unit: { readonly name: string; readonly county: string | null };
      readonly sourceUrl: string;
    }
  | {
      readonly unit_name: string;
      readonly unit_county?: string | null | undefined;
      readonly source_url: string;
    };

function okSaiTownRowKey(row: OkSaiTownBudgetMergeRow): string {
  const name = 'unit' in row ? row.unit.name : row.unit_name;
  const county = ('unit' in row ? row.unit.county : row.unit_county) ?? '';
  return `${words(name).toLowerCase()}|${words(county).toLowerCase()}`;
}

function okSaiTownRowUrl(row: OkSaiTownBudgetMergeRow): string {
  return 'sourceUrl' in row ? row.sourceUrl : row.source_url;
}

/**
 * Merges freshly read Oklahoma SAI municipal budget rows with previously stored rows: replaces
 * only towns updated in `freshRows` (by town+county key or PDF URL) and preserves all stored rows
 * for skipped or unvisited towns.
 */
export function mergeOkSaiTownBudgetRows<T extends OkSaiTownBudgetMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
): T[] {
  const replacedTowns = new Set<string>();
  const replacedUrls = new Set<string>();
  for (const row of freshRows) {
    replacedTowns.add(okSaiTownRowKey(row));
    replacedUrls.add(okSaiTownRowUrl(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replacedTowns.has(okSaiTownRowKey(row)) || replacedUrls.has(okSaiTownRowUrl(row))) {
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
 * Filters out budget PDF URLs already read in stored state and selects a deterministic daily
 * rotating slice of up to `maxReports` unread FY 2027 municipal budget PDFs.
 */
export function selectOkSaiTownBudgetsBatch(
  entries: readonly OkSaiBudgetIndexEntry[],
  options: {
    readonly maxReports?: number;
    readonly today: string;
    readonly skipReportUrls?: ReadonlySet<string>;
    readonly rotateByDay?: boolean;
  },
): {
  readonly batch: readonly OkSaiBudgetIndexEntry[];
  readonly skippedCount: number;
  readonly unreadCount: number;
} {
  const skip = options.skipReportUrls;
  const unread =
    skip !== undefined && skip.size > 0
      ? entries.filter((entry) => !skip.has(entry.pdfUrl))
      : entries;
  const skippedCount = entries.length - unread.length;
  const limit = options.maxReports ?? DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS;
  const batch =
    options.rotateByDay === false
      ? unread.slice(0, Math.max(0, limit))
      : selectRotatingSlice(unread, limit, options.today);
  return { batch, skippedCount, unreadCount: unread.length };
}

export type ReadOkSaiTownBudgetsOptions = {
  /** Maximum paginated index pages (`pg=1..N`) to walk; defaults to 3. */
  readonly maxIndexPages?: number;
  /** Maximum unread budget PDFs to download in one run; defaults to 25. */
  readonly maxReports?: number;
  /** Report PDF URLs already read in stored state; skipped without re-downloading. */
  readonly skipReportUrls?: ReadonlySet<string>;
  /** Optional previously retained rows to carry forward and merge with newly read reports. */
  readonly priorRows?: readonly DirectoryRow[];
  /** When true (default), rotates unread reports deterministically across UTC days. */
  readonly rotateByDay?: boolean;
  /** Called after each PDF is fetched cleanly so callers can record already-read report URLs. */
  readonly onReportRead?: (pdfUrl: string) => void;
  /** Optional allowlist of lowercase town names to read (e.g. towns lacking any other roster). */
  readonly targetTowns?: ReadonlySet<string>;
  /** Optional two-reading OCR fallback for scanned budget PDFs lacking a text layer. */
  readonly ocrPdf?: OkPdfOcrHook;
};

/** Networked reader for `ok-sai-town-budgets` (Oklahoma State Auditor FY 2027 budget filings). */
export async function readOkSaiTownBudgets(
  ctx: RunContext,
  options: ReadOkSaiTownBudgetsOptions = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const maxIndexPages = options.maxIndexPages ?? 3;
  const freshRows: DirectoryRow[] = [];
  let documents = 0;

  const entries: OkSaiBudgetIndexEntry[] = [];
  const seenUrls = new Set<string>();

  for (let pg = 1; pg <= maxIndexPages; pg += 1) {
    const pageUrl = `${OK_SAI_BUDGET_INDEX_URL}&pg=${String(pg)}`;
    const indexRes = await streamTransient(ctx, pageUrl, 'OK', DEFAULT_MAX_BYTES);
    if (indexRes.kind !== 'ok') {
      if (pg === 1) return readFailure(OK_SAI_TOWN_BUDGETS.key, indexRes);
      break;
    }
    documents += 1;
    const pageEntries = parseOkSaiBudgetIndexHtml(indexRes.bytes.toString('utf8'), pageUrl);
    if (pageEntries.length === 0) break;
    for (const item of pageEntries) {
      if (seenUrls.has(item.pdfUrl)) continue;
      if (
        options.targetTowns !== undefined &&
        !options.targetTowns.has(item.townName.toLowerCase())
      ) {
        continue;
      }
      seenUrls.add(item.pdfUrl);
      entries.push(item);
    }
  }

  const skipUrls = new Set<string>(options.skipReportUrls ?? []);
  for (const row of options.priorRows ?? []) {
    skipUrls.add(row.sourceUrl);
  }
  const { batch, skippedCount } = selectOkSaiTownBudgetsBatch(entries, {
    ...(options.maxReports !== undefined ? { maxReports: options.maxReports } : {}),
    today: readOn,
    skipReportUrls: skipUrls,
    ...(options.rotateByDay !== undefined ? { rotateByDay: options.rotateByDay } : {}),
  });

  const refused: string[] = [];
  const failed: string[] = [];

  for (const entry of batch) {
    const pdfRes = await streamTransient(ctx, entry.pdfUrl, 'OK', DEFAULT_MAX_BYTES);
    if (pdfRes.kind === 'deferred') break;
    if (pdfRes.kind === 'refused') {
      refused.push(pdfRes.url);
      break;
    }
    if (pdfRes.kind !== 'ok') {
      failed.push(entry.pdfUrl);
      continue;
    }
    documents += 1;
    if (!isPdfBytes(pdfRes.bytes)) continue;
    options.onReportRead?.(entry.pdfUrl);

    const parsed = await parseOkBudgetPdfBytesWithOcrFallback(
      pdfRes.bytes,
      {
        url: entry.pdfUrl,
        townName: entry.townName,
        county: entry.county,
      },
      options.ocrPdf,
    );
    if (parsed.members.length === 0) continue;

    freshRows.push(
      ...okBudgetMembersToDirectoryRows({
        directory: OK_SAI_TOWN_BUDGETS.key,
        parsed,
        unitKind: entry.unitKind,
        sourceUrl: entry.pdfUrl,
        readOn,
        asOf: String(entry.fiscalYear - 1),
      }),
    );
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeOkSaiTownBudgetRows(options.priorRows, freshRows)
      : freshRows;
  if (mergedRows.length === 0 && refused.length > 0 && failed.length === 0) {
    return {
      kind: 'refused',
      directory: OK_SAI_TOWN_BUDGETS.key,
      url: refused[0] ?? OK_SAI_BUDGET_INDEX_URL,
      status: 403,
    };
  }
  const cleaned = cleanRows(mergedRows);
  const partialOrSkipped =
    entries.length > 0 && (skippedCount > 0 || batch.length < entries.length);
  if (cleaned.rows.length === 0 && !partialOrSkipped) {
    return {
      kind: 'format',
      directory: OK_SAI_TOWN_BUDGETS.key,
      url: OK_SAI_BUDGET_INDEX_URL,
    };
  }

  return {
    kind: 'ok',
    directory: OK_SAI_TOWN_BUDGETS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

export type OpaNoticeSheetInput = {
  readonly townName: string;
  readonly county?: string | null;
  readonly unitKind?: 'city' | 'town';
  readonly publishedDate: string;
  readonly sourceUrl: string;
  readonly text: string;
};

/**
 * Parses one Oklahoma Press Association budget publication sheet (`CERTIFICATE - GOVERNING BOARD`)
 * into zero-PII `DirectoryRow` records under `ok-opa-budget-notices`.
 */
export function parseOkOpaBudgetSheet(
  sheet: OpaNoticeSheetInput,
  readOn: string,
): readonly DirectoryRow[] {
  const parsed = parseOkBudgetFilingText(sheet.text, {
    townName: sheet.townName,
    county: sheet.county ?? null,
  });
  if (parsed.members.length === 0) return [];
  return okBudgetMembersToDirectoryRows({
    directory: OK_OPA_BUDGET_NOTICES.key,
    parsed,
    unitKind: sheet.unitKind ?? 'town',
    sourceUrl: sheet.sourceUrl,
    readOn,
    asOf: sheet.publishedDate,
  });
}

/**
 * Extracts budget-certificate PDF links and metadata from an `opa.eclipping.org/opa/legals/`
 * search results HTML page.
 */
export function parseOpaLegalsSearchResultsHtml(
  html: string,
  baseUrl: string = OK_OPA_LEGALS_URL,
): readonly { readonly url: string; readonly title: string; readonly dateIso: string | null }[] {
  const $ = load(html);
  const results: { url: string; title: string; dateIso: string | null }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (!/\.pdf(?:$|[?#])/iu.test(href)) return;
    let url: string;
    try {
      url = new URL(href, baseUrl).href;
    } catch {
      return;
    }
    if (seen.has(url)) return;
    seen.add(url);
    const title = words($(el).text()) || words($(el).closest('tr, li, div').text());
    const dateMatch =
      /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(url) ??
      /\b(0?\d|1[0-2])\/(\d{2})\/(20\d{2})\b/u.exec(title);
    let dateIso: string | null = null;
    if (dateMatch !== null) {
      if (dateMatch[1]?.length === 4 && dateMatch[2] !== undefined && dateMatch[3] !== undefined) {
        dateIso = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
      } else if (
        dateMatch[3]?.length === 4 &&
        dateMatch[1] !== undefined &&
        dateMatch[2] !== undefined
      ) {
        dateIso = `${dateMatch[3]}-${dateMatch[1].padStart(2, '0')}-${dateMatch[2].padStart(2, '0')}`;
      }
    }
    results.push({ url, title, dateIso });
  });

  return results;
}

/** Infers the Oklahoma municipality name and kind from a published budget sheet text. */
export function inferOkTownFromBudgetSheetText(
  text: string,
): { readonly townName: string; readonly unitKind: 'city' | 'town' } | null {
  const match =
    /\b(Town|City)\s+of\s+([A-Z][A-Za-z.\s'-]{1,35}?)(?:\s*,|\s+Oklahoma|\s+OK|\s+Budget|\s+FY|\n)/iu.exec(
      text.slice(0, 1500),
    );
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const kindWord = match[1].toLowerCase() === 'city' ? 'city' : 'town';
  const place = words(match[2]);
  if (place === '' || /\bcounty\b/iu.test(place)) return null;
  return {
    townName: `${place} ${kindWord}`,
    unitKind: kindWord,
  };
}

/**
 * Networked reader for `ok-opa-budget-notices` (Oklahoma Press Association public legal notices).
 * Follows any inner `<frame>` / `<iframe>` inside `opa.eclipping.org/opa/legals/`, loads the
 * search form to extract all 259 newspaper IDs, queries `"governing officers"` for the
 * August–December municipal budget publication window, and parses typed budget certificate sheets
 * (with optional two-reading OCR fallback for image-only scans).
 */
export async function readOkOpaBudgetNotices(
  ctx: RunContext,
  options: {
    readonly fromIso?: string;
    readonly toIso?: string;
    readonly ocrPdf?: OkPdfOcrHook;
  } = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const year = readOn.slice(0, 4);
  const fromIso = options.fromIso ?? `${year}-08-01`;
  const toIso = options.toIso ?? `${year}-12-28`;

  const formRes = await streamTransient(ctx, OK_OPA_LEGALS_URL, 'OK', DEFAULT_MAX_BYTES);
  if (formRes.kind !== 'ok') return readFailure(OK_OPA_BUDGET_NOTICES.key, formRes);

  let documents = 1;
  let formBaseUrl = formRes.finalUrl || OK_OPA_LEGALS_URL;
  let formHtml = formRes.bytes.toString('utf8');
  let paperIds = extractOpaPaperIds(formHtml);

  // `opa.eclipping.org/opa/legals/` serves an outer frameset wrapper whose real search form lives
  // inside the inner frame; follow that frame URL when the outer page holds no newspaper inputs.
  if (paperIds.length === 0) {
    const innerUrl = extractOpaInnerFrameUrl(formHtml, formBaseUrl);
    if (innerUrl !== null) {
      const innerRes = await streamTransient(ctx, innerUrl, 'OK', DEFAULT_MAX_BYTES);
      if (innerRes.kind === 'ok') {
        documents += 1;
        formBaseUrl = innerRes.finalUrl || innerUrl;
        formHtml = innerRes.bytes.toString('utf8');
        paperIds = extractOpaPaperIds(formHtml);
      }
    }
  }

  const params = buildOpaLegalsSearchParams({
    query: '"governing officers"',
    fromIso,
    toIso,
    paperIds,
  });
  const searchBase = formBaseUrl.split('?')[0] ?? formBaseUrl;
  const searchUrl = `${searchBase}?${params.toString()}`;
  const searchRes = await streamTransient(ctx, searchUrl, 'OK', DEFAULT_MAX_BYTES);
  if (searchRes.kind !== 'ok') return readFailure(OK_OPA_BUDGET_NOTICES.key, searchRes);
  documents += 1;

  const hits = parseOpaLegalsSearchResultsHtml(searchRes.bytes.toString('utf8'), searchBase);
  const rows: DirectoryRow[] = [];

  for (const hit of hits) {
    const pdfRes = await streamTransient(ctx, hit.url, 'OK', DEFAULT_MAX_BYTES);
    if (pdfRes.kind !== 'ok') continue;
    documents += 1;
    if (!isPdfBytes(pdfRes.bytes)) continue;

    let text = '';
    try {
      const pages = await pdfPageLines(pdfRes.bytes);
      text = pagesToPlainText(pages);
    } catch {
      text = '';
    }

    if (text.replace(/\s+/gu, '').length >= 20) {
      const inferred = inferOkTownFromBudgetSheetText(text);
      if (inferred === null) continue;

      rows.push(
        ...parseOkOpaBudgetSheet(
          {
            townName: inferred.townName,
            unitKind: inferred.unitKind,
            publishedDate: hit.dateIso ?? toIso,
            sourceUrl: hit.url,
            text,
          },
          readOn,
        ),
      );
      continue;
    }

    if (options.ocrPdf !== undefined) {
      const rawOcr = await options.ocrPdf(pdfRes.bytes, { url: hit.url, townName: hit.title });
      const readings = rawOcr === null ? [] : typeof rawOcr === 'string' ? [rawOcr] : [...rawOcr];
      if (readings.length >= 2) {
        const inferred = inferOkTownFromBudgetSheetText(readings[0] ?? '');
        if (inferred === null) continue;
        const parsed = await parseOkBudgetPdfBytesWithOcrFallback(
          pdfRes.bytes,
          { url: hit.url, townName: inferred.townName, county: null },
          () => Promise.resolve(readings),
        );
        if (parsed.members.length > 0) {
          rows.push(
            ...okBudgetMembersToDirectoryRows({
              directory: OK_OPA_BUDGET_NOTICES.key,
              parsed,
              unitKind: inferred.unitKind,
              sourceUrl: hit.url,
              readOn,
              asOf: hit.dateIso ?? toIso,
            }),
          );
        }
      }
    }
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) {
    return {
      kind: 'format',
      directory: OK_OPA_BUDGET_NOTICES.key,
      url: OK_OPA_LEGALS_URL,
    };
  }

  return {
    kind: 'ok',
    directory: OK_OPA_BUDGET_NOTICES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
