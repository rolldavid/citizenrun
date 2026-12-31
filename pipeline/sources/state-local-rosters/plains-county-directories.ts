// Reusable North Dakota, South Dakota, and Kansas county township, municipal, and school board
// directory reader driven by `data/county-local-directories.yaml` (`shape: 'plains_county_book'`).
//
// Design & safety invariants:
// - All HTML, PDF, XLSX, XLS, and DOC documents are streamed transiently in memory
//   (`transientStream: true`). Mailing addresses, PO boxes, phone numbers, and emails are
//   discarded at parse time and every emitted row is checked against `rowCarriesContact`.
// - Proven-freshness gate: a list with no proven freshness day (neither a verified `edition_date`
//   nor an explicit document/term date) refuses to emit any holder names. A stale CMS header date
//   never overrides a verified `edition_date` (e.g., Williams County ND's CMS says 2020 while the
//   live page holds 18 of 20 June 2026 winners).
// - Combined `Clerk-Treasurer` / `Clerk/Treasurer` rows in North Dakota and South Dakota townships
//   populate both the `Clerk` and `Treasurer` offices when the township prints no separate Clerk
//   or Treasurer, preserving the printed combined title in the evidence quote.
// - Township board-size guard: standard ND/SD townships allow at most 3 supervisors; verified
//   5-supervisor ND townships (N.D.C.C. § 58-04-02.1) allow 5; boards printing 4 supervisors or
//   exceeding their verified limit are held back without guessing.
// - Kansas township clerk handover guard (K.S.A. 80-104): clerks elected in November 2026 take
//   office on 2027-01-11 (prior terms end 2027-01-10), while trustees and treasurers elected in
//   2024 serve through January 2029. Pre-handover editions hold clerk rows on/after 2027-01-11;
//   early winner sheets (such as Chase County's 2026-2030 clerk column) hold clerks before
//   2027-01-11.
// - Dakota annual township meeting handover guard: SD townships meet on the first Tuesday in March
//   (2027-03-02, SDCL Title 8) and ND townships meet on the third Tuesday in March (2027-03-16,
//   N.D.C.C. ch. 58-04 & 58-05). Pre-March-2026 editions without per-officer term ends omit
//   even-year/annual clerk and treasurer posts whose election was missed while retaining active
//   supervisors with their printed edition date.
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { extractDocText, extractXlsWorkbook } from '../../crawlers/text-legacy-office.ts';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import {
  isTermCurrentForElection,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  extractEmbeddedDocumentDate,
  formatUndatedProvenanceNote,
} from './county-directory-block-readers.ts';
import {
  extractKsFranklinCityLinks,
  MIDWEST_PLAINS_EXPLICIT_TERM_DIRS,
  parseKsFranklinCityPageHtml,
  parseMidwestPlainsHtml,
  parseMidwestPlainsPdf,
} from './midwest-plains-directories.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

/** Statutory Kansas township clerk handover date after the November 2026 election (K.S.A. 80-104). */
export const KS_CLERK_HANDOVER_DATE = '2027-01-11';
/** Final day of the prior Kansas township clerk term (2023-2027). */
export const KS_CLERK_PRIOR_TERM_END = '2027-01-10';
/** Statutory term-end month for Kansas township trustees and treasurers elected in November 2024. */
export const KS_TRUSTEE_TREASURER_TERM_END = '2029-01';
/** Statutory term-end month for Kansas township clerks elected in November 2026. */
export const KS_CLERK_NEW_TERM_END = '2031-01';

/** North Dakota 2026 annual township meeting date (3rd Tuesday in March, N.D.C.C. § 58-04-01). */
export const ND_MARCH_2026_MEETING = '2026-03-17';
/** North Dakota 2027 annual township meeting date (3rd Tuesday in March, N.D.C.C. § 58-04-01). */
export const ND_MARCH_2027_MEETING = '2027-03-16';
/** North Dakota 2028 annual township meeting date (3rd Tuesday in March, N.D.C.C. § 58-04-01). */
export const ND_MARCH_2028_MEETING = '2028-03-21';
/** South Dakota 2026 annual township meeting date (1st Tuesday in March, SDCL § 8-3-1). */
export const SD_MARCH_2026_MEETING = '2026-03-03';
/** South Dakota 2027 annual township meeting date (1st Tuesday in March, SDCL § 8-3-1). */
export const SD_MARCH_2027_MEETING = '2027-03-02';

/**
 * Verified North Dakota five-supervisor townships (N.D.C.C. § 58-04-02.1), keyed by
 * `county.toLowerCase() + '|' + township.toLowerCase()`. Only townships verified on official
 * county directories as electing five supervisors are listed here; four-supervisor prints stay
 * held back pending secondary verification.
 */
export const ND_FIVE_SUPERVISOR_TOWNSHIPS: ReadonlySet<string> = new Set([
  'bottineau|roland',
  'bottineau|tacoma',
  'burleigh|harriet-lein',
  'steele|easton',
  'williams|missouri ridge',
  'williams|pherrin',
  'williams|rainbow',
  'williams|stony creek',
]);

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|pending|to\s+be\s+determined|no\s+one|not\s+filled|dissolved|unorganized|appointed|county|tax\s+director|same|ditto)$/iu;

const NON_PERSON_RE =
  /\b(?:county|township|twp\.?|city\s+of|village\s+of|tax\s+director|tax\s+equaliz|courthouse|assessor|auditor|commissioner|board|council|district|school|department|office|authority|llc|inc\.?|corp\.?|company|association|bank|church|fire\s+dept|cemetery|library|road\s+dept|operator|superintendent|business\s+manager|zoning|weed|building\s+inspections|emergency\s+contact|additional\s+workers|meeting\s+location)\b/iu;

const MONTHS_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Ten Dakota township lists whose editions predate the March 2026 annual town meetings. Kept dark
 * until an edition dated after the March 2027 annual township meeting arrives.
 */
export const DAKOTA_PRE_MARCH_2026_HELD_DIRECTORIES: ReadonlySet<string> = new Set([
  'nd-foster-townships-directory',
  'nd-burleigh-townships-directory',
  'nd-lamoure-townships-directory',
  'nd-bottineau-townships-directory',
  'sd-codington-townships-directory',
  'sd-brule-townships-directory',
  'sd-brown-townships-directory',
  'sd-moody-townships-directory',
  'sd-clay-townships-directory',
  'sd-grant-townships-directory',
]);

export type PlainsFreshnessStatus =
  | {
      readonly ok: true;
      readonly editionDate: string | null;
      readonly proofSource: 'config' | 'document' | 'undated';
      readonly undated: boolean;
    }
  | { readonly ok: false; readonly reason: 'unproven_freshness' | 'stale_edition' };

/**
 * Unified freshness rule for plains county directories:
 * 1. Use configured `edition_date` when verified (never overridden by a stale CMS meta date such
 *    as Williams County ND's 2020 header).
 * 2. Otherwise use the embedded file date (PDF metadata or HTML modified date, e.g. Kingsbury SD
 *    `2026-08-11`; dynamic site clock dates like Davison SD are ignored).
 * 3. Otherwise allow an undated page (`editionDate: null`, `undated: true`) ONLY when no election
 *    was held since the last known page change and no turnover handover date has passed.
 */
export function resolvePlainsFreshness(input: {
  readonly entry: Pick<CountyLocalDirectoryEntry, 'edition_date' | 'last_election_date'> & {
    readonly turnover_hold_on?: string | null;
  };
  readonly documentDate?: string | null;
  readonly lastPageChangeDate?: string | null;
  readonly readOn?: string;
  readonly hasExplicitRowTermEnds?: boolean;
}): PlainsFreshnessStatus {
  const configured =
    input.entry.edition_date !== null && input.entry.edition_date.trim() !== ''
      ? input.entry.edition_date.trim()
      : null;
  const embedded =
    input.documentDate !== undefined &&
    input.documentDate !== null &&
    input.documentDate.trim() !== ''
      ? input.documentDate.trim()
      : null;
  const editionDate = configured ?? embedded;
  const lastElection = input.entry.last_election_date;

  if (editionDate === null) {
    const lastChange =
      input.lastPageChangeDate !== undefined &&
      input.lastPageChangeDate !== null &&
      input.lastPageChangeDate.trim() !== ''
        ? normalizePartialDateStart(input.lastPageChangeDate)
        : null;
    if (lastElection !== null && lastChange !== null && lastChange < lastElection) {
      return { ok: false, reason: 'stale_edition' };
    }
    const turnoverHoldOn = input.entry.turnover_hold_on ?? null;
    if (
      turnoverHoldOn !== null &&
      input.readOn !== undefined &&
      input.readOn >= turnoverHoldOn &&
      !input.hasExplicitRowTermEnds
    ) {
      return { ok: false, reason: 'unproven_freshness' };
    }
    return { ok: true, editionDate: null, proofSource: 'undated', undated: true };
  }

  const proofSource: 'config' | 'document' = configured !== null ? 'config' : 'document';
  if (lastElection !== null && !input.hasExplicitRowTermEnds) {
    const editionComparable = normalizePartialDateStart(editionDate);
    if (editionComparable !== null && editionComparable < lastElection) {
      return { ok: false, reason: 'stale_edition' };
    }
  }
  return { ok: true, editionDate, proofSource, undated: false };
}

function normalizePartialDateStart(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/u.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/u.test(trimmed)) return `${trimmed}-01-01`;
  return null;
}

/**
 * True when a Kansas township clerk row must be held on `readOn`:
 * - Pre-handover edition (`editionDate < '2027-01-11'`) and `readOn >= '2027-01-11'` without a
 *   post-2027 term end -> held until a post-handover edition is published.
 * - Incoming 2027-2031 winner row (`termStart >= '2027-01-11'`) read before `'2027-01-11'` ->
 *   held so winners of November 2026 are not seated early.
 */
export function isHeldByKsClerkTurnover(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
}): boolean {
  if (input.state !== 'KS' || input.unitKind !== 'township') return false;
  if (input.officeTitle.toLowerCase() !== 'clerk') return false;
  if (input.termStart !== null && input.termStart !== undefined && input.termStart > input.readOn) {
    return true;
  }
  if (input.readOn < KS_CLERK_HANDOVER_DATE) return false;
  const endYear = input.termEnd ? Number(input.termEnd.slice(0, 4)) : NaN;
  if (Number.isFinite(endYear) && endYear >= 2028) return false;
  const ed = input.editionDate ? normalizePartialDateStart(input.editionDate) : null;
  if (ed !== null && ed >= KS_CLERK_HANDOVER_DATE) return false;
  return true;
}

/**
 * True when an office title is a North Dakota biennial even-year township office whose two-year
 * term runs from March of an even year to March of the next even year (N.D.C.C. §§ 58-05-02,
 * 58-05-04: township clerk, treasurer, combined clerk-treasurer, and elected assessor).
 */
export function isNdBiennialTownshipOffice(officeTitle: string): boolean {
  const lower = officeTitle.trim().toLowerCase();
  return (
    lower === 'clerk' ||
    lower === 'treasurer' ||
    lower === 'clerk-treasurer' ||
    lower === 'assessor' ||
    lower === 'township assessor'
  );
}

/** True when an office title is a North Dakota township supervisor seat (3-year staggered terms). */
export function isNdSupervisorTownshipOffice(officeTitle: string): boolean {
  const lower = officeTitle.trim().toLowerCase();
  return (
    lower === 'supervisor' ||
    lower === 'township supervisor' ||
    lower === 'chairman' ||
    lower === 'chair'
  );
}

/**
 * True when an undated North Dakota township supervisor row from a post-March-2026 edition
 * (`2026-03-17 <= editionDate < 2027-03-16`) is read on/after the March 2027 annual meeting
 * (`2027-03-16`) and before the March 2028 annual meeting (`2028-03-21`): because one of three
 * supervisors stands each year (N.D.C.C. § 58-05-02) and the list does not print which seat is up,
 * the row is kept and marked as last known (term ended at the 2027 meeting) rather than emptied.
 */
export function isNdSupervisorLastKnown(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly termEnd?: string | null;
}): boolean {
  if (
    input.state !== 'ND' ||
    input.unitKind !== 'township' ||
    !isNdSupervisorTownshipOffice(input.officeTitle)
  ) {
    return false;
  }
  if (input.readOn < ND_MARCH_2027_MEETING || input.readOn >= ND_MARCH_2028_MEETING) {
    return false;
  }
  if (input.termEnd !== null && input.termEnd !== undefined && input.termEnd.trim() !== '') {
    return false;
  }
  const ed = input.editionDate ? normalizePartialDateStart(input.editionDate) : null;
  return ed !== null && ed >= ND_MARCH_2026_MEETING && ed < ND_MARCH_2027_MEETING;
}

/**
 * True when a North Dakota or South Dakota township row must be held because the edition predates
 * the relevant March annual township meeting:
 * - Supports per-township `localMeetingDate` / `lastAnnualMeetingDate` (e.g., Burleigh County
 *   neighbors holding annual meetings on March 10, March 17, and March 18) instead of assuming a
 *   single statewide date when local notice dates are known.
 * - Preserves continuing officers whose explicit per-role `termEnd` extends past the meeting date
 *   (e.g., odd-year 2025–2027 Clerk vs even-year 2026–2028 Treasurer, or 3-year staggered
 *   Supervisors) so turnover only affects the seat actually due.
 * - South Dakota keeps its yearly hold at the first Tuesday in March (`2027-03-02`, SDCL Title 8).
 * - North Dakota clerks, treasurers, and elected assessors serve two-year terms from even year to
 *   even year (N.D.C.C. §§ 58-05-02, 58-05-04): post-March-2026 editions are NOT emptied on
 *   `2027-03-16` unless an explicit odd-year `termEnd` expires by the meeting, and are held only
 *   starting at the March 2028 annual meeting (`2028-03-21`).
 * - North Dakota supervisors serve staggered three-year terms (one of three up each year):
 *   undated rows from post-March-2026 editions are preserved and marked as last known on/after
 *   `2027-03-16` (until `2028-03-21`), while pre-March-2026 editions without explicit future term
 *   ends remain held.
 */
export function isHeldByDakotaMeetingTurnover(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly termEnd?: string | null;
  readonly localMeetingDate?: string | null;
  readonly lastAnnualMeetingDate?: string | null;
}): boolean {
  if ((input.state !== 'ND' && input.state !== 'SD') || input.unitKind !== 'township') {
    return false;
  }
  const ed = input.editionDate ? normalizePartialDateStart(input.editionDate) : null;
  const termIso = input.termEnd
    ? normalizeTermEndIso(input.termEnd, { state: input.state, unitKind: 'township' })
    : null;

  const meeting2027 =
    input.localMeetingDate ??
    (input.state === 'ND' ? ND_MARCH_2027_MEETING : SD_MARCH_2027_MEETING);
  const meeting2026 =
    input.lastAnnualMeetingDate ??
    (input.state === 'ND' ? ND_MARCH_2026_MEETING : SD_MARCH_2026_MEETING);
  const termYm =
    input.termEnd && /^\d{4}-\d{2}$/u.test(words(input.termEnd)) ? words(input.termEnd) : null;
  const termExtendsPast2026 = termIso !== null && termIso > meeting2026;
  const termExtendsPast = (meetingDate: string): boolean =>
    termYm !== null ? termYm > meetingDate.slice(0, 7) : termIso !== null && termIso > meetingDate;
  const termExpiresBy = (meetingDate: string): boolean =>
    termYm !== null
      ? termYm <= meetingDate.slice(0, 7)
      : termIso !== null && termIso <= meetingDate;

  if (input.state === 'SD') {
    if (input.readOn >= meeting2027) {
      if (termExtendsPast(meeting2027)) return false;
      if (ed !== null && ed >= meeting2027) return false;
      return true;
    }
    const lowerOffice = input.officeTitle.toLowerCase();
    if (
      ed !== null &&
      ed < meeting2026 &&
      (lowerOffice === 'clerk' ||
        lowerOffice === 'treasurer' ||
        lowerOffice === 'clerk-treasurer' ||
        lowerOffice === 'supervisor' ||
        lowerOffice === 'township supervisor' ||
        lowerOffice === 'chairman' ||
        lowerOffice === 'chair')
    ) {
      if (termExtendsPast2026) return false;
      return true;
    }
    return false;
  }

  // North Dakota townships (N.D.C.C. ch. 58-04 & 58-05).
  if (input.readOn >= ND_MARCH_2028_MEETING) {
    if (termExtendsPast(ND_MARCH_2028_MEETING)) return false;
    if (ed !== null && ed >= ND_MARCH_2028_MEETING) return false;
    return true;
  }

  if (isNdBiennialTownshipOffice(input.officeTitle)) {
    // Honor an explicit odd-year termEnd (e.g., 2025-2027 Clerk) expiring by the local meeting.
    if (
      input.readOn >= meeting2027 &&
      termExpiresBy(meeting2027) &&
      (ed === null || ed < meeting2027)
    ) {
      return true;
    }
    // Biennial even-year officers (March 2026 -> March 2028): only pre-March-2026 editions are held.
    if (ed !== null && ed < meeting2026) {
      if (termExtendsPast2026) return false;
      return true;
    }
    if (ed === null) {
      if (termExtendsPast2026) return false;
      return input.readOn >= meeting2027;
    }
    return false;
  }

  if (input.readOn >= meeting2027) {
    if (termExtendsPast(meeting2027)) return false;
    if (ed !== null && ed >= meeting2027) return false;
    // Undated ND supervisors from post-March-2026 editions are kept and marked as last known
    // rather than dropped on 2027-03-16.
    if (isNdSupervisorLastKnown(input)) return false;
    return true;
  }

  if (ed !== null && ed < meeting2026 && isNdSupervisorTownshipOffice(input.officeTitle)) {
    if (termExtendsPast2026) return false;
    return true;
  }
  return false;
}

/** Strips contact fields, parenthetical notes, titles, and mailing fragments from a name string. */
export function stripPlainsContact(raw: string): string {
  return words(
    raw
      .replace(/[\u200b-\u200f\ufeff\u00a0]/gu, ' ')
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/\S+@\S+/gu, ' ')
      .replace(/\b(?:e-?mail|phone|ph\.?|cell|home|work|office|fax|tel\.?)\s*:?.*$/iu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}\s*[-–—.]\s*\d{4}\b.*$/u, '')
      .replace(/\b(?:p\.?\s*o\.?\s*box|po\s+box|box\s+\d+)\b.*$/iu, '')
      .replace(
        /\b\d{1,6}\s+[A-Za-z0-9.'#-]+(?:\s+(?:st|rd|ave|dr|ln|ct|pl|hwy|road|street|avenue|drive|lane|trail|circle|blvd))\b.*$/iu,
        '',
      )
      .replace(/\b\d{5}(?:-\d{4})?\b.*$/u, '')
      .replace(
        /,\s*(?:chm|chair(?:man|person)?|vice\s*chair|sup(?:ervisor)?|clk\/?trs|clerk[-/\s]*treas(?:urer)?|clerk|treas(?:urer)?|clk|trs|mayor|auditor|write-?in|appt\.?)\b.*$/iu,
        '',
      )
      .replace(
        /\(\s*(?:write-?in|appt\.?[^)]*|appointed|interim|acting|chm|chair|chairman|ro|za|c|h|w)\s*\)/giu,
        ' ',
      )
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/[*†#]+/gu, ' ')
      .replace(/[,;:\-–—]+$/u, '')
      .replace(/^[,;:\-–—]+/u, ''),
  );
}

/** Parses a clean person name, returning null for vacancies, organizations, or contact strings. */
export function parsePlainsPersonName(
  raw: string,
  opts: { readonly lastFirst?: boolean } = {},
): HolderName | null {
  let text = stripPlainsContact(raw);
  if (text === '' || VACANT_RE.test(text) || NON_PERSON_RE.test(text)) return null;
  if (opts.lastFirst && text.includes(',')) {
    const parts = text.split(',').map((p) => words(p));
    if (
      parts.length === 2 &&
      parts[0] &&
      parts[1] &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])
    ) {
      text = `${parts[1]} ${parts[0]}`;
    }
  }
  text = words(text.replace(/[“”"]/gu, ''));
  if (text === '' || /\d/u.test(text) || VACANT_RE.test(text) || NON_PERSON_RE.test(text)) {
    return null;
  }
  if (
    /^(?:trustee|treasurer|clerk|supervisor|chairman|chairperson|chair|mayor|council|alderman|commissioner|member|president|assessor|vacant|none|open|tbd|position|name|officer|office|township|city)\b/iu.test(
      text,
    )
  ) {
    return null;
  }
  const normalized = /^[A-Z\s.'-]+$/u.test(text) ? normalizeCase(text) : text;
  const parsed = cleanHolder(normalized) ?? holderName(normalized);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (NON_PERSON_RE.test(parsed.full) || VACANT_RE.test(parsed.full)) return null;
  return parsed;
}

/** Normalizes a township, city, or school district heading for clean Census matching. */
export function normalizePlainsUnitName(raw: string, kind: DirectoryUnitKind): string {
  let text = words(
    raw
      .replace(/^\s*#?\s*\d{1,3}\s*[.):-]?\s+/u, '')
      .replace(/\s+#\s*\d{1,3}\s*$/u, '')
      .replace(/\s+\d{2,3}-\d{2,3}\s*(?:\([A-Z0-9]+\))?\s*$/u, '')
      .replace(/\s*\([A-Z]{2,4}\d{2,4}\)\s*$/u, '')
      .replace(/\s*\(\d+\)\s*$/u, '')
      .replace(/\s+\d+(?:\.\d+)?\s+Road\s+Miles.*$/iu, '')
      .replace(/\s+FOR\s+20\d{2}\s+to\s+20\d{2}.*$/iu, '')
      .replace(/[:;]+$/u, ''),
  );
  if (kind === 'township') {
    text = words(
      text
        .replace(/^(?:Township|Twp\.?)\s+of\s+/iu, '')
        .replace(/\s+(?:Civil\s+)?(?:Township|Twp\.?)$/iu, '')
        .replace(/^TWP\s+/iu, ''),
    );
  } else if (kind === 'city') {
    text = words(text.replace(/^City\s+of\s+/iu, '').replace(/\s+(?:City\s+Council|City)$/iu, ''));
  }
  if (/^[A-Z0-9\s.'&-]+$/u.test(text)) {
    text = normalizeCase(text);
  }
  text = text
    .replace(/\bSt\.?\s+/gu, 'St. ')
    .replace(/\bMt\.?\s+/gu, 'Mt. ')
    .replace(/\bMcc/gu, 'McC')
    .replace(/\bMcl/gu, 'McL')
    .replace(/\bMcp/gu, 'McP')
    .replace(/\bLamoure\b/gu, 'LaMoure')
    .replace(/\bUsd\b/gu, 'USD');
  return words(text);
}

/** Parses a month-year, slash, or bare-year term-end string into ISO or `YYYY-MM` form. */
export function parsePlainsTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  if (text === '') return null;
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0]) return iso[0];
  const mmyyyyDash = /\b(0?[1-9]|1[0-2])-(20\d{2})\b/u.exec(text);
  if (mmyyyyDash?.[1] && mmyyyyDash[2]) {
    return `${mmyyyyDash[2]}-${mmyyyyDash[1].padStart(2, '0')}`;
  }
  const slashMy = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMy?.[1] && slashMy[2]) {
    return `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
  }
  const namedMy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedMy?.[1] && namedMy[2]) {
    const mm = MONTHS_MAP[namedMy[1].toLowerCase()];
    if (mm) return `${namedMy[2]}-${mm}`;
  }
  const rangeSlash = /\b20\d{2}\s*[-–—/]\s*(20\d{2})\b/u.exec(text);
  if (rangeSlash?.[1]) return rangeSlash[1];
  const bareYear = /\b(20[2-3]\d)\b/u.exec(text);
  if (bareYear?.[1]) return bareYear[1];
  return null;
}

type CanonicalPlainsOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly combinedClerkTreasurer?: boolean;
};

/** Classifies a printed office title into a canonical elected township, city, or school office. */
export function classifyPlainsOffice(
  rawTitle: string,
  kind: DirectoryUnitKind,
  state: string,
  opts: { readonly allowRansomShortAbbrev?: boolean } = {},
): CanonicalPlainsOffice | null {
  if (/\(\s*dpt\.?\s*\)|\bdeputy\b/iu.test(rawTitle)) return null;
  const cleaned = words(
    rawTitle
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/[:.\-–—]+$/u, '')
      .replace(/^twp\.?\s+/iu, '')
      .replace(/^township\s+/iu, '')
      .replace(/^city\s+/iu, ''),
  );
  if (cleaned === '') return null;
  // Never emit appointed/staff roles.
  if (
    /\b(?:assessor|auditor|attorney|superintendent|administrator|manager|business\s+manager|zoning|weed|road|operator|engineer|police|marshal|fire|inspector|judge|librarian|sexton|caretaker|cemetery|emergency|contact|deputy|secretary)\b/iu.test(
      cleaned,
    )
  ) {
    // Allow "Secr/Treas" only when explicitly paired with treasurer? No, association only.
    return null;
  }

  if (kind === 'township') {
    if (state === 'KS') {
      if (/^trustee$/iu.test(cleaned)) {
        return { officeTitle: 'Trustee', bodyName: null, role: null };
      }
      if (/^treas(?:urer|\.?)$/iu.test(cleaned)) {
        return { officeTitle: 'Treasurer', bodyName: null, role: null };
      }
      if (/^clerk$/iu.test(cleaned)) {
        return { officeTitle: 'Clerk', bodyName: null, role: null };
      }
      return null;
    }
    // ND & SD townships
    if (
      /^(?:clk|clerk)\s*[-/&]\s*(?:trs|treas|treasurer)\.?$/iu.test(cleaned) ||
      /^(?:trs|treas|treasurer)\s*[-/&]\s*(?:clk|clerk)\.?$/iu.test(cleaned) ||
      /^(?:tr|treas\.?)\s*(?:&|and|\/)\s*(?:cl|clk\.?|clerk)$/iu.test(cleaned) ||
      /^(?:cl|clk\.?|clerk)\s*(?:&|and|\/)\s*(?:tr|trs\.?|treas\.?|treasurer)$/iu.test(cleaned) ||
      /^clerk\s+treasurer$/iu.test(cleaned)
    ) {
      return {
        officeTitle: 'Clerk-Treasurer',
        bodyName: null,
        role: null,
        combinedClerkTreasurer: true,
      };
    }
    if (
      /^(?:clk|clerk)$/iu.test(cleaned) ||
      (opts.allowRansomShortAbbrev === true && /^cl$/iu.test(cleaned))
    ) {
      return { officeTitle: 'Clerk', bodyName: null, role: null };
    }
    if (
      /^(?:trs|treas|treasurer)$/iu.test(cleaned) ||
      (opts.allowRansomShortAbbrev === true && /^tr$/iu.test(cleaned))
    ) {
      return { officeTitle: 'Treasurer', bodyName: null, role: null };
    }
    if (
      /^(?:supervisor\s*[-–—,]?\s*)?(?:chair(?:man|person|woman)?|chm\.?|ch\.?)$/iu.test(cleaned) ||
      /^(?:sup\.?\s*chair(?:man|person)?|chair(?:man|person)?\s*[-–—/]?\s*supervisor|board\s+chair(?:man|person)?)$/iu.test(
        cleaned,
      )
    ) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: 'Chair',
      };
    }
    if (/^vice\s*[-–—]?\s*chair(?:man|person)?$/iu.test(cleaned)) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: 'Vice Chair',
      };
    }
    if (
      /^(?:sup(?:ervisor)?s?(?:\s*#?\s*\d+)?|board\s+of\s+supervisors|board\s+member|member)$/iu.test(
        cleaned,
      )
    ) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: null,
      };
    }
    return null;
  }

  if (kind === 'city') {
    if (/^mayor$/iu.test(cleaned)) {
      return { officeTitle: 'Mayor', bodyName: null, role: null };
    }
    if (/^president$/iu.test(cleaned)) {
      return { officeTitle: 'President', bodyName: null, role: null };
    }
    if (
      /^(?:council(?:\s*member|person|man|woman)?s?|alder(?:man|woman|person|men)?|commissioner|commissioners|member)$/iu.test(
        cleaned,
      )
    ) {
      return { officeTitle: 'Council Member', bodyName: 'City Council', role: null };
    }
    return null;
  }

  if (kind === 'school_district') {
    if (/^president$/iu.test(cleaned)) {
      return { officeTitle: 'Board Member', bodyName: 'School Board', role: 'President' };
    }
    if (/^vice\s*[-–—]?\s*president$/iu.test(cleaned)) {
      return { officeTitle: 'Board Member', bodyName: 'School Board', role: 'Vice President' };
    }
    if (/^(?:board\s+)?member$/iu.test(cleaned)) {
      return { officeTitle: 'Board Member', bodyName: 'School Board', role: null };
    }
    return null;
  }

  return null;
}

export type CandidatePlainsRow = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
  readonly holder: HolderName;
  readonly printedTitle: string;
  readonly combinedClerkTreasurer?: boolean;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
};

export type PlainsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly heldBackUnits: readonly string[];
  readonly heldTurnoverRows: number;
  readonly expiredTermRows: number;
  readonly placesPrinted?: number;
  readonly freshnessBlocked: 'unproven_freshness' | 'stale_edition' | null;
};

/**
 * Applies combined Clerk-Treasurer expansion, township board-size fail-closed guards (3 seats by
 * default, 5 seats for verified ND 5-supervisor townships, 4-supervisor boards held back), KS clerk
 * and Dakota March meeting handover guards, term-end checks, and zero-PII enforcement.
 */
export function finalizePlainsCandidates(input: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly candidates: readonly CandidatePlainsRow[];
  readonly unreadLines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly undated?: boolean;
}): PlainsParseResult {
  const { entry, sourceUrl, readOn, editionDate } = input;
  const undated = input.undated === true || editionDate === null;
  const rows: DirectoryRow[] = [];
  const heldBackUnits: string[] = [];
  let heldTurnoverRows = 0;
  let expiredTermRows = 0;

  // Keep the 10 pre-March-2026 Dakota town-meeting directories dark until an edition dated after
  // the March 2027 annual township meeting arrives.
  const dakotaMeeting2027 = entry.state === 'ND' ? ND_MARCH_2027_MEETING : SD_MARCH_2027_MEETING;
  const editionComparable = editionDate !== null ? normalizePartialDateStart(editionDate) : null;
  const holdPreMarch2026Dakota =
    DAKOTA_PRE_MARCH_2026_HELD_DIRECTORIES.has(entry.directory) &&
    (editionComparable === null || editionComparable < dakotaMeeting2027);

  // Group candidates by normalized unit key + kind for unit-level board-size & clerk-treasurer checks.
  const byUnit = new Map<string, CandidatePlainsRow[]>();
  for (const cand of input.candidates) {
    const uKey = `${cand.unitKind}|${cand.unitName.toLowerCase()}`;
    const list = byUnit.get(uKey) ?? [];
    list.push(cand);
    byUnit.set(uKey, list);
  }

  for (const unitCands of byUnit.values()) {
    const first = unitCands[0];
    if (!first) continue;
    const { unitName, unitKind } = first;

    // 1. Expand combined Clerk-Treasurer into Clerk + Treasurer when no separate Clerk/Treasurer exists.
    const hasSeparateClerk = unitCands.some(
      (c) => !c.combinedClerkTreasurer && c.officeTitle === 'Clerk',
    );
    const hasSeparateTreasurer = unitCands.some(
      (c) => !c.combinedClerkTreasurer && c.officeTitle === 'Treasurer',
    );
    const expanded: CandidatePlainsRow[] = [];
    for (const c of unitCands) {
      if (c.combinedClerkTreasurer && unitKind === 'township') {
        if (!hasSeparateClerk) {
          expanded.push({ ...c, officeTitle: 'Clerk', combinedClerkTreasurer: false });
        }
        if (!hasSeparateTreasurer) {
          expanded.push({ ...c, officeTitle: 'Treasurer', combinedClerkTreasurer: false });
        }
      } else {
        expanded.push(c);
      }
    }

    // 2. Deduplicate identical (officeTitle, holder) within the same unit (e.g., Chairman also listed as Supervisor).
    const deduped: CandidatePlainsRow[] = [];
    const seenInUnit = new Set<string>();
    for (const c of expanded) {
      const k = `${c.officeTitle.toLowerCase()}|${c.holder.full.toLowerCase()}`;
      if (seenInUnit.has(k)) continue;
      seenInUnit.add(k);
      deduped.push(c);
    }

    // 3. Enforce unit-level seat count limits fail-closed.
    if (unitKind === 'township') {
      if (entry.state === 'ND' || entry.state === 'SD') {
        const supervisors = deduped.filter((c) => c.officeTitle === 'Supervisor');
        const fiveSeatKey = `${entry.county.toLowerCase()}|${unitName.toLowerCase()}`;
        const maxSupervisors =
          entry.state === 'ND' && ND_FIVE_SUPERVISOR_TOWNSHIPS.has(fiveSeatKey) ? 5 : 3;
        const clerks = deduped.filter((c) => c.officeTitle === 'Clerk');
        const treasurers = deduped.filter((c) => c.officeTitle === 'Treasurer');
        if (
          supervisors.length > maxSupervisors ||
          (maxSupervisors === 5 && supervisors.length === 4) ||
          clerks.length > 1 ||
          treasurers.length > 1
        ) {
          heldBackUnits.push(unitName);
          continue;
        }
      } else if (entry.state === 'KS') {
        const trustees = deduped.filter((c) => c.officeTitle === 'Trustee');
        const treasurers = deduped.filter((c) => c.officeTitle === 'Treasurer');
        const clerks = deduped.filter((c) => c.officeTitle === 'Clerk');
        if (trustees.length > 1 || treasurers.length > 1 || clerks.length > 1) {
          heldBackUnits.push(unitName);
          continue;
        }
      }
    }

    // 4. Emit verified rows after applying term-end and handover guards.
    for (const c of deduped) {
      let termEnd = c.termEnd ?? null;
      const termStart = c.termStart ?? null;

      // Apply statutory Kansas township term ends when not printed per row.
      if (entry.state === 'KS' && unitKind === 'township' && termEnd === null) {
        if (c.officeTitle === 'Clerk') {
          const ed = editionDate ? normalizePartialDateStart(editionDate) : null;
          termEnd =
            ed !== null && ed >= KS_CLERK_HANDOVER_DATE
              ? KS_CLERK_NEW_TERM_END
              : KS_CLERK_PRIOR_TERM_END;
        } else if (c.officeTitle === 'Trustee' || c.officeTitle === 'Treasurer') {
          termEnd = KS_TRUSTEE_TREASURER_TERM_END;
        }
      }

      // Check Kansas clerk turnover guard.
      if (
        isHeldByKsClerkTurnover({
          state: entry.state,
          unitKind,
          officeTitle: c.officeTitle,
          readOn,
          editionDate,
          termStart,
          termEnd,
        })
      ) {
        heldTurnoverRows += 1;
        continue;
      }

      // Keep the 10 pre-March-2026 Dakota town-meeting lists dark until an edition after March 2027.
      if (holdPreMarch2026Dakota && unitKind === 'township') {
        heldTurnoverRows += 1;
        continue;
      }

      const supervisorLastKnown = isNdSupervisorLastKnown({
        state: entry.state,
        unitKind,
        officeTitle: c.officeTitle,
        readOn,
        editionDate,
        termEnd,
      });

      // Check Dakota annual meeting turnover guard.
      if (
        isHeldByDakotaMeetingTurnover({
          state: entry.state,
          unitKind,
          officeTitle: c.officeTitle,
          readOn,
          editionDate,
          termEnd,
        })
      ) {
        heldTurnoverRows += 1;
        continue;
      }

      if (supervisorLastKnown) {
        // Mark undated ND supervisors from post-March-2026 editions as last known after the
        // March 2027 meeting so stage 9 displays "Last known holder" instead of dropping them.
        termEnd = ND_MARCH_2027_MEETING;
      }

      // Drop explicitly expired per-officer terms (e.g., Pembina `03-2026`), preserving
      // last-known ND supervisors whose meeting turnover just passed.
      if (
        !supervisorLastKnown &&
        termEnd !== null &&
        !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
      ) {
        expiredTermRows += 1;
        continue;
      }

      const quoteParts = [
        unitName,
        c.printedTitle,
        c.officeTitle !== c.printedTitle ? `(${c.officeTitle})` : null,
        c.holder.full,
        termStart ? `term starts ${termStart}` : null,
        supervisorLastKnown && editionDate
          ? `last known as of ${editionDate}`
          : termEnd
            ? `term ends ${termEnd}`
            : null,
        undated ? formatUndatedProvenanceNote(readOn) : null,
      ].filter((p): p is string => p !== null && p !== '');

      const built = directoryRow({
        directory: entry.directory,
        unit: {
          state: entry.state,
          name: unitName,
          kind: unitKind,
          county: entry.county,
        },
        officeTitle: c.officeTitle,
        bodyName: c.bodyName,
        seat: c.seat,
        holder: c.holder,
        role: c.role,
        termStart,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
        asOf: undated ? null : editionDate,
      });

      if (!rowCarriesContact(built)) {
        rows.push(built);
      }
    }
  }

  return {
    rows,
    unreadLines: withoutContact(input.unreadLines),
    heldBackUnits,
    heldTurnoverRows,
    expiredTermRows,
    placesPrinted: byUnit.size,
    freshnessBlocked: null,
  };
}

// --- PDF band helpers ---

function bandText(row: PdfLine, minX: number, maxX: number): string {
  return words(
    row
      .filter((it) => it.x >= minX && it.x < maxX)
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' '),
  );
}

function fullLineText(row: PdfLine): string {
  return words(
    [...row]
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' '),
  );
}

/** Extracts an ISO date from PDF XMP or `/ModDate` / `/CreationDate` metadata bytes. */
export function extractPdfMetadataDate(bytes: Buffer): string | null {
  const latin = bytes.toString('latin1');
  const xmp = /xmp:(?:Modify|Create)Date>(\d{4}-\d{2}-\d{2})/u.exec(latin);
  if (xmp?.[1]) return xmp[1];
  const meta = /\/(?:ModDate|CreationDate)\s*\(D:(\d{4})(\d{2})(\d{2})/u.exec(latin);
  if (meta?.[1] && meta[2] && meta[3]) return `${meta[1]}-${meta[2]}-${meta[3]}`;
  return null;
}

// --- Reusable generic plains parsers (shared across ND, SD, and KS county directories) ---

export type MatrixColumnSpec = {
  readonly minX: number;
  readonly maxX: number;
  readonly printedTitle: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/**
 * Reusable PDF matrix parser: one column holds the unit name and parallel x-bands hold officer
 * names (e.g., Cowley KS, Pottawatomie KS, Codington SD, Lake SD, Stafford KS).
 */
export function parsePlainsMatrixPdf(
  pages: readonly (readonly PdfLine[])[],
  opts: {
    readonly unitBand: readonly [number, number];
    readonly columns: readonly MatrixColumnSpec[];
    readonly skipLineRe?: RegExp;
  },
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || opts.skipLineRe?.test(full)) continue;
      const rawUnit = bandText(row, opts.unitBand[0], opts.unitBand[1]);
      if (
        rawUnit === '' ||
        /^(?:township|twp\.?|trustee|treasurer|clerk|chairman|supervisor|\d+\s+townships?)$/iu.test(
          rawUnit,
        )
      ) {
        continue;
      }
      if (/^\d{3}[-.\s]\d{3}/u.test(rawUnit) || /\b(?:KS|SD|ND)\s+\d{5}\b/u.test(rawUnit)) continue;
      const unitName = normalizePlainsUnitName(rawUnit, 'township');
      if (unitName === '' || /\d/u.test(unitName)) continue;

      for (const col of opts.columns) {
        const cell = bandText(row, col.minX, col.maxX);
        const holder = parsePlainsPersonName(cell);
        if (holder === null) continue;
        out.push({
          unitName,
          unitKind: 'township',
          officeTitle: col.officeTitle,
          bodyName: col.bodyName,
          seat: null,
          role: col.role,
          holder,
          printedTitle: col.printedTitle,
        });
      }
    }
  }
  return out;
}

/**
 * Reusable tabular grid parser for spreadsheets and columnar tables where each row has
 * `[unitCol, nameCols, titleCol]` (e.g., Ransom ND, Steele ND, Doniphan KS).
 */
export function parsePlainsTabularGrid(
  grid: readonly (readonly (string | number | boolean | null | undefined)[])[],
  opts: {
    readonly state: string;
    readonly unitKind: DirectoryUnitKind;
    readonly unitCol: number;
    readonly nameCols: readonly number[];
    readonly titleCol: number;
    readonly fillDownUnit?: boolean;
    readonly fillDownTitle?: boolean;
    readonly lastFirst?: boolean;
    readonly skipHeaderRe?: RegExp;
    readonly allowRansomShortAbbrev?: boolean;
  },
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let lastUnit = '';
  let lastTitle = '';

  for (const rawRow of grid) {
    const str = (idx: number) => words(String(rawRow[idx] ?? ''));
    const unitRaw = str(opts.unitCol);
    const titleRaw = str(opts.titleCol);
    const nameRaw = words(
      opts.nameCols
        .map((c) => str(c))
        .filter(Boolean)
        .join(' '),
    );

    if (
      opts.skipHeaderRe?.test(`${unitRaw} ${titleRaw} ${nameRaw}`) ||
      /^(?:township|city|unit|jurisdiction)$/iu.test(unitRaw) ||
      /^(?:office|position|position\s+held|title)$/iu.test(titleRaw)
    ) {
      continue;
    }

    if (unitRaw !== '') {
      lastUnit = normalizePlainsUnitName(unitRaw, opts.unitKind);
      lastTitle = '';
    }
    const unitName = unitRaw !== '' ? lastUnit : opts.fillDownUnit ? lastUnit : '';
    if (unitName === '') continue;

    if (titleRaw !== '') {
      lastTitle = titleRaw;
    }
    const effTitle = titleRaw !== '' ? titleRaw : opts.fillDownTitle ? lastTitle : '';
    if (effTitle === '' || nameRaw === '') continue;

    const classified = classifyPlainsOffice(
      effTitle,
      opts.unitKind,
      opts.state,
      opts.allowRansomShortAbbrev !== undefined
        ? { allowRansomShortAbbrev: opts.allowRansomShortAbbrev }
        : undefined,
    );
    if (classified === null) continue;
    const holder = parsePlainsPersonName(nameRaw, { lastFirst: Boolean(opts.lastFirst) });
    if (holder === null) continue;

    out.push({
      unitName,
      unitKind: opts.unitKind,
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: null,
      role: classified.role,
      holder,
      printedTitle: effTitle,
      ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    });
  }
  return out;
}

// ============================================================================
// NORTH DAKOTA PARSERS
// ============================================================================

/** Williams County ND townships & cities: Bootstrap `.panel-default` accordions with HTML tables. */
export function parseNdWilliamsHtml(
  html: string,
  unitKind: 'township' | 'city',
): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('div.panel.accordion, div.panel-default').each((_idx, panel) => {
    const rawHeading = words($(panel).find('.panel-heading, .panel-title').first().text());
    if (rawHeading === '' || /contact\s+information|unorganized/iu.test(rawHeading)) return;
    const unitName = normalizePlainsUnitName(rawHeading, unitKind);
    if (unitName === '') return;

    $(panel)
      .find('table tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 2) return;
        const rawTitle = cells[0] ?? '';
        const rawName = cells[1] ?? '';
        if (/^position$/iu.test(rawTitle) || rawName === '') return;
        const classified = classifyPlainsOffice(rawTitle, unitKind, 'ND');
        if (classified === null) return;
        const holder = parsePlainsPersonName(rawName);
        if (holder === null) return;
        out.push({
          unitName,
          unitKind,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: rawTitle,
          ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
      });
  });
  return out;
}

/** Divide County ND townships: embedded JSON tab array with per-township HTML tables. */
export function parseNdDivideTabsHtml(html: string): CandidatePlainsRow[] {
  const match = /\[\s*\{\s*"paneId"[\s\S]*?\}\s*\]/u.exec(html);
  if (match === null) return [];
  let tabs: unknown;
  try {
    tabs = JSON.parse(match[0]);
  } catch {
    return [];
  }
  if (!Array.isArray(tabs)) return [];
  const out: CandidatePlainsRow[] = [];
  for (const tab of tabs) {
    if (typeof tab !== 'object' || tab === null) continue;
    const rawTitle = (tab as { title?: unknown }).title;
    const rawContent = (tab as { content?: unknown }).content;
    const title = typeof rawTitle === 'string' ? words(rawTitle) : '';
    const content = typeof rawContent === 'string' ? rawContent : '';
    if (title === '' || /association|unorganized/iu.test(title) || content === '') continue;
    const unitName = normalizePlainsUnitName(title, 'township');
    if (unitName === '') continue;

    const $ = load(content);
    let lastTitle = '';
    $('tr').each((_idx, tr) => {
      const cells = $(tr)
        .find('td, th')
        .map((_cIdx, td) => words($(td).text()))
        .get();
      if (cells.length < 2) return;
      const rawTitle = cells[0] ?? '';
      const rawName = cells[1] ?? '';
      if (rawTitle !== '') lastTitle = rawTitle;
      const effTitle = rawTitle !== '' ? rawTitle : lastTitle;
      if (effTitle === '' || rawName === '') return;
      const classified = classifyPlainsOffice(effTitle, 'township', 'ND');
      if (classified === null) return;
      const holder = parsePlainsPersonName(rawName);
      if (holder === null) return;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: effTitle,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    });
  }
  return out;
}

/** Cavalier County ND townships & cities PDF (`ALMA TWP | Chairman | Name`). */
export function parseNdCavalierPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let lastUnit = '';
  let lastKind: 'township' | 'city' = 'township';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^CAVALIER\s+COUNTY/iu.test(full)) continue;
      const unitCol = bandText(row, 0, 128);
      const titleCol = bandText(row, 128, 228);
      const nameCol = bandText(row, 228, 332);

      if (unitCol !== '') {
        if (/\bCITY$/iu.test(unitCol)) {
          lastKind = 'city';
          lastUnit = normalizePlainsUnitName(unitCol, 'city');
        } else if (/\b(?:TWP|TOWNSHIP)$/iu.test(unitCol)) {
          lastKind = 'township';
          lastUnit = normalizePlainsUnitName(unitCol, 'township');
        } else {
          continue;
        }
      }
      if (lastUnit === '') continue;
      if (titleCol === '' || nameCol === '') continue;

      const classified = classifyPlainsOffice(titleCol, lastKind, 'ND');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;
      out.push({
        unitName: lastUnit,
        unitKind: lastKind,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: titleCol,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Traill County ND townships & cities PDF (skips park/cemetery/water/other boards). */
export function parseNdTraillPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let section: 'township' | 'city' | 'skip' = 'skip';
  let currentUnit = '';
  let currentTitle = '';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^20\d{2}\s+TRAILL\s+COUNTY/iu.test(full) || /^AS\s+OF\b/iu.test(full)) {
        continue;
      }
      if (/^TOWNSHIPS$/iu.test(full)) {
        section = 'township';
        currentUnit = '';
        currentTitle = '';
        continue;
      }
      if (/^(?:TRAILL\s+COUNTY\s+)?CITIES:?$/iu.test(full)) {
        section = 'city';
        currentUnit = '';
        currentTitle = '';
        continue;
      }
      if (
        /^(?:TRAILL\s+COUNTY\s+CITY\s+)?PARK\s+BOARDS?|^(?:COUNTY\s+PARK|WATER|SCHOOL|FIRE|CEMETERY|COUNTY\s+OFF|LEGISLATIVE|AMBULANCE|SOIL)/iu.test(
          full,
        )
      ) {
        section = 'skip';
        currentUnit = '';
        currentTitle = '';
        continue;
      }
      if (section === 'skip') continue;

      const left = bandText(row, 50, 215);
      const nameCol = bandText(row, 215, 385);

      if (section === 'township' && /\bTOWNSHIP\b/iu.test(full) && nameCol === '') {
        currentUnit = normalizePlainsUnitName(left || full, 'township');
        currentTitle = '';
        continue;
      }
      if (section === 'city' && /\bCITY\b/iu.test(full) && nameCol === '') {
        if (/\bPARK\b/iu.test(full)) {
          currentUnit = '';
          continue;
        }
        currentUnit = normalizePlainsUnitName(left || full, 'city');
        currentTitle = '';
        continue;
      }
      if (currentUnit === '') continue;

      // Some Traill city rows print `Mayor: Casey Eggermont ...` inside a single left span.
      const inlineCityRole = /^(Mayor|Council|Alderman|Commissioner|President):\s+(.+)$/iu.exec(
        left,
      );
      if (section === 'city' && inlineCityRole?.[1] && inlineCityRole[2]) {
        const classified = classifyPlainsOffice(inlineCityRole[1], 'city', 'ND');
        const holder = parsePlainsPersonName(inlineCityRole[2]);
        if (classified !== null && holder !== null) {
          out.push({
            unitName: currentUnit,
            unitKind: 'city',
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: null,
            role: classified.role,
            holder,
            printedTitle: inlineCityRole[1],
          });
        }
        currentTitle = inlineCityRole[1];
        continue;
      }

      if (left !== '') {
        currentTitle = left.replace(/:$/u, '');
      }
      if (currentTitle === '' || nameCol === '') continue;

      const isChair = /,\s*CHM\b/iu.test(nameCol);
      const classified = classifyPlainsOffice(
        isChair && /supervisor/iu.test(currentTitle) ? 'Chairman' : currentTitle,
        section,
        'ND',
      );
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: section,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: isChair ? 'Chair' : classified.role,
        holder,
        printedTitle: isChair ? `${currentTitle} (CHM)` : currentTitle,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Sheridan County ND XLSX: 4 side-by-side 5-column blocks (`col = 0, 5, 10, 15`). */
export function parseNdSheridanXlsxRows(
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  const blockStarts = [0, 5, 10, 15] as const;

  for (const colStart of blockStarts) {
    let unitName = '';
    let unitKind: 'township' | 'city' | null = null;
    let currentTitle = '';

    for (const row of rows) {
      const cell = words(String(row[colStart] ?? ''));
      if (cell === '' || /^20\d{2}\s+City\s+&/iu.test(cell)) continue;
      if (
        /^County\s+Commissioners|^Sheridan\s+County\s+Officers/iu.test(cell) ||
        /School|Fire|Water/iu.test(cell)
      ) {
        unitKind = null;
        unitName = '';
        currentTitle = '';
        continue;
      }
      const twpSupHeading =
        /^([A-Za-z][A-Za-z .'-]+?)\s+(?:Township|Twp\.?)\s+Supervisors:?$/iu.exec(cell);
      if (twpSupHeading?.[1]) {
        unitKind = 'township';
        unitName = normalizePlainsUnitName(twpSupHeading[1], 'township');
        currentTitle = 'Supervisor';
        continue;
      }
      if (/\bCity$/iu.test(cell)) {
        unitKind = 'city';
        unitName = normalizePlainsUnitName(cell, 'city');
        currentTitle = '';
        continue;
      }
      if (/\b(?:Township|Twp\.?)$/iu.test(cell)) {
        unitKind = 'township';
        unitName = normalizePlainsUnitName(cell, 'township');
        currentTitle = '';
        continue;
      }
      if (unitKind === null || unitName === '') continue;

      // Skip addresses, phones, emails, zip lines.
      if (/@|\d{3}[-.\s]\d{4}|\bND\s+\d{5}\b|^\d+\s+/iu.test(cell) || /^PO\s+Box\b/iu.test(cell)) {
        continue;
      }

      // Section label lines like `Council Members:`, `Supervisors:`, `1st Ward Council Members:`
      if (/:$/u.test(cell)) {
        const label = words(cell.replace(/:$/u, '').replace(/^\d+(?:st|nd|rd|th)\s+Ward\s+/iu, ''));
        currentTitle = label;
        continue;
      }

      // Inline `Name, Role` (`Diane Bellecourt, Mayor` or `John Doe, Chairman` or `Jane Doe, Clerk/Treasurer`)
      const commaMatch = /^(.+?),\s*([A-Za-z /&-]+)$/u.exec(cell);
      if (
        commaMatch?.[1] &&
        commaMatch[2] &&
        !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaMatch[2])
      ) {
        const titlePart = words(commaMatch[2]);
        const classified = classifyPlainsOffice(titlePart, unitKind, 'ND');
        const holder = parsePlainsPersonName(commaMatch[1]);
        if (classified !== null && holder !== null) {
          out.push({
            unitName,
            unitKind,
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: null,
            role: classified.role,
            holder,
            printedTitle: titlePart,
            ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
          });
        }
        continue;
      }

      // Inline `Role: Name`
      const colonMatch = /^([A-Za-z /&.-]+?):\s*(.+)$/u.exec(cell);
      if (colonMatch?.[1] && colonMatch[2]) {
        const titlePart = words(colonMatch[1]);
        const classified = classifyPlainsOffice(titlePart, unitKind, 'ND');
        const holder = parsePlainsPersonName(colonMatch[2]);
        if (classified !== null && holder !== null) {
          out.push({
            unitName,
            unitKind,
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: null,
            role: classified.role,
            holder,
            printedTitle: titlePart,
            ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
          });
        }
        continue;
      }

      // Plain name under currentTitle (`Supervisors:`, `Council Members:`)
      if (currentTitle !== '') {
        const classified = classifyPlainsOffice(currentTitle, unitKind, 'ND');
        const holder = parsePlainsPersonName(cell);
        if (classified !== null && holder !== null) {
          out.push({
            unitName,
            unitKind,
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: null,
            role: classified.role,
            holder,
            printedTitle: currentTitle,
            ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
          });
        }
      }
    }
  }
  return out;
}

/** Richland County ND cities & townships: paired `<h3>` headings + `<table>` (`Phone | Officer Name`). */
export function parseNdRichlandHtml(
  html: string,
  unitKind: 'township' | 'city',
): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  const headings = $('h3')
    .map((_i, el) => words($(el).text()))
    .get()
    .filter((h) => (unitKind === 'city' ? /^City\s+of\s+/iu.test(h) : /\bTownship$/iu.test(h)));
  const tables = $('table').toArray();
  const count = Math.min(headings.length, tables.length);

  for (let i = 0; i < count; i += 1) {
    const unitName = normalizePlainsUnitName(headings[i] ?? '', unitKind);
    if (unitName === '') continue;
    const tbl = tables[i];
    if (!tbl) continue;

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 2) return;
        const nameCell = cells[1] ?? '';
        if (nameCell === '' || /^officer\s+name$/iu.test(nameCell)) return;

        // Parse optional `, Role` suffix (`Shawn Paczkowski, Mayor`, `Steve Fixen, Clk/Trs`, `Vincent Gorder, Chm`).
        const commaMatch = /^(.+?),\s*([A-Za-z /&.-]+)$/u.exec(nameCell);
        let rawName = nameCell;
        let rawTitle = unitKind === 'city' ? 'Council Member' : 'Supervisor';
        if (
          commaMatch?.[1] &&
          commaMatch[2] &&
          !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaMatch[2])
        ) {
          rawName = commaMatch[1];
          rawTitle = words(commaMatch[2]);
        }

        const classified = classifyPlainsOffice(rawTitle, unitKind, 'ND');
        if (classified === null) return;
        const holder = parsePlainsPersonName(rawName);
        if (holder === null) return;
        out.push({
          unitName,
          unitKind,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: rawTitle,
          ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
      });
  }
  return out;
}

/** Foster County ND PDF: `Last Name | First Name | Title | Township` (skips `Foster County` rows). */
export function parseNdFosterPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const row of page) {
      const last = bandText(row, 40, 86);
      const first = bandText(row, 86, 115);
      const title = bandText(row, 115, 192);
      const unit = bandText(row, 192, 236);
      if (
        unit === '' ||
        /^township$/iu.test(unit) ||
        /^foster\s+county$/iu.test(unit) ||
        /\bcity\b/iu.test(unit)
      ) {
        continue;
      }
      const unitName = normalizePlainsUnitName(unit, 'township');
      const classified = classifyPlainsOffice(title, 'township', 'ND');
      if (unitName === '' || classified === null) continue;
      const holder = parsePlainsPersonName(`${first} ${last}`);
      if (holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: title,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Burleigh County ND PDF: township header lines (`Apple Creek | Name | Mailing Address`) + role rows. */
export function parseNdBurleighPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let pendingTitle = '';

  for (const page of pages) {
    for (const row of page) {
      const left = bandText(row, 25, 138);
      const nameCol = bandText(row, 138, 278);

      if (left !== '' && /^Name$/iu.test(nameCol)) {
        currentUnit = normalizePlainsUnitName(left.replace(/\//gu, '-'), 'township');
        pendingTitle = '';
        continue;
      }
      if (currentUnit === '') continue;
      if (/Website$|US Census Data/iu.test(left)) continue;

      if (left !== '' && nameCol === '') {
        pendingTitle = left;
        continue;
      }
      const effTitle = left !== '' ? left : pendingTitle;
      pendingTitle = '';
      if (effTitle === '' || nameCol === '') continue;

      const classified = classifyPlainsOffice(effTitle, 'township', 'ND');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: effTitle,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** LaMoure County ND PDF: `Township | Position | Name | ... | Term Expires`. */
export function parseNdLaMourePdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  for (const page of pages) {
    for (const row of page) {
      const unitCol = bandText(row, 0, 69);
      const titleCol = bandText(row, 69, 115);
      const nameCol = bandText(row, 115, 200);
      const termCol = bandText(row, 535, 620);

      if (/^Township$/iu.test(unitCol) || /^LaMoure\s+County/iu.test(fullLineText(row))) continue;
      if (unitCol !== '') {
        currentUnit = normalizePlainsUnitName(unitCol, 'township');
      }
      if (currentUnit === '' || titleCol === '' || nameCol === '') continue;

      const classified = classifyPlainsOffice(titleCol, 'township', 'ND');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: titleCol,
        termEnd: parsePlainsTermEnd(termCol),
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Pembina County ND HTML: table rows with unit heading, officer name, role, and `MM-YYYY` term end. */
export function parseNdPembinaHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .find('td, th')
      .map((_cIdx, td) => words($(td).text()))
      .get();
    if (cells.length === 0) return;

    if (cells.length === 1 || (cells.length >= 2 && cells.slice(1).every((c) => c === ''))) {
      const h = cells[0] ?? '';
      if (h !== '' && !/^(?:members|township\s+boards|board|position|name|term)$/iu.test(h)) {
        currentUnit = normalizePlainsUnitName(h, 'township');
      }
      return;
    }

    if (currentUnit === '') return;
    // Detect row layout: either `[Name, Role, Term]` or `[Unit, Name, Role, Term]`
    let rawName = '';
    let rawTitle = '';
    let rawTerm = '';
    if (cells.length >= 3 && /\b(?:sup|chair|clerk|treas|assessor)/iu.test(cells[1] ?? '')) {
      rawName = cells[0] ?? '';
      rawTitle = cells[1] ?? '';
      rawTerm = cells[2] ?? '';
    } else if (cells.length >= 4 && /\b(?:sup|chair|clerk|treas|assessor)/iu.test(cells[2] ?? '')) {
      if (cells[0]) currentUnit = normalizePlainsUnitName(cells[0], 'township');
      rawName = cells[1] ?? '';
      rawTitle = cells[2] ?? '';
      rawTerm = cells[3] ?? '';
    } else {
      return;
    }

    if (/appt/iu.test(rawTerm)) return;
    const isChair = /\b(?:chm|chair)\b/iu.test(rawTitle);
    const classified = classifyPlainsOffice(
      isChair ? 'Chairman' : rawTitle.replace(/,\s*chm\b/iu, ''),
      'township',
      'ND',
    );
    if (classified === null) return;
    const holder = parsePlainsPersonName(rawName);
    if (holder === null) return;

    out.push({
      unitName: currentUnit,
      unitKind: 'township',
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: null,
      role: isChair ? 'Chair' : classified.role,
      holder,
      printedTitle: rawTitle,
      termEnd: parsePlainsTermEnd(rawTerm),
      ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    });
  });
  return out;
}

/** Bottineau County ND legacy `.doc` files (townships & cities): tab-delimited `Role:\tName\tAddress`. */
export function parseNdBottineauDocText(
  text: string,
  unitKind: 'township' | 'city',
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let currentTitle = '';

  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    if (
      /^(?:BOTTINEAU\s+COUNTY|20\d{2}-20\d{2}|TOWNSHIP\s+OFFICERS|CITY\s+OFFICIALS)/iu.test(trimmed)
    ) {
      continue;
    }

    const cols = rawLine.split('\t').map((c) => words(c));
    const col0 = cols[0] ?? '';
    const col1 = cols[1] ?? '';

    // Unit heading: e.g. `HOMEN # 1\tHome#\tWork#`, `ROLAND #2`, or `ANTLER\tZIP: 58711...`
    if (unitKind === 'township' && /^[A-Z][A-Z .'-]+\s*#\s*\d+/u.test(col0)) {
      currentUnit = normalizePlainsUnitName(col0, 'township');
      currentTitle = '';
      continue;
    }
    if (
      unitKind === 'city' &&
      /^[A-Z][A-Z .'-]{2,}$/u.test(col0) &&
      (col1.startsWith('ZIP') || cols.some((c) => /^ZIP/iu.test(c)))
    ) {
      currentUnit = normalizePlainsUnitName(col0, 'city');
      currentTitle = '';
      continue;
    }
    if (currentUnit === '') continue;

    // Skip email-only continuation lines
    if (/@/u.test(col0)) continue;

    if (col0.endsWith(':')) {
      currentTitle = col0.slice(0, -1).trim();
      const classified = classifyPlainsOffice(currentTitle, unitKind, 'ND');
      if (classified === null) {
        currentTitle = '';
        continue;
      }
      const holder = parsePlainsPersonName(col1);
      if (holder !== null) {
        out.push({
          unitName: currentUnit,
          unitKind,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: currentTitle,
          ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
      }
      continue;
    }

    // Continuation row under `Supervisors:` or `Council Members:` (col0 is the name!)
    if (currentTitle !== '' && /^(?:supervisors?|council\s+members?)$/iu.test(currentTitle)) {
      const classified = classifyPlainsOffice(currentTitle, unitKind, 'ND');
      const holder = parsePlainsPersonName(col0);
      if (classified !== null && holder !== null) {
        out.push({
          unitName: currentUnit,
          unitKind,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: currentTitle,
        });
      }
    }
  }
  return out;
}

/** Adams County ND PDF: `ORANGE TOWNSHIP | 129-91` headings + `Supervisors:` / `Clerk/Treas:` rows. */
export function parseNdAdamsPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let currentTitle = '';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^(?:ADAMS\s+COUNTY|LIST\s+OF|20\d{2}-20\d{2})/iu.test(full)) continue;
      if (/\bTOWNSHIP\b/iu.test(full)) {
        const heading = bandText(row, 0, 340);
        currentUnit = normalizePlainsUnitName(heading || full, 'township');
        currentTitle = '';
        continue;
      }
      if (currentUnit === '') continue;

      const labelCol = bandText(row, 80, 175).replace(/:$/u, '');
      const nameCol = bandText(row, 175, 350);
      if (labelCol !== '') currentTitle = labelCol;
      if (currentTitle === '' || nameCol === '') continue;

      const isChair = /,\s*chair/iu.test(nameCol);
      const classified = classifyPlainsOffice(
        isChair ? 'Chairman' : currentTitle,
        'township',
        'ND',
      );
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: isChair ? 'Chair' : classified.role,
        holder,
        printedTitle: isChair ? `${currentTitle} (Chairman)` : currentTitle,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Nelson County ND PDF: `TOWNSHIP | OFFICE | OFFICER`. */
export function parseNdNelsonPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  for (const page of pages) {
    for (const row of page) {
      const unitCol = bandText(row, 0, 84);
      const officeCol = bandText(row, 84, 156);
      const officerCol = bandText(row, 156, 265);
      if (/^TOWNSHIP$/iu.test(unitCol) || /NELSON\s+COUNTY/iu.test(fullLineText(row))) continue;
      if (unitCol !== '' && !/^\d+$/u.test(unitCol)) {
        currentUnit = normalizePlainsUnitName(unitCol, 'township');
      }
      if (currentUnit === '' || officeCol === '' || officerCol === '') continue;

      const classified = classifyPlainsOffice(officeCol, 'township', 'ND');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(officerCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: officeCol,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** McLean County ND School Boards PDF (`WILTON SCHOOL DISTRICT #1` + `PRESIDENT:` / `MEMBER:`). */
export function parseNdMcLeanSchoolsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentSchool = '';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /McLEAN\s+COUNTY\s+SCHOOL\s+BOARDS/iu.test(full)) continue;
      if (/SCHOOL\s+DISTRICT/iu.test(full) && bandText(row, 225, 340) === '') {
        currentSchool = normalizePlainsUnitName(full, 'school_district');
        continue;
      }
      if (currentSchool === '') continue;
      const roleCol = bandText(row, 40, 225).replace(/:$/u, '');
      const nameCol = bandText(row, 225, 338);
      if (roleCol === '' || nameCol === '') continue;

      const classified = classifyPlainsOffice(roleCol, 'school_district', 'ND');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentSchool,
        unitKind: 'school_district',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: roleCol,
      });
    }
  }
  return out;
}

// ============================================================================
// SOUTH DAKOTA PARSERS
// ============================================================================

/** Yankton County SD PDF: centered township name + `NAME | POSITION` rows. */
export function parseSdYanktonPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^YEAR\s+20\d{2}/iu.test(full) || /^NAME\s+POSITION/iu.test(full)) {
        continue;
      }
      const nameCol = bandText(row, 40, 175);
      const posCol = bandText(row, 175, 245);
      const centerHeading = bandText(row, 230, 340);

      if (nameCol === '' && posCol === '' && /^[A-Z][A-Z .'-]{2,}$/u.test(centerHeading)) {
        currentUnit = normalizePlainsUnitName(centerHeading, 'township');
        continue;
      }
      if (currentUnit === '' || nameCol === '' || posCol === '') continue;

      const classified = classifyPlainsOffice(posCol, 'township', 'SD');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: posCol,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Hamlin County SD HTML: `<h2>` township heading followed by `<table>` (`Name | Role`). */
export function parseSdHamlinHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('table').each((_idx, tbl) => {
    const rawHeading = words($(tbl).prevAll('h2, h3, h4').first().text());
    if (!/\bTownship$/iu.test(rawHeading)) return;
    const unitName = normalizePlainsUnitName(rawHeading, 'township');
    if (unitName === '') return;

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 2) return;
        const c0 = cells[0] ?? '';
        const c1 = cells[1] ?? '';
        // Hamlin prints `[Name, Role]`
        const classified = classifyPlainsOffice(c1, 'township', 'SD');
        if (classified === null) return;
        const holder = parsePlainsPersonName(c0);
        if (holder === null) return;
        out.push({
          unitName,
          unitKind: 'township',
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: c1,
          ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
      });
  });
  return out;
}

/** McPherson County SD HTML: `Hoffman Township` heading + `Name (Role) Phone` items. */
export function parseSdMcPhersonHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('script, style, noscript').remove();

  // Extract lines from paragraphs/headings/list items in the main content
  const blocks: string[] = [];
  $('h2, h3, h4, p, li').each((_idx, el) => {
    const rawHtml = $(el).html() ?? '';
    const pieces = rawHtml.split(/<br\s*\/?>/iu);
    for (const p of pieces) {
      const txt = words(load(`<div>${p}</div>`).text());
      if (txt !== '') blocks.push(txt);
    }
  });

  let currentUnit = '';
  for (const line of blocks) {
    if (/^([A-Za-z][A-Za-z .'-]+)\s+Township$/iu.test(line)) {
      currentUnit = normalizePlainsUnitName(line, 'township');
      continue;
    }
    // Also handle heading concatenated before officer (`Hoffman Township Gary Hoffman (Chairman)...`)
    const inlineUnit = /^([A-Za-z][A-Za-z .'-]+)\s+Township\s+(.+)$/iu.exec(line);
    const workLine = inlineUnit?.[2] ? inlineUnit[2] : line;
    if (inlineUnit?.[1]) {
      currentUnit = normalizePlainsUnitName(inlineUnit[1], 'township');
    }
    if (currentUnit === '') continue;

    const matches = [
      ...workLine.matchAll(
        /([A-Z][A-Za-z .'-]+?)\s*\((Chairman|Supervisor|Clerk|Treasurer|Clerk[-/]Treasurer)\)/giu,
      ),
    ];
    for (const m of matches) {
      const rawName = words(m[1] ?? '');
      const rawRole = words(m[2] ?? '');
      const classified = classifyPlainsOffice(rawRole, 'township', 'SD');
      const holder = parsePlainsPersonName(rawName);
      if (classified === null || holder === null) continue;
      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: rawRole,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Brown County SD PDF: `#1 PORTAGE TOWNSHIP` heading + `Role | Name` rows. */
export function parseSdBrownPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^20\d{2}\s+TOWNSHIP/iu.test(full)) continue;
      if (/^#\s*\d+\s+.+\bTOWNSHIP$/iu.test(full)) {
        currentUnit = normalizePlainsUnitName(full, 'township');
        continue;
      }
      if (currentUnit === '') continue;

      const roleCol = bandText(row, 20, 115);
      const nameCol = bandText(row, 115, 245);
      if (roleCol === '' || nameCol === '') continue;

      const classified = classifyPlainsOffice(roleCol, 'township', 'SD');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;

      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: roleCol,
        ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
    }
  }
  return out;
}

/** Brule County SD XLSX: second sheet (`Updated Township Contacts`) where name stands above title. */
export function parseSdBruleXlsxRows(
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let prevNameCandidate = '';

  for (const row of rows) {
    const col0 = words(String(row[0] ?? ''));
    const col2 = words(String(row[2] ?? ''));
    if (col0 === '') continue;

    if (/^Township$/iu.test(col2) && col0 !== '') {
      currentUnit = normalizePlainsUnitName(col0, 'township');
      prevNameCandidate = '';
      continue;
    }
    if (currentUnit === '') continue;
    if (/^(?:Name\s+and\s+Title|Township\s+Board|EMERGENCY|Current\s+as\s+of)/iu.test(col0)) {
      prevNameCandidate = '';
      continue;
    }

    const classified = classifyPlainsOffice(col0, 'township', 'SD');
    if (classified !== null && prevNameCandidate !== '') {
      const holder = parsePlainsPersonName(prevNameCandidate);
      if (holder !== null) {
        out.push({
          unitName: currentUnit,
          unitKind: 'township',
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: null,
          role: classified.role,
          holder,
          printedTitle: col0,
          ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
      }
      prevNameCandidate = '';
    } else {
      prevNameCandidate = col0;
    }
  }
  return out;
}

/** Moody County SD XLSX: `ALLIANCE TOWNSHIP` heading row + `[Role, Name]` rows. */
export function parseSdMoodyXlsxRows(
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';

  for (const row of rows) {
    const col0 = words(String(row[0] ?? ''));
    const col1 = words(String(row[1] ?? ''));
    if (col0 === '' || /MOODY\s+COUNTY/iu.test(col0)) continue;
    if (/\bTOWNSHIP$/iu.test(col0) && col1 === '') {
      currentUnit = normalizePlainsUnitName(col0, 'township');
      continue;
    }
    if (currentUnit === '' || col1 === '') continue;

    const classified = classifyPlainsOffice(col0, 'township', 'SD');
    if (classified === null) continue;
    const holder = parsePlainsPersonName(col1);
    if (holder === null) continue;

    out.push({
      unitName: currentUnit,
      unitKind: 'township',
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: null,
      role: classified.role,
      holder,
      printedTitle: col0,
      ...(classified.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    });
  }
  return out;
}

// ============================================================================
// KANSAS PARSERS
// ============================================================================

/** McPherson County KS PDF: 3-column layout grouped by office section (Treasurers/Clerks/Trustees). */
export function parseKsMcPhersonPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  const colBands = [
    [0, 210],
    [210, 385],
    [385, 620],
  ] as const;

  let currentOffice: 'Trustee' | 'Treasurer' | 'Clerk' | null = null;
  const pendingTown: (string | null)[] = [null, null, null];

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^McPherson\s+County$/iu.test(full)) continue;
      if (/^Township\s+Treasurers?$/iu.test(full)) {
        currentOffice = 'Treasurer';
        pendingTown.fill(null);
        continue;
      }
      if (/^Township\s+Clerks?$/iu.test(full)) {
        currentOffice = 'Clerk';
        pendingTown.fill(null);
        continue;
      }
      if (/^Township\s+Trustees?$/iu.test(full)) {
        currentOffice = 'Trustee';
        pendingTown.fill(null);
        continue;
      }
      if (currentOffice === null) continue;

      for (let c = 0; c < colBands.length; c += 1) {
        const band = colBands[c];
        if (!band) continue;
        const [minX, maxX] = band;
        const cell = bandText(row, minX, maxX);
        if (cell === '') continue;
        if (/\bTownship$/iu.test(cell)) {
          pendingTown[c] = normalizePlainsUnitName(cell, 'township');
          continue;
        }
        const town = pendingTown[c];
        if (town === null || town === undefined || /\d{3}[-.\s]\d{3}/u.test(cell)) continue;
        const holder = parsePlainsPersonName(cell);
        if (holder !== null) {
          out.push({
            unitName: town,
            unitKind: 'township',
            officeTitle: currentOffice,
            bodyName: null,
            seat: null,
            role: null,
            holder,
            printedTitle: currentOffice,
          });
          pendingTown[c] = null;
        }
      }
    }
  }
  return out;
}

/** Rice County KS PDF: `Township | Position | First | Last`. */
export function parseKsRicePdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const row of page) {
      const unitCol = bandText(row, 0, 210);
      const posCol = bandText(row, 210, 315);
      const firstCol = bandText(row, 315, 450);
      const lastCol = bandText(row, 450, 580);
      if (unitCol === '' || /^TOWNSHIPS$/iu.test(unitCol)) continue;
      const unitName = normalizePlainsUnitName(unitCol, 'township');
      const classified = classifyPlainsOffice(posCol, 'township', 'KS');
      if (unitName === '' || classified === null) continue;
      const holder = parsePlainsPersonName(`${firstCol} ${lastCol}`);
      if (holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: posCol,
      });
    }
  }
  return out;
}

/** Harvey County KS PDF: `TWP | Position | First | MI | Last`. */
export function parseKsHarveyPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  for (const page of pages) {
    for (const row of page) {
      const unitCol = bandText(row, 20, 98);
      const posCol = bandText(row, 98, 152);
      const nameCol = bandText(row, 152, 325);
      if (/^TWP$/iu.test(unitCol) || /Database\.xlsx/iu.test(fullLineText(row))) continue;
      if (unitCol !== '') currentUnit = normalizePlainsUnitName(unitCol, 'township');
      if (currentUnit === '' || posCol === '' || nameCol === '') continue;
      const classified = classifyPlainsOffice(posCol, 'township', 'KS');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;
      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: posCol,
      });
    }
  }
  return out;
}

/** Dickinson County KS PDF: unit name sits vertically centered on the Treasurer (middle) line. */
export function parseKsDickinsonPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  type Triplet = {
    unitParts: string[];
    entries: { title: string; termEnd: string | null; name: string }[];
  };
  const triplets: Triplet[] = [];
  let current: Triplet | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /DICKINSON\s+COUNTY|4\s+YEAR\s+TERMS|^20\d{2}$/iu.test(full)) {
        continue;
      }
      const leftUnit = bandText(row, 10, 92);
      const roleCol = bandText(row, 92, 182);
      const nameCol = bandText(row, 182, 308);

      if (/^TRUSTEE\b/iu.test(roleCol)) {
        current = { unitParts: [], entries: [] };
        triplets.push(current);
      }
      if (current === null) continue;
      if (leftUnit !== '') current.unitParts.push(leftUnit);

      if (/^(?:TRUSTEE|TREASURER|CLERK)\b/iu.test(roleCol)) {
        const yearMatch = /\((20\d{2})\)/u.exec(roleCol);
        const title = words(roleCol.replace(/\([^)]*\)/gu, ''));
        const termEnd = yearMatch?.[1]
          ? title.toUpperCase() === 'CLERK' && yearMatch[1] === '2026'
            ? KS_CLERK_PRIOR_TERM_END
            : yearMatch[1] === '2028'
              ? KS_TRUSTEE_TREASURER_TERM_END
              : yearMatch[1]
          : null;
        if (nameCol !== '') {
          current.entries.push({ title, termEnd, name: nameCol });
        }
      }
    }
  }

  for (const t of triplets) {
    const unitName = normalizePlainsUnitName(t.unitParts.join(' '), 'township');
    if (unitName === '') continue;
    for (const e of t.entries) {
      const classified = classifyPlainsOffice(e.title, 'township', 'KS');
      const holder = parsePlainsPersonName(e.name);
      if (classified === null || holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: e.title,
        termEnd: e.termEnd,
      });
    }
  }
  return out;
}

/** Riley County KS PDF: `Township | Position | Officer | ... | Expires: January 2027/2029`. */
export function parseKsRileyPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const row of page) {
      const unitCol = bandText(row, 30, 134);
      const posCol = bandText(row, 134, 200);
      const nameCol = bandText(row, 200, 312);
      const expCol = bandText(row, 645, 760);
      if (unitCol === '' || /^Township$/iu.test(unitCol)) continue;
      const unitName = normalizePlainsUnitName(unitCol, 'township');
      const classified = classifyPlainsOffice(posCol, 'township', 'KS');
      const holder = parsePlainsPersonName(nameCol);
      if (unitName === '' || classified === null || holder === null) continue;
      const parsedExp = parsePlainsTermEnd(expCol);
      const termEnd =
        classified.officeTitle === 'Clerk' && parsedExp === '2027-01'
          ? KS_CLERK_PRIOR_TERM_END
          : parsedExp;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: posCol,
        termEnd,
      });
    }
  }
  return out;
}

/** Wabaunsee County KS PDF: `ALMA TOWNSHIP` heading + `Trustee|Treas|Clerk | Name`. */
export function parseKsWabaunseePdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^Effective\b/iu.test(full) || /^Position\s+Name/iu.test(full)) continue;
      const headBand = bandText(row, 10, 150);
      if (/\bTOWNSHIP$/iu.test(headBand)) {
        currentUnit = normalizePlainsUnitName(headBand, 'township');
        continue;
      }
      if (currentUnit === '') continue;
      const posCol = bandText(row, 10, 56);
      const nameCol = bandText(row, 56, 150);
      if (posCol === '' || nameCol === '') continue;
      const classified = classifyPlainsOffice(posCol, 'township', 'KS');
      const holder = parsePlainsPersonName(nameCol);
      if (classified === null || holder === null) continue;
      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: posCol,
      });
    }
  }
  return out;
}

/** Brown County KS Townships PDF: `HAMLIN` heading + `Trustee|Treasurer|Clerk | Name`. */
export function parseKsBrownTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  for (const page of pages) {
    for (const row of page) {
      const left = bandText(row, 30, 140);
      const nameCol = bandText(row, 140, 240);
      if (
        left === '' ||
        /^\d{2}\/\d{2}\/20\d{2}$/u.test(left) ||
        /TOWNSHIP\s+OFFICERS|Elected\s+20/iu.test(fullLineText(row))
      ) {
        continue;
      }
      if (
        (nameCol === '' || /^Send\s+all\b/iu.test(nameCol)) &&
        /^[A-Z][A-Z .'-]{2,}$/u.test(left) &&
        !/^(?:TRUSTEE|TREASURER|CLERK)$/iu.test(left)
      ) {
        currentUnit = normalizePlainsUnitName(left, 'township');
        continue;
      }
      if (currentUnit === '' || nameCol === '') continue;
      const classified = classifyPlainsOffice(left, 'township', 'KS');
      const holder = parsePlainsPersonName(nameCol);
      if (classified === null || holder === null) continue;
      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: left,
      });
    }
  }
  return out;
}

/** Brown County KS Cities PDF: `CITY | TERM | OFFICE | NAME`. */
export function parseKsBrownCitiesPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentCity = '';
  let currentOffice = '';
  for (const page of pages) {
    for (const row of page) {
      const cityCol = bandText(row, 25, 92);
      const termCol = bandText(row, 92, 148);
      const officeCol = bandText(row, 148, 228);
      const nameCol = bandText(row, 228, 336);

      if (/^CITY$/iu.test(cityCol) || /^\d{1,2}\/\d{1,2}\/20\d{2}$/u.test(cityCol)) continue;
      if (
        cityCol !== '' &&
        !/^\(appointed\)$/iu.test(cityCol) &&
        /^[A-Z][A-Z .'-]{2,}$/u.test(cityCol)
      ) {
        currentCity = normalizePlainsUnitName(cityCol, 'city');
        currentOffice = '';
      }
      if (currentCity === '') continue;
      if (officeCol !== '') currentOffice = officeCol;
      if (currentOffice === '' || nameCol === '' || /@/u.test(nameCol)) continue;

      const classified = classifyPlainsOffice(currentOffice, 'city', 'KS');
      if (classified === null) continue;
      const holder = parsePlainsPersonName(nameCol);
      if (holder === null) continue;
      out.push({
        unitName: currentCity,
        unitKind: 'city',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: null,
        role: classified.role,
        holder,
        printedTitle: currentOffice,
        termEnd: parsePlainsTermEnd(termCol),
      });
    }
  }
  return out;
}

/** Allen County KS PDF: `COTTAGE GROVE TOWNSHIP FOR 2023 to 2026` + `CLERK:` + next-line Name. */
export function parseKsAllenPdf(pages: readonly (readonly PdfLine[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let currentTermEnd: string | null = null;
  let pendingOffice: 'Trustee' | 'Treasurer' | 'Clerk' | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^ALLEN\s+COUNTY/iu.test(full) || /dissolved/iu.test(full)) continue;
      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP\b(.*)$/iu.exec(full);
      if (twpMatch?.[1]) {
        currentUnit = normalizePlainsUnitName(twpMatch[1], 'township');
        const range = /20\d{2}\s+to\s+(20\d{2})/iu.exec(twpMatch[2] ?? '');
        currentTermEnd = range?.[1]
          ? range[1] === '2026'
            ? KS_CLERK_PRIOR_TERM_END
            : range[1] === '2028'
              ? KS_TRUSTEE_TREASURER_TERM_END
              : range[1]
          : null;
        pendingOffice = null;
        continue;
      }
      if (currentUnit === '') continue;

      const roleMatch = /^(CLERK|TRUSTEE|TREASURER):$/iu.exec(full);
      if (roleMatch?.[1]) {
        const lower = roleMatch[1].toLowerCase();
        pendingOffice = lower === 'clerk' ? 'Clerk' : lower === 'trustee' ? 'Trustee' : 'Treasurer';
        continue;
      }
      if (pendingOffice !== null) {
        const holder = parsePlainsPersonName(full);
        if (holder !== null) {
          out.push({
            unitName: currentUnit,
            unitKind: 'township',
            officeTitle: pendingOffice,
            bodyName: null,
            seat: null,
            role: null,
            holder,
            printedTitle: pendingOffice,
            termEnd: currentTermEnd,
          });
        }
        pendingOffice = null;
      }
    }
  }
  return out;
}

/** Leavenworth County KS PDF: 3 officer names appear on the line directly above the township name. */
export function parseKsLeavenworthPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let prevNames: { trustee: string; treasurer: string; clerk: string } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^TOWNSHIP\s+OFFICERS|^As\s+of\b|^TOWNSHIP\s+TRUSTEE/iu.test(full)) {
        continue;
      }
      const unitCol = bandText(row, 20, 145);
      const trusteeCol = bandText(row, 145, 282);
      const treasurerCol = bandText(row, 282, 425);
      const clerkCol = bandText(row, 425, 620);

      if (unitCol !== '' && prevNames !== null) {
        const unitName = normalizePlainsUnitName(unitCol, 'township');
        if (unitName !== '') {
          const pairs: readonly (readonly ['Trustee' | 'Treasurer' | 'Clerk', string])[] = [
            ['Trustee', prevNames.trustee],
            ['Treasurer', prevNames.treasurer],
            ['Clerk', prevNames.clerk],
          ];
          for (const [office, raw] of pairs) {
            const holder = parsePlainsPersonName(raw);
            if (holder !== null) {
              out.push({
                unitName,
                unitKind: 'township',
                officeTitle: office,
                bodyName: null,
                seat: null,
                role: null,
                holder,
                printedTitle: office,
              });
            }
          }
        }
        prevNames = null;
        continue;
      }

      if (
        unitCol === '' &&
        !/\d{3}[-.\s]\d{3}|@|,\s*KS\b|^\d+\s+/iu.test(
          `${trusteeCol} ${treasurerCol} ${clerkCol}`,
        ) &&
        (trusteeCol !== '' || treasurerCol !== '' || clerkCol !== '')
      ) {
        // Only capture plausible person-name lines (skip superscript fragments like `st`, `th`, `nd`).
        const hasPerson = [trusteeCol, treasurerCol, clerkCol].some(
          (c) => parsePlainsPersonName(c) !== null,
        );
        if (hasPerson) {
          prevNames = { trustee: trusteeCol, treasurer: treasurerCol, clerk: clerkCol };
        }
      }
    }
  }
  return out;
}

/** Atchison County KS Townships PDF: `Benton Township 69.5 Road Miles` + `Office | Name`. */
export function parseKsAtchisonTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let inOfficers = false;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '') continue;
      if (/\bTownship\b/iu.test(full) && /Road\s+Miles/iu.test(full)) {
        currentUnit = normalizePlainsUnitName(full, 'township');
        inOfficers = true;
        continue;
      }
      if (/^Emergency\s+Contact|^Additional\s+Workers|^Meeting\s+Location/iu.test(full)) {
        inOfficers = false;
        continue;
      }
      if (!inOfficers || currentUnit === '') continue;

      const officeCol = bandText(row, 40, 108);
      const nameCol = bandText(row, 108, 198);
      if (/^Office$/iu.test(officeCol) || officeCol === '' || nameCol === '') continue;
      const classified = classifyPlainsOffice(officeCol, 'township', 'KS');
      const holder = parsePlainsPersonName(nameCol);
      if (classified === null || holder === null) continue;
      out.push({
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: officeCol,
      });
    }
  }
  return out;
}

/** Atchison County KS Third Class Cities HTML: `<h2>` city heading + table (`Title | Name`). */
export function parseKsAtchisonCitiesHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('table').each((_idx, tbl) => {
    const rawHeading = words(
      $(tbl).prevAll('header, h2, h3, h4').first().text() ||
        $(tbl).parent().prevAll('header, h2, h3, h4').first().text(),
    );
    if (rawHeading === '' || !/city/iu.test(rawHeading)) return;
    const unitName = normalizePlainsUnitName(rawHeading, 'city');
    if (unitName === '') return;

    let lastTitle = '';
    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 2) return;
        const c0 = cells[0] ?? '';
        const c1 = cells[1] ?? '';
        if (/^title$/iu.test(c0) && /^name$/iu.test(c1)) return;
        if (c0 !== '' && !/^(?:city\s+superintendent|city\s+clerk|city\s+treasurer)$/iu.test(c0)) {
          const maybe = classifyPlainsOffice(c0, 'city', 'KS');
          if (maybe !== null) {
            lastTitle = c0;
            const holder = parsePlainsPersonName(c1);
            if (holder !== null) {
              out.push({
                unitName,
                unitKind: 'city',
                officeTitle: maybe.officeTitle,
                bodyName: maybe.bodyName,
                seat: null,
                role: maybe.role,
                holder,
                printedTitle: c0,
              });
            }
            return;
          }
          // Some rows put name in col0 when title cell was omitted (e.g., `Ryan Callahan | City Superintendent`)
          if (classifyPlainsOffice(c1, 'city', 'KS') === null && lastTitle !== '') {
            // Skip superintendent rows
            if (/superintendent|clerk|treasurer/iu.test(c1)) return;
            const classified = classifyPlainsOffice(lastTitle, 'city', 'KS');
            const holder = parsePlainsPersonName(c0);
            if (classified !== null && holder !== null) {
              out.push({
                unitName,
                unitKind: 'city',
                officeTitle: classified.officeTitle,
                bodyName: classified.bodyName,
                seat: null,
                role: classified.role,
                holder,
                printedTitle: lastTitle,
              });
            }
          }
        }
      });
  });
  return out;
}

/** Greenwood County KS HTML: parent sibling heading (`Bachelor Township`) + table (`Trustee: | Name`). */
export function parseKsGreenwoodHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('table').each((_idx, tbl) => {
    const rawHeading = words($(tbl).parent().prevAll('div, h2, h3, h4').first().text());
    if (!/\bTownship$/iu.test(rawHeading)) return;
    const unitName = normalizePlainsUnitName(rawHeading, 'township');
    if (unitName === '') return;

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 2) return;
        const role = (cells[0] ?? '').replace(/:$/u, '');
        const name = cells[1] ?? '';
        const classified = classifyPlainsOffice(role, 'township', 'KS');
        const holder = parsePlainsPersonName(name);
        if (classified === null || holder === null) return;
        out.push({
          unitName,
          unitKind: 'township',
          officeTitle: classified.officeTitle,
          bodyName: null,
          seat: null,
          role: null,
          holder,
          printedTitle: role,
        });
      });
  });
  return out;
}

/** Rooks County KS HTML: numbered townships (`Township Number 1: Trustee - Name Treasurer - Name Clerk - Name`). */
export function parseKsRooksHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  $('script, style, noscript').remove();
  const text = words($('body').text());
  const out: CandidatePlainsRow[] = [];

  // Scope strictly to the Township Boards section before Cemetery Boards.
  const sectionMatch = /Township\s+Boards([\s\S]*?)(?:Cemetery\s+Boards|Contact\s+Us|$)/iu.exec(
    text,
  );
  const body = sectionMatch?.[1] ?? text;

  const twpMatches = [
    ...body.matchAll(
      /Township\s+(?:Number\s+)?(\d{1,2})\s*:([\s\S]*?)(?=Township\s+(?:Number\s+)?\d{1,2}\s*:|$)/giu,
    ),
  ];
  for (const m of twpMatches) {
    const num = m[1];
    const chunk = words(m[2] ?? '');
    if (!num || chunk === '') continue;
    const unitName = `Township No. ${num}`;
    const roleMatches = [
      ...chunk.matchAll(
        /(Trustee|Treasurer|Clerk)\s*[-–—:]\s*([A-Za-z .'-]+?)(?=\s*(?:Trustee|Treasurer|Clerk)\s*[-–—:]|$)/giu,
      ),
    ];
    for (const rm of roleMatches) {
      const role = words(rm[1] ?? '');
      const name = words(rm[2] ?? '');
      const classified = classifyPlainsOffice(role, 'township', 'KS');
      const holder = parsePlainsPersonName(name);
      if (classified === null || holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: role,
      });
    }
  }
  return out;
}

/** Chase County KS legacy `.xls`: matrix sheet `Township Officers` with `Clerk (2026-2030)` winners. */
export function parseKsChaseXlsRows(rows: readonly (readonly string[])[]): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const row of rows) {
    const rawUnit = words(row[0] ?? '');
    if (
      rawUnit === '' ||
      /^TOWNSHIP(?:\s+OFFICERS)?$/iu.test(rawUnit) ||
      /^TERM\b/iu.test(rawUnit)
    ) {
      continue;
    }
    const unitName = normalizePlainsUnitName(rawUnit, 'township');
    if (unitName === '' || /\d/u.test(unitName)) continue;

    const specs: readonly {
      readonly col: number;
      readonly office: 'Trustee' | 'Treasurer' | 'Clerk';
      readonly termStart: string | null;
      readonly termEnd: string;
    }[] = [
      { col: 2, office: 'Trustee', termStart: null, termEnd: KS_TRUSTEE_TREASURER_TERM_END },
      { col: 3, office: 'Treasurer', termStart: null, termEnd: KS_TRUSTEE_TREASURER_TERM_END },
      {
        col: 4,
        office: 'Clerk',
        termStart: KS_CLERK_HANDOVER_DATE,
        termEnd: KS_CLERK_NEW_TERM_END,
      },
    ];
    for (const spec of specs) {
      const holder = parsePlainsPersonName(row[spec.col] ?? '');
      if (holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: spec.office,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: spec.office,
        termStart: spec.termStart,
        termEnd: spec.termEnd,
      });
    }
  }
  return out;
}

/** Thomas County KS School Boards HTML: `<h2>USD 314 - Brewster Schools</h2>` + `Member | Term Start | Term End`. */
export function parseKsThomasSchoolsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('table').each((_idx, tbl) => {
    const rawHeading = words(
      $(tbl).prevAll('header, h2, h3, h4').first().text() ||
        $(tbl).parent().prevAll('header, h2, h3, h4').first().text(),
    );
    if (!/\bUSD\s+\d+/iu.test(rawHeading)) return;
    const unitName = normalizePlainsUnitName(rawHeading, 'school_district');

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .map((_cIdx, td) => words($(td).text()))
          .get();
        if (cells.length < 3) return;
        if (/^member$/iu.test(cells[0] ?? '')) return;
        const holder = parsePlainsPersonName(cells[0] ?? '');
        const termEnd = parsePlainsTermEnd(cells[2] ?? '');
        if (holder === null) return;
        out.push({
          unitName,
          unitKind: 'school_district',
          officeTitle: 'Board Member',
          bodyName: 'School Board',
          seat: null,
          role: null,
          holder,
          printedTitle: 'Member',
          termEnd,
        });
      });
  });
  return out;
}

/** Marshall County KS HTML matrix (`Township | Trustee | Treasurer | Clerk`) — held when undated. */
export function parseKsMarshallHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .find('td, th')
      .map((_cIdx, td) => words($(td).text()))
      .get();
    if (cells.length < 4) return;
    const rawUnit = cells[0] ?? '';
    if (rawUnit === '' || /^township$/iu.test(rawUnit) || /^trustee$/iu.test(cells[1] ?? ''))
      return;
    const unitName = normalizePlainsUnitName(rawUnit, 'township');
    const roles: readonly ['Trustee' | 'Treasurer' | 'Clerk', number][] = [
      ['Trustee', 1],
      ['Treasurer', 2],
      ['Clerk', 3],
    ];
    for (const [office, colIdx] of roles) {
      const holder = parsePlainsPersonName(cells[colIdx] ?? '');
      if (holder === null) continue;
      out.push({
        unitName,
        unitKind: 'township',
        officeTitle: office,
        bodyName: null,
        seat: null,
        role: null,
        holder,
        printedTitle: office,
      });
    }
  });
  return out;
}

// ============================================================================
// UNIFIED DISPATCH FOR `plains_county_book`
// ============================================================================

async function readAllXlsxSheets(
  bytes: Buffer,
): Promise<Map<string, (string | number | boolean | null)[][]>> {
  const bySheet = new Map<string, (string | number | boolean | null)[][]>();
  for await (const row of readXlsxSheets(Readable.from([bytes]), {})) {
    const list = bySheet.get(row.sheet) ?? [];
    list.push([...row.values]);
    bySheet.set(row.sheet, list);
  }
  return bySheet;
}

/**
 * Pure-bytes parser for a configured `plains_county_book` directory entry.
 * Enforces proven-freshness checks BEFORE emitting any holder row so undated or stale editions
 * cleanly return zero names.
 */
export async function parsePlainsCountyDirectoryBytes(input: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly bytes: Buffer;
  readonly sourceUrl: string;
  readonly readOn: string;
}): Promise<PlainsParseResult> {
  const { entry, bytes, sourceUrl, readOn } = input;
  const dir = entry.directory;

  // Directories whose per-row terms prove currency even when the page omits a top banner date.
  const hasExplicitRowTermEnds =
    dir === 'nd-pembina-townships-directory' ||
    dir === 'ks-thomas-school-boards' ||
    dir === 'ks-riley-townships-directory' ||
    dir === 'ks-dickinson-townships-directory' ||
    dir === 'ks-allen-townships-directory' ||
    dir === 'ks-chase-townships-directory' ||
    MIDWEST_PLAINS_EXPLICIT_TERM_DIRS.has(dir);

  const docDate = extractEmbeddedDocumentDate({
    format: entry.format,
    bytes,
    readOn,
    directory: dir,
  });
  const freshness = resolvePlainsFreshness({
    entry,
    documentDate: docDate,
    readOn,
    hasExplicitRowTermEnds,
  });

  if (!freshness.ok) {
    return {
      rows: [],
      unreadLines: [],
      heldBackUnits: [],
      heldTurnoverRows: 0,
      expiredTermRows: 0,
      freshnessBlocked: freshness.reason,
    };
  }

  let candidates: CandidatePlainsRow[] = [];
  const unreadLines: string[] = [];

  if (entry.format === 'pdf') {
    if (!isPdfBytes(bytes)) {
      return {
        rows: [],
        unreadLines: [],
        heldBackUnits: [],
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        freshnessBlocked: null,
      };
    }
    const pages = await pdfPageLines(bytes);
    switch (dir) {
      case 'ks-cowley-townships-directory':
        candidates = parsePlainsMatrixPdf(pages, {
          unitBand: [0, 95],
          columns: [
            {
              minX: 95,
              maxX: 295,
              printedTitle: 'Trustee',
              officeTitle: 'Trustee',
              bodyName: null,
              role: null,
            },
            {
              minX: 295,
              maxX: 465,
              printedTitle: 'Treasurer',
              officeTitle: 'Treasurer',
              bodyName: null,
              role: null,
            },
            {
              minX: 465,
              maxX: 650,
              printedTitle: 'Clerk',
              officeTitle: 'Clerk',
              bodyName: null,
              role: null,
            },
          ],
          skipLineRe: /^TRUSTEE\s+TREASURER\s+CLERK$/iu,
        });
        break;
      case 'ks-pottawatomie-townships-directory':
        candidates = parsePlainsMatrixPdf(pages, {
          unitBand: [150, 218],
          columns: [
            {
              minX: 218,
              maxX: 312,
              printedTitle: 'Trustee',
              officeTitle: 'Trustee',
              bodyName: null,
              role: null,
            },
            {
              minX: 312,
              maxX: 382,
              printedTitle: 'Clerk',
              officeTitle: 'Clerk',
              bodyName: null,
              role: null,
            },
            {
              minX: 382,
              maxX: 520,
              printedTitle: 'Treasurer',
              officeTitle: 'Treasurer',
              bodyName: null,
              role: null,
            },
          ],
          skipLineRe: /^Township\s+Boards|^TOWNSHIP\s+TRUSTEE/iu,
        });
        break;
      case 'sd-codington-townships-directory':
        candidates = parsePlainsMatrixPdf(pages, {
          unitBand: [0, 102],
          columns: [
            {
              minX: 102,
              maxX: 218,
              printedTitle: 'Chairman',
              officeTitle: 'Supervisor',
              bodyName: 'Board of Supervisors',
              role: 'Chair',
            },
            {
              minX: 218,
              maxX: 336,
              printedTitle: 'Supervisor',
              officeTitle: 'Supervisor',
              bodyName: 'Board of Supervisors',
              role: null,
            },
            {
              minX: 336,
              maxX: 446,
              printedTitle: 'Supervisor',
              officeTitle: 'Supervisor',
              bodyName: 'Board of Supervisors',
              role: null,
            },
            {
              minX: 446,
              maxX: 556,
              printedTitle: 'Clerk',
              officeTitle: 'Clerk',
              bodyName: null,
              role: null,
            },
            {
              minX: 556,
              maxX: 700,
              printedTitle: 'Treasurer',
              officeTitle: 'Treasurer',
              bodyName: null,
              role: null,
            },
          ],
          skipLineRe: /CODINGTON\s+COUNTY|^TOWNSHIP\s+CHAIRMAN/iu,
        });
        break;
      case 'nd-cavalier-local-directory':
        candidates = parseNdCavalierPdf(pages);
        break;
      case 'nd-traill-local-directory':
        candidates = parseNdTraillPdf(pages);
        break;
      case 'nd-foster-townships-directory':
        candidates = parseNdFosterPdf(pages);
        break;
      case 'nd-burleigh-townships-directory':
        candidates = parseNdBurleighPdf(pages);
        break;
      case 'nd-lamoure-townships-directory':
        candidates = parseNdLaMourePdf(pages);
        break;
      case 'nd-adams-townships-directory':
        candidates = parseNdAdamsPdf(pages);
        break;
      case 'nd-nelson-townships-directory':
        candidates = parseNdNelsonPdf(pages);
        break;
      case 'nd-mclean-school-boards':
        candidates = parseNdMcLeanSchoolsPdf(pages);
        break;
      case 'sd-yankton-townships-directory':
        candidates = parseSdYanktonPdf(pages);
        break;
      case 'sd-brown-townships-directory':
        candidates = parseSdBrownPdf(pages);
        break;
      case 'ks-mcpherson-townships-directory':
        candidates = parseKsMcPhersonPdf(pages);
        break;
      case 'ks-rice-townships-directory':
        candidates = parseKsRicePdf(pages);
        break;
      case 'ks-harvey-townships-directory':
        candidates = parseKsHarveyPdf(pages);
        break;
      case 'ks-dickinson-townships-directory':
        candidates = parseKsDickinsonPdf(pages);
        break;
      case 'ks-riley-townships-directory':
        candidates = parseKsRileyPdf(pages);
        break;
      case 'ks-wabaunsee-townships-directory':
        candidates = parseKsWabaunseePdf(pages);
        break;
      case 'ks-brown-townships-directory':
        candidates = parseKsBrownTownshipsPdf(pages);
        break;
      case 'ks-brown-cities-directory':
        candidates = parseKsBrownCitiesPdf(pages);
        break;
      case 'ks-allen-townships-directory':
        candidates = parseKsAllenPdf(pages);
        break;
      case 'ks-leavenworth-townships-directory':
        candidates = parseKsLeavenworthPdf(pages);
        break;
      case 'ks-atchison-townships-directory':
        candidates = parseKsAtchisonTownshipsPdf(pages);
        break;
      default: {
        const extra = parseMidwestPlainsPdf(dir, pages);
        if (extra !== null) candidates = extra;
        break;
      }
    }
  } else if (entry.format === 'xlsx') {
    const sheets = await readAllXlsxSheets(bytes);
    const firstSheet = [...sheets.values()][0] ?? [];
    switch (dir) {
      case 'nd-ransom-townships-directory':
        candidates = parsePlainsTabularGrid(firstSheet, {
          state: 'ND',
          unitKind: 'township',
          unitCol: 0,
          nameCols: [1, 2],
          titleCol: 7,
          fillDownUnit: true,
          allowRansomShortAbbrev: true,
        });
        break;
      case 'nd-steele-townships-directory':
        candidates = parsePlainsTabularGrid(firstSheet, {
          state: 'ND',
          unitKind: 'township',
          unitCol: 0,
          nameCols: [3, 2],
          titleCol: 1,
          fillDownUnit: true,
        });
        break;
      case 'nd-sheridan-local-directory':
        candidates = parseNdSheridanXlsxRows(firstSheet);
        break;
      case 'sd-brule-townships-directory': {
        const updated = sheets.get('Updated Township Contacts') ?? [...sheets.values()][1] ?? [];
        candidates = parseSdBruleXlsxRows(updated);
        break;
      }
      case 'sd-moody-townships-directory':
        candidates = parseSdMoodyXlsxRows(firstSheet);
        break;
      default:
        break;
    }
  } else if (entry.format === 'xls') {
    const wb = extractXlsWorkbook(bytes);
    const firstSheet = wb.sheets[0]?.rows ?? [];
    switch (dir) {
      case 'ks-doniphan-townships-directory':
        candidates = parsePlainsTabularGrid(firstSheet, {
          state: 'KS',
          unitKind: 'township',
          unitCol: 0,
          nameCols: [3],
          titleCol: 1,
          fillDownUnit: true,
        });
        break;
      case 'ks-doniphan-cities-directory':
        candidates = parsePlainsTabularGrid(firstSheet, {
          state: 'KS',
          unitKind: 'city',
          unitCol: 0,
          nameCols: [2],
          titleCol: 1,
          fillDownUnit: true,
          fillDownTitle: true,
        });
        break;
      case 'ks-chase-townships-directory':
        candidates = parseKsChaseXlsRows(firstSheet);
        break;
      default:
        break;
    }
  } else if (entry.format === 'doc') {
    const text = extractDocText(bytes);
    if (dir === 'nd-bottineau-townships-directory') {
      candidates = parseNdBottineauDocText(text, 'township');
    } else if (dir === 'nd-bottineau-cities-directory') {
      candidates = parseNdBottineauDocText(text, 'city');
    }
  } else if (entry.format === 'html') {
    const html = bytes.toString('utf8');
    switch (dir) {
      case 'nd-williams-townships-directory':
        candidates = parseNdWilliamsHtml(html, 'township');
        break;
      case 'nd-williams-cities-directory':
        candidates = parseNdWilliamsHtml(html, 'city');
        break;
      case 'nd-divide-townships-directory':
        candidates = parseNdDivideTabsHtml(html);
        break;
      case 'nd-richland-cities-directory':
        candidates = parseNdRichlandHtml(html, 'city');
        break;
      case 'nd-richland-townships-directory':
        candidates = parseNdRichlandHtml(html, 'township');
        break;
      case 'nd-pembina-townships-directory':
        candidates = parseNdPembinaHtml(html);
        break;
      case 'sd-hamlin-townships-directory':
        candidates = parseSdHamlinHtml(html);
        break;
      case 'sd-mcpherson-townships-directory':
        candidates = parseSdMcPhersonHtml(html);
        break;
      case 'ks-greenwood-townships-directory':
        candidates = parseKsGreenwoodHtml(html);
        break;
      case 'ks-rooks-townships-directory':
        candidates = parseKsRooksHtml(html);
        break;
      case 'ks-atchison-cities-directory':
        candidates = parseKsAtchisonCitiesHtml(html);
        break;
      case 'ks-thomas-school-boards':
        candidates = parseKsThomasSchoolsHtml(html);
        break;
      case 'ks-marshall-townships-directory':
        candidates = parseKsMarshallHtml(html);
        break;
      default: {
        const extra = parseMidwestPlainsHtml(dir, html);
        if (extra !== null) candidates = extra;
        break;
      }
    }
  }

  return finalizePlainsCandidates({
    entry,
    candidates,
    unreadLines,
    sourceUrl,
    readOn,
    editionDate: freshness.editionDate,
    undated: freshness.undated,
  });
}

/**
 * Networked entry point for `plains_county_book` entries in `data/county-local-directories.yaml`.
 * Streams the official document transiently in memory, enforces the proven-freshness guard, and
 * returns a zero-PII `DirectoryRead`.
 */
export async function readPlainsCountyDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  const targetUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, targetUrl, entry.state, entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  // Multi-page same-host crawl for Franklin County KS cities (`/499/Cities`).
  if (entry.directory === 'ks-franklin-cities-directory') {
    const freshness = resolvePlainsFreshness({
      entry,
      hasExplicitRowTermEnds: true,
    });
    if (!freshness.ok) {
      return { kind: 'deferred', directory: entry.directory };
    }
    const links = extractKsFranklinCityLinks(fetched.bytes.toString('utf8'), fetched.finalUrl);
    if (links.length === 0) {
      return { kind: 'not_found', directory: entry.directory, url: fetched.finalUrl };
    }
    const allCandidates: CandidatePlainsRow[] = [];
    let documents = 1;
    for (const cityUrl of links) {
      const sub = await streamTransient(ctx, cityUrl, entry.state, entry.max_bytes ?? undefined);
      if (sub.kind !== 'ok') continue;
      documents += 1;
      allCandidates.push(...parseKsFranklinCityPageHtml(sub.bytes.toString('utf8')));
    }
    const finalized = finalizePlainsCandidates({
      entry,
      candidates: allCandidates,
      unreadLines: [],
      sourceUrl: fetched.finalUrl,
      readOn,
      editionDate: freshness.editionDate,
    });
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      finalized.rows,
      documents,
      finalized.unreadLines,
    );
  }

  const parsed = await parsePlainsCountyDirectoryBytes({
    entry,
    bytes: fetched.bytes,
    sourceUrl: fetched.finalUrl,
    readOn,
  });

  if (parsed.freshnessBlocked !== null) {
    return { kind: 'deferred', directory: entry.directory };
  }

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    parsed.rows,
    1,
    parsed.unreadLines,
    {
      audit: {
        placesPrinted: parsed.placesPrinted ?? 0,
        rowsHeld: parsed.heldTurnoverRows + parsed.expiredTermRows + parsed.heldBackUnits.length,
      },
    },
  );
}

// ============================================================================
// CR-72: DAKOTA TOWNSHIP LOCAL NOMINATIONS, WITHDRAWALS, RESULTS, MISSED-MEETING
// & RESIDENT-ELECTION GUARDS, AND AUTHORITATIVE EDITION SELECTION
// ============================================================================

export type DakotaTownshipEventKind =
  | 'published_schedule'
  | 'pre_meeting_submission'
  | 'withdrawal'
  | 'floor_nominations'
  | 'ballot_result'
  | 'no_nominations'
  | 'audit_meeting'
  | 'dated_service_signature'
  | 'auditor_packet_submission';

export type DakotaTownshipEventObservation = {
  readonly township: string;
  readonly eventKind: DakotaTownshipEventKind;
  readonly eventDate: string | null;
  readonly firstObservedDate: string | null;
  readonly role: string | null;
  readonly termYears: number | null;
  readonly personName: string | null;
  readonly voteCount: number | null;
  readonly isDraft: boolean;
  readonly status:
    | 'scheduled_only'
    | 'observed_submission'
    | 'resolved_withdrawal'
    | 'unresolved_withdrawal'
    | 'nominated'
    | 'reported_result'
    | 'unresolved_outcome'
    | 'non_election'
    | 'dated_service'
    | 'packet_locator_only';
  readonly infersUnopposed: false;
  readonly promotesMeetingClerk: false;
  readonly infersVacancyFromSilence: false;
};

export type DakotaRoleEligibilityDecision = {
  readonly role: string;
  readonly disposition: 'eligible_elected' | 'hold';
  readonly reason:
    | 'resident_elected_statutory'
    | 'landowner_only_hold'
    | 'statutory_authority_conflict'
    | 'assessor_method_unknown'
    | 'ex_officio_overlap_excluded';
  readonly requiresResidentElectionProof: boolean;
};

/**
 * Selects the single authoritative Ransom County officer source (dated XLSX workbook over
 * undated HTML table). Never unions dated and undated lists together.
 */
export function selectAuthoritativeRansomEdition<
  T extends { readonly format: 'xlsx' | 'html'; readonly editionDate: string | null },
>(sources: readonly T[]): T | null {
  const datedXlsx = sources
    .filter((s) => s.format === 'xlsx' && s.editionDate !== null)
    .sort((a, b) => (b.editionDate ?? '').localeCompare(a.editionDate ?? ''));
  if (datedXlsx[0]) return datedXlsx[0];
  const anyDated = sources
    .filter((s) => s.editionDate !== null)
    .sort((a, b) => (b.editionDate ?? '').localeCompare(a.editionDate ?? ''));
  return anyDated[0] ?? null;
}

/**
 * True when a Dakota township officer return PDF/form is a blank template (e.g., Dickey County
 * blank `Certification_of_Officers.pdf`) that must be rejected as evidence.
 */
export function isBlankDakotaOfficerReturnForm(text: string): boolean {
  const cleaned = words(text);
  if (cleaned === '') return true;
  const hasFormTitle =
    /\b(?:certification\s+of\s+(?:township\s+)?officers|township\s+officers?\s+return|f-?66\s*\(nd-?3\))\b/iu.test(
      cleaned,
    );
  const blankLineCount = (text.match(/_{4,}|\.{6,}/gu) ?? []).length;
  const hasDatedPersonEntry =
    /\b(?:supervisor|clerk|treasurer)\s*[:|-]\s*[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/u.test(cleaned);
  return hasFormTitle && blankLineCount >= 2 && !hasDatedPersonEntry;
}

function normalizeDakotaNameExact(raw: string): string {
  return words(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[.,'"’`]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Reconciles Dakota township local meeting events (nominations, pre-meeting submissions,
 * withdrawals, multi-ballot results, no-nomination outcomes, audit meetings, mill levies, and
 * dated service signatures).
 *
 * Enforces:
 * - Same candidate nominated on both 3-year and 2-year remainder ballots stays distinct (preserves
 *   every candidacy observation and each separate term result).
 * - A withdrawal whose spelling does not EXACTLY match a listed nominee stays `unresolved_withdrawal`
 *   (no fuzzy merge!).
 * - Zero clerk nominations (e.g., Gibbs) stays `unresolved_outcome` (never promotes the meeting
 *   clerk or infers a vacancy from silence).
 * - Mill levy votes and audit meetings never create person/election rows.
 */
export function reconcileDakotaTownshipEvents(input: {
  readonly township: string;
  readonly firstObservedDate: string | null;
  readonly records: readonly {
    readonly eventKind: DakotaTownshipEventKind | 'mill_levy';
    readonly eventDate: string | null;
    readonly role?: string | null;
    readonly termYears?: number | null;
    readonly personName?: string | null;
    readonly voteCount?: number | null;
    readonly isDraft?: boolean;
  }[];
}): readonly DakotaTownshipEventObservation[] {
  const out: DakotaTownshipEventObservation[] = [];
  const nominatedExact = new Set<string>();

  for (const r of input.records) {
    if (r.eventKind === 'pre_meeting_submission' || r.eventKind === 'floor_nominations') {
      if (r.personName) {
        nominatedExact.add(
          `${(r.role ?? '').toLowerCase()}|${normalizeDakotaNameExact(r.personName)}`,
        );
      }
    }
  }

  for (const r of input.records) {
    // Mill levy votes NEVER become a candidate or officeholder!
    if (r.eventKind === 'mill_levy') continue;

    const cleanName = r.personName ? words(r.personName) : null;
    let status: DakotaTownshipEventObservation['status'];

    switch (r.eventKind) {
      case 'published_schedule':
        status = 'scheduled_only';
        break;
      case 'pre_meeting_submission':
        status = 'observed_submission';
        break;
      case 'floor_nominations':
        status = 'nominated';
        break;
      case 'withdrawal': {
        const key = `${(r.role ?? '').toLowerCase()}|${cleanName ? normalizeDakotaNameExact(cleanName) : ''}`;
        status =
          cleanName && nominatedExact.has(key) ? 'resolved_withdrawal' : 'unresolved_withdrawal';
        break;
      }
      case 'ballot_result':
        status = 'reported_result';
        break;
      case 'no_nominations':
        status = 'unresolved_outcome';
        break;
      case 'audit_meeting':
        status = 'non_election';
        break;
      case 'dated_service_signature':
        status = 'dated_service';
        break;
      case 'auditor_packet_submission':
        status = 'packet_locator_only';
        break;
    }

    out.push({
      township: input.township,
      eventKind: r.eventKind,
      eventDate: r.eventDate,
      firstObservedDate: input.firstObservedDate,
      role: r.role ?? null,
      termYears: r.termYears ?? null,
      personName: cleanName,
      voteCount: r.voteCount ?? null,
      isDraft: Boolean(r.isDraft),
      status,
      infersUnopposed: false,
      promotesMeetingClerk: false,
      infersVacancyFromSilence: false,
    });
  }

  return out;
}

/**
 * Guards Dakota township role eligibility:
 * - Keeps landowner-only / property-ownership-restricted offices ON HOLD.
 * - Keeps mixed-authority zoning boards (e.g., Apple Creek resident zoning members under local
 *   ordinance vs NDCC 58-03-13 appointed commission) ON HOLD and excludes ex-officio supervisors.
 * - Keeps township assessor ON HOLD unless explicit local elective-method proof is present.
 */
export function evaluateDakotaLocalRoleEligibility(input: {
  readonly role: string;
  readonly voterEligibility: 'resident_elector' | 'landowner_only' | 'unknown';
  readonly isExOfficioOverlap?: boolean;
  readonly statutorySelectionMethod?: 'elected' | 'appointed_or_conflict' | 'unknown';
}): DakotaRoleEligibilityDecision {
  if (input.isExOfficioOverlap === true) {
    return {
      role: input.role,
      disposition: 'hold',
      reason: 'ex_officio_overlap_excluded',
      requiresResidentElectionProof: false,
    };
  }
  if (input.voterEligibility === 'landowner_only') {
    return {
      role: input.role,
      disposition: 'hold',
      reason: 'landowner_only_hold',
      requiresResidentElectionProof: true,
    };
  }
  if (
    /\bzoning\b/iu.test(input.role) ||
    input.statutorySelectionMethod === 'appointed_or_conflict'
  ) {
    return {
      role: input.role,
      disposition: 'hold',
      reason: 'statutory_authority_conflict',
      requiresResidentElectionProof: true,
    };
  }
  if (/\bassessor\b/iu.test(input.role) && input.statutorySelectionMethod !== 'elected') {
    return {
      role: input.role,
      disposition: 'hold',
      reason: 'assessor_method_unknown',
      requiresResidentElectionProof: true,
    };
  }
  if (input.voterEligibility !== 'resident_elector') {
    return {
      role: input.role,
      disposition: 'hold',
      reason: 'statutory_authority_conflict',
      requiresResidentElectionProof: true,
    };
  }
  return {
    role: input.role,
    disposition: 'eligible_elected',
    reason: 'resident_elected_statutory',
    requiresResidentElectionProof: false,
  };
}

export type DakotaMissedMeetingDecision = {
  readonly state: 'ND' | 'SD';
  readonly missedMeetingProven: boolean;
  readonly specialCallEligibleAfterDays: 10;
  readonly specialNoticeMinDays: 5;
  readonly countyAppointmentAfterDays: 30;
  readonly oathClockBasis: 'ten_days_after_official_notice';
  readonly requiresAffidavitForCountyAppointment: boolean;
  readonly sdPetitionWindow: {
    readonly vacancyNoticesEndBy: '2027-01-16';
    readonly petitionFilingCutoff: '2027-02-05T17:00';
    readonly keepBothBranchesAlive: boolean;
  } | null;
};

/**
 * Evaluates NDCC 58-04 / 58-05 and SDCL 8-3 / 8-4 missed-meeting, special-call, county-appointment,
 * and SD petition-ordinance paths. Absence of a posted document is NEVER proof of a missed meeting.
 */
export function evaluateDakotaMissedMeetingPath(input: {
  readonly state: 'ND' | 'SD';
  readonly explicitMissedMeetingRecord: boolean;
  readonly sdPetitionOrdinanceVerified?: boolean;
}): DakotaMissedMeetingDecision {
  return {
    state: input.state,
    missedMeetingProven: input.explicitMissedMeetingRecord,
    specialCallEligibleAfterDays: 10,
    specialNoticeMinDays: 5,
    countyAppointmentAfterDays: 30,
    oathClockBasis: 'ten_days_after_official_notice',
    requiresAffidavitForCountyAppointment: true,
    sdPetitionWindow:
      input.state === 'SD'
        ? {
            vacancyNoticesEndBy: '2027-01-16',
            petitionFilingCutoff: '2027-02-05T17:00',
            keepBothBranchesAlive: input.sdPetitionOrdinanceVerified !== true,
          }
        : null,
  };
}

/**
 * Road-miles dissolution safeguard: zero reported road miles across consecutive quarters NEVER
 * triggers township dissolution without independent official dissolution/merger documentation.
 */
export function evaluateNdRoadMilesDissolutionGuard(input: {
  readonly priorQuarterMiles: number;
  readonly currentQuarterMiles: number;
  readonly hasOfficialDissolutionProof: boolean;
}): { readonly canMarkDissolved: boolean; readonly reason: string } {
  if (!input.hasOfficialDissolutionProof) {
    return {
      canMarkDissolved: false,
      reason:
        'Zero road miles alone cannot trigger dissolution; separate official dissolution proof required.',
    };
  }
  return {
    canMarkDissolved: true,
    reason: 'Independent official dissolution proof verified.',
  };
}
