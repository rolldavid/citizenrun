// Cross-state unopposed and cancelled-election winner derivation engine.
//
// Supports three evidence paths under strict statutory safety modes:
//   - Path A (explicit status flag): CA CFMR009 reports, San Diego style Election=NO / Winner=YES
//     exports, FL Unopposed/Elected reports, and LA Unopposed qualifying exports.
//   - Path B (exact set subtraction: Qualified_Filers - Contested_Ballot): derives unopposed
//     winners only when all five statutory, deadline, qualification, ballot-absence, and vacancy
//     invariants hold.
//   - Path C (cancellation notices): UT Public Notice Website (PMN), DE election-canceled notices,
//     AZ A.R.S. 16-410 / 16-822 resolutions, and TX SOS Forms 13-1 / 13-2.
//
// All personal contact and voter-registration columns (home/mailing addresses, phone/fax numbers,
// emails, voter IDs, DOB, SSN) are stripped immediately in memory and never echoed into output
// fields or provenance quotes.
import { looksPersonal } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type {
  UnopposedRuleClass,
  UnopposedRuleOfficeLevel,
  UnopposedRuleRow,
} from '../../lib/data-files.ts';
import { extractCanvassPdfLines } from '../state-results/county-canvass-pdf.ts';
import { holderName, words } from './types.ts';
import type { HolderName } from './types.ts';
import {
  flVoterFocusWinnersToUnopposedRecords,
  parseFlVoterFocusCandidatePage,
} from './fl-voterfocus-winners.ts';

/**
 * Statutory rule governing a race where qualified filers do not exceed open seats:
 * - `on_ballot`: sole candidate still appears on the ballot and must win votes; never declare off-ballot.
 * - `off_ballot_declared`: statute automatically cancels the race and declares sole filer(s) elected.
 * - `off_ballot_if_local_vote`: local governing body must affirmatively vote/order cancellation.
 * - `writein_can_beat`: write-in votes can still defeat a sole filer; hard-blocked from off-ballot derivation.
 */
export type SoleCandidatePolicy =
  'on_ballot' | 'off_ballot_declared' | 'off_ballot_if_local_vote' | 'writein_can_beat';

export type UnopposedWinnerPath =
  'explicit_status_flag' | 'set_subtraction' | 'cancellation_notice';

export type ExplicitUnopposedFormat =
  'ca-cfmr009' | 'ca-san-diego' | 'fl-unopposed' | 'la-unopposed';

export type CancellationNoticeFormat =
  | 'ut-pmn'
  | 'de-canceled'
  | 'az-cancellation'
  | 'tx-form-13'
  | 'co-cancellation'
  | 'ok-unopposed'
  | 'md-municipal-cancellation'
  | 'id-nez-perce-unopposed'
  | 'mo-st-charles-non-election';

export type UnopposedSourceFormat =
  ExplicitUnopposedFormat | 'set-subtraction' | CancellationNoticeFormat;

export type RejectionReason =
  | 'policy_blocked_writein_can_beat'
  | 'policy_blocked_on_ballot'
  | 'missing_cancellation_order'
  | 'pre_deadline_snapshot'
  | 'present_in_contested_ballot'
  | 'contested_exceeds_magnitude'
  | 'no_qualified_filers'
  | 'invalid_magnitude'
  | 'pii_detected';

export type UnopposedWinnerRecord = {
  readonly path: UnopposedWinnerPath;
  readonly state: string;
  /** County name when known (used to scope unit matching and prevent cross-county collisions). */
  readonly county?: string | null;
  readonly jurisdiction: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly electionDate: string | null;
  readonly candidateName: string;
  readonly holder: HolderName | null;
  readonly party: string | null;
  readonly magnitude: number;
  /** Optional term length in years when explicitly stated on a cancellation order or notice. */
  readonly termYears?: number | null;
  /** Optional district family hint (for example `school`, `fire`, `water`, `sanitary`). */
  readonly districtCategory?: string | null;
  readonly statusFlag: string;
  readonly sourceFormat: UnopposedSourceFormat;
  readonly statutoryBasis: string | null;
  readonly sourceUrl: string;
  /** Statutory term end date (`YYYY-MM-DD`) computed from the election cycle and term length. */
  readonly termEnd?: string | null;
  /** Strictly PII-free provenance quote summarizing the public ballot record. */
  readonly quote: string;
};

export type VacancySignal = {
  readonly state: string;
  readonly jurisdiction: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly electionDate: string | null;
  readonly magnitude: number;
  readonly qualifiedCount: number;
  /** Always strictly positive (`magnitude - qualifiedCount`). */
  readonly unfilledSeats: number;
  readonly reason: 'underfilled_unopposed' | 'no_qualified_candidates';
  readonly sourceFormat: UnopposedSourceFormat;
  readonly sourceUrl: string;
};

export type RejectedContest = {
  readonly contestKey: string;
  readonly officeTitle: string;
  readonly reason: RejectionReason;
  readonly detail: string;
};

export type UnopposedEngineResult = {
  readonly winners: readonly UnopposedWinnerRecord[];
  readonly vacancies: readonly VacancySignal[];
  readonly rejected: readonly RejectedContest[];
  /** Count of PII columns or lines stripped in memory before extraction. */
  readonly strippedPiiCount: number;
};

// --- PII stripping & validation -----------------------------------------------------------------

const PII_HEADER_PATTERN =
  /(?:^|[\s_-])(?:address|addr\d*|street|residence|residential|mailing|home|po[\s_-]*box|apt|suite|zip|postal|city[\s_-]*state[\s_-]*zip|phone|telephone|tel|mobile|cell|fax|email|e[\s_-]*mail|voter[\s_-]*id|voterid|vuid|voter[\s_-]*reg(?:istration)?|reg(?:istration)?[\s_-]*(?:id|no|num|number)|ssn|social[\s_-]*security|dob|birth[\s_-]*date|date[\s_-]*of[\s_-]*birth|driver[\s_-]*license)(?:$|[\s_-])/iu;

const PII_INLINE_PATTERNS: readonly RegExp[] = [
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu,
  /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/gu,
  /\b(?:voter\s*id|vuid|reg(?:istration)?\s*(?:id|#|no\.?)|ssn)\s*[:=#-]?\s*[A-Za-z0-9-]{4,}\b/giu,
  /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu,
  /,?\s*\b\d{1,6}\s+(?:[NSEW]\.?|North|South|East|West)\s+\d{1,5}\s+(?:[NSEW]\.?|North|South|East|West)\b(?:,\s*[A-Za-z.' ]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu,
  /\b\d{1,6}\s+[A-Z0-9][A-Za-z0-9.'-]*(?:\s+[A-Z0-9][A-Za-z0-9.'-]*){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail)\b\.?(?:\s+(?:Apt|Suite|Ste|Unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.' ]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu,
  /,?\s*\b[A-Z][A-Za-z.' ]{1,30},?\s+UT\s+\d{5}(?:-\d{4})?\b/gu,
];

const PII_LABEL_LINE =
  /^\s*(?:residence|residential|mailing|home|business|street|res|mail|bus|main|alt|website)?\s*(?:address|addr|phone(?:\s+(?:number|no\.?|#))?|telephone|mobile|cell|fax|email|e-mail|voter\s*id|vuid|registration\s*(?:id|number|#)|dob|date\s*of\s*birth|ssn)\s*:/iu;

const CFMR009_CONTACT_LINE =
  /^\s*(?:Res|Mail|Bus|Main|Alt|Fax|Email|Website)\s*:|(?:Not\s+Auth(?:orized)?\s+to\s+Release|Do\s+Not\s+Release\s+(?:Res|Mail|Bus)\s+Addr|Website:\s*$)/iu;

const CFMR009_CITY_STATE_ZIP_LINE = /^[A-Z][A-Za-z.' -]{1,40},?\s+CA\s+\d{5}(?:-\d{4})?$/u;

/** True when a tabular header names a personal contact or voter-registration column. */
export function isPiiColumnHeader(header: string): boolean {
  const normalized = header
    .replace(/^\uFEFF/u, '')
    .replace(/([a-z])([A-Z])/gu, '$1 $2')
    .trim();
  if (normalized === '') return false;
  return PII_HEADER_PATTERN.test(normalized);
}

/**
 * Strips all PII columns from a parsed tabular record in memory, returning a clean object
 * containing only non-PII columns and the count of stripped columns.
 */
export function stripPiiRecord(record: Readonly<Record<string, string>>): {
  readonly clean: Readonly<Record<string, string>>;
  readonly strippedCount: number;
} {
  const clean: Record<string, string> = {};
  let strippedCount = 0;
  for (const [key, value] of Object.entries(record)) {
    if (isPiiColumnHeader(key)) {
      strippedCount += 1;
      continue;
    }
    clean[key] = value;
  }
  return { clean, strippedCount };
}

/** True when a string carries any personal contact info, street address, or voter ID. */
export function containsPii(value: string): boolean {
  if (value === '') return false;
  if (looksPersonal(value)) return true;
  return PII_INLINE_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  });
}

/** Scrubs inline PII fragments from free text in memory before parsing. */
export function scrubPiiText(text: string): {
  readonly text: string;
  readonly strippedCount: number;
} {
  let strippedCount = 0;
  const keptLines: string[] = [];
  for (const rawLine of text.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    if (PII_LABEL_LINE.test(rawLine)) {
      strippedCount += 1;
      continue;
    }
    let line = rawLine;
    for (const pattern of PII_INLINE_PATTERNS) {
      pattern.lastIndex = 0;
      const replaced = line.replace(pattern, () => {
        strippedCount += 1;
        return '';
      });
      line = replaced;
    }
    keptLines.push(line);
  }
  return { text: keptLines.join('\n'), strippedCount };
}

// --- Shared normalization & qualification helpers -----------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

const EXCLUDED_STATUS =
  /\b(?:withdrawn|withdrew|disqualified|did\s+not\s+qualify|failed\s+to\s+qualify|not\s+qualified|unqualified|removed|ineligible|rejected|deceased|not\s+certified|inactive)\b/iu;

const PLACEHOLDER_CANDIDATE =
  /^(?:vacant|vacancy|none|no\s+candidate|no\s+filings?|tbd|pending|n\/a|write[\s-]*ins?)$/iu;

const SEAT_PATTERN =
  /(?:,|\s[-–—]\s|\s)\s*((?:district|dist\.?|ward|seat|division|div\.?|area|trustee\s+area|trutee\s+area|ta|place|position|pos\.?|precinct|zone|group|circuit)\s*(?:no\.?\s*)?(?:#?\d+[A-Za-z]?|[IVX]{1,4}|[A-Z])|at[\s-]*large)(?:\s*(?:,?\s*(?:short|partial|unexpired)\s+term|\((?:short|partial|unexpired)\s+term\)))?$/iu;

const NAMED_TRUSTEE_AREA_PATTERN =
  /\b(?:district|member|board|unified|unifed|elementary)\s+([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*)?\s+Trustee\s+Area)(?:\s*(?:\((?:short|partial|unexpired)\s+term\)|(?:short|partial|unexpired)\s+term))?$/iu;

/** True when a filer status disqualifies or withdraws the candidate from winning. */
export function isExcludedFilerStatus(status: string | null | undefined): boolean {
  if (status === null || status === undefined) return false;
  return EXCLUDED_STATUS.test(words(status));
}

/** Canonical comparison key for matching contests between qualified filers and contested ballots. */
export function normalizeContestKey(value: string): string {
  return words(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function isValidIsoDate(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

function splitOfficeAndSeat(rawOffice: string): {
  readonly officeTitle: string;
  readonly seat: string | null;
} {
  const cleaned = words(rawOffice);
  const match = SEAT_PATTERN.exec(cleaned);
  if (match !== null && match[1] !== undefined) {
    const rawSeat = words(match[1])
      .replace(/^trutee\s+area\b/iu, 'Trustee Area')
      .replace(/^ta\s*(\d+[A-Za-z]?)$/iu, 'Trustee Area $1');
    return { officeTitle: cleaned, seat: rawSeat };
  }
  const namedTa = NAMED_TRUSTEE_AREA_PATTERN.exec(cleaned);
  if (namedTa !== null && namedTa[1] !== undefined) {
    return { officeTitle: cleaned, seat: words(namedTa[1]) };
  }
  return { officeTitle: cleaned, seat: null };
}

function cleanCandidateName(raw: string): string | null {
  const cleaned = words(raw).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (cleaned === '' || PLACEHOLDER_CANDIDATE.test(cleaned)) return null;
  if (containsPii(cleaned)) return null;
  return cleaned;
}

function cleanParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw);
  if (cleaned === '' || /^[-/]+$/u.test(cleaned) || /^none$/iu.test(cleaned)) return null;
  return containsPii(cleaned) ? null : cleaned;
}

function parsePositiveInt(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  const trimmed = words(raw);
  if (!/^\d{1,3}$/u.test(trimmed)) return null;
  const num = Number(trimmed);
  return num >= 1 ? num : null;
}

function buildPublicQuote(fields: {
  readonly officeTitle: string;
  readonly candidateName: string;
  readonly party: string | null;
  readonly magnitude: number;
  readonly statusFlag: string;
}): string {
  const parts = [
    fields.officeTitle,
    `Vote For: ${String(fields.magnitude)}`,
    fields.candidateName,
    ...(fields.party === null ? [] : [`(${fields.party})`]),
    fields.statusFlag,
  ];
  return parts.join(' | ');
}

function parseTabularRecords(raw: string): {
  readonly rows: readonly Readonly<Record<string, string>>[];
  readonly strippedPiiCount: number;
} {
  const text = raw.replace(/^\uFEFF/u, '').trim();
  if (text === '') return { rows: [], strippedPiiCount: 0 };
  const firstLine = text.split(/\r?\n/u)[0] ?? '';
  const delimiter =
    firstLine.includes('\t') && firstLine.split('\t').length > firstLine.split(',').length
      ? '\t'
      : ',';
  const rawRecords = parseCsv<Record<string, string>>(text, {
    columns: true,
    delimiter,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  let strippedPiiCount = 0;
  const rows: Readonly<Record<string, string>>[] = [];
  for (const record of rawRecords) {
    const { clean, strippedCount } = stripPiiRecord(record);
    strippedPiiCount += strippedCount;
    rows.push(clean);
  }
  return { rows, strippedPiiCount };
}

function lookupColumn(
  row: Readonly<Record<string, string>>,
  candidates: readonly string[],
): string | null {
  const lowered = new Map<string, string>();
  for (const [key, value] of Object.entries(row)) {
    lowered.set(
      key
        .replace(/^\uFEFF/u, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ''),
      value,
    );
  }
  for (const candidate of candidates) {
    const norm = candidate.toLowerCase().replace(/[^a-z0-9]+/gu, '');
    const value = lowered.get(norm);
    if (value !== undefined) return words(value);
  }
  return null;
}

function buildWinnerRecord(input: {
  readonly path: UnopposedWinnerPath;
  readonly state: string;
  readonly county?: string | null;
  readonly jurisdiction: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly electionDate: string | null;
  readonly candidateName: string;
  readonly party: string | null;
  readonly magnitude: number;
  readonly termYears?: number | null;
  readonly districtCategory?: string | null;
  readonly statusFlag: string;
  readonly sourceFormat: UnopposedSourceFormat;
  readonly statutoryBasis: string | null;
  readonly sourceUrl: string;
  readonly termEnd?: string | null;
}): UnopposedWinnerRecord | null {
  const safeOffice = words(input.officeTitle);
  const safeCounty =
    input.county === undefined || input.county === null ? null : words(input.county);
  const safeJurisdiction = input.jurisdiction === null ? null : words(input.jurisdiction);
  const safeSeat = input.seat === null ? null : words(input.seat);
  const safeName = cleanCandidateName(input.candidateName);
  if (safeOffice === '' || safeName === null) return null;
  if (
    containsPii(safeOffice) ||
    (safeCounty !== null && containsPii(safeCounty)) ||
    (safeJurisdiction !== null && containsPii(safeJurisdiction)) ||
    (safeSeat !== null && containsPii(safeSeat))
  ) {
    return null;
  }
  const quote = buildPublicQuote({
    officeTitle: safeOffice,
    candidateName: safeName,
    party: input.party,
    magnitude: input.magnitude,
    statusFlag: input.statusFlag,
  });
  if (containsPii(quote)) return null;
  return {
    path: input.path,
    state: input.state.toUpperCase(),
    ...(safeCounty === null ? {} : { county: safeCounty }),
    jurisdiction: safeJurisdiction,
    officeTitle: safeOffice,
    seat: safeSeat,
    electionDate: input.electionDate,
    candidateName: safeName,
    holder: holderName(safeName),
    party: input.party,
    magnitude: input.magnitude,
    ...(input.termYears === undefined || input.termYears === null
      ? {}
      : { termYears: input.termYears }),
    ...(input.districtCategory === undefined || input.districtCategory === null
      ? {}
      : { districtCategory: input.districtCategory }),
    statusFlag: input.statusFlag,
    sourceFormat: input.sourceFormat,
    statutoryBasis: input.statutoryBasis,
    sourceUrl: input.sourceUrl,
    ...(input.termYears !== undefined ? { termYears: input.termYears } : {}),
    ...(input.termEnd !== undefined ? { termEnd: input.termEnd } : {}),
    quote,
  };
}

// --- State Rule Table Lookup --------------------------------------------------------------------

export type UnopposedRuleLookupInput = {
  readonly state: string;
  readonly officeLevel?: UnopposedRuleOfficeLevel;
  readonly officeTypeId?: string | null;
  readonly officeTitle?: string | null;
  readonly partisan?: boolean | null;
  /**
   * Contest notice metadata: true ONLY when an official municipal election notice explicitly
   * designates a municipal vacancy election (e.g. Connecticut C.G.S. § 9-224a).
   */
  readonly isMunicipalVacancyElection?: boolean | null;
  /**
   * Contest notice metadata: true when the administering authority is confirmed to be a
   * municipality (required alongside `isMunicipalVacancyElection` for CT C.G.S. § 9-224a).
   */
  readonly isMunicipalAuthority?: boolean | null;
};

export type ResolvedUnopposedRule = {
  readonly ruleClass: UnopposedRuleClass;
  readonly policy: SoleCandidatePolicy;
  readonly statute: string | null;
  readonly matchedRule: UnopposedRuleRow | null;
};

const COUNTY_FUNCTION_TYPE_RE =
  /(?:^|-)(?:sheriff|prosecut(?:or|ing-attorney)|district-attorney|states-attorney|commonwealth-attorney|county-attorney|coroner|medical-examiner|assessor|property-appraiser|constable|circuit-clerk|court-clerk|clerk-of-court|register-of-deeds|public-administrator)(?:$|-)/u;

const CONSOLIDATED_CITY_COUNTY_RE =
  /\b(?:city\s+and\s+county|consolidated\s+(?:city|government)|metropolitan\s+government|city-county)\b/iu;

const COUNTY_FUNCTION_TITLE_RE =
  /\b(?:sheriff|district\s+attorney|prosecuting\s+attorney|prosecutor|state(?:'s)?\s+attorney|commonwealth(?:'s)?\s+attorney|coroner|medical\s+examiner|assessor|property\s+appraiser|constable|circuit\s+clerk|clerk\s+of\s+(?:the\s+)?(?:circuit\s+)?court|register\s+of\s+deeds|public\s+defender|public\s+administrator)\b/iu;

const CONSOLIDATED_COUNTY_OFFICE_TITLE_RE =
  /\b(?:sheriff|clerk(?:\s+and\s+recorder)?|recorder|treasurer|assessor|auditor|prosecutor|district\s+attorney|prosecuting\s+attorney|coroner|constable|register\s+of\s+deeds|public\s+defender)\b/iu;

const SPECIAL_DISTRICT_TYPE_RE =
  /(?:public-power|public-utility|(?:^|-)pud(?:$|-)|power-district|district-board|special-district|fire-|water-|sanitary-|sanitation-|sewer-|hospital-|healthcare-|library-|park-|conservation-|cemetery-|utility-|transit-|port-|irrigation-|reclamation-|drainage-|mosquito-|levee-|community-services|airport-)/u;

const SPECIAL_DISTRICT_TITLE_RE =
  /\b(?:public\s+utility\s+district|public\s+power\s+(?:district|board)|utility\s+district|p\.?u\.?d\.?|community\s+services\s+district|special\s+district|(?:fire(?:\s+protection)?|water|sanitary|sanitation|sewer|hospital|healthcare|library|park(?:\s+and\s+recreation)?|cemetery|conservation|improvement|irrigation|reclamation|drainage|levee|mosquito|transit|port|power|utility|public\s+utility|metro(?:politan)?)\s+dist(?:rict|\.?))\b/iu;

const NON_SPECIAL_DISTRICT_TITLE_RE =
  /\b(?:school|unified|elementary|high\s+school|college|city\s+council|town\s+council|county\s+commission|commissioner|supervisor|mayor|alderman|senate|senator|house|representative|assembly|congress|legislative|judicial|court|judge|precinct|election\s+district|assembly\s+district)\b/iu;

/** True when an office represents a township board/officer (never blindly folded into county). */
export function isTownshipOffice(
  officeTypeId: string | null | undefined,
  officeTitle?: string | null,
): boolean {
  const id = (officeTypeId ?? '').trim().toLowerCase();
  if (id === 'township-trustee' || id.startsWith('township-')) {
    return true;
  }
  const title = (officeTitle ?? '').toLowerCase();
  if (id !== '' && (id.startsWith('county-') || COUNTY_FUNCTION_TYPE_RE.test(id))) {
    return false;
  }
  return /\btownship\b/iu.test(title) && !/\bcounty\b/iu.test(title);
}

/**
 * Maps a canonical `office_type_id` (and optional title/state) into the rule-table's office-level
 * taxonomy. Preserves county-level capacity for county-function offices inside consolidated
 * city-counties, maps special/utility/power districts (including PUDs and `Dist.`) ahead of
 * municipal fallback, and routes townships by state instead of unconditionally mapping to county.
 */
export function officeLevelFromTypeId(
  officeTypeId: string | null | undefined,
  officeTitle?: string | null,
  state?: string | null,
): UnopposedRuleOfficeLevel {
  const id = (officeTypeId ?? '').trim().toLowerCase();
  const title = (officeTitle ?? '').toLowerCase();
  const st = (state ?? '').trim().toUpperCase();

  if (id !== '') {
    if (
      id === 'party-committee' ||
      id === 'party-precinct-committee' ||
      id.includes('party') ||
      id.includes('precinct-committee')
    ) {
      return 'party_committee';
    }
    if (SPECIAL_DISTRICT_TYPE_RE.test(id)) {
      return 'special_district';
    }
    if (id === 'school-board' || id.includes('school') || id.includes('college')) {
      return 'school';
    }
    // Preserve county-level capacity for county-function offices (sheriff, clerk, prosecutor,
    // assessor, coroner, etc.), including when nested inside a consolidated city-county.
    if (
      id.startsWith('county-') ||
      id === 'treasurer' ||
      COUNTY_FUNCTION_TYPE_RE.test(id) ||
      (CONSOLIDATED_CITY_COUNTY_RE.test(title) && CONSOLIDATED_COUNTY_OFFICE_TITLE_RE.test(title))
    ) {
      return 'county';
    }
    if (id === 'township-trustee' || id.startsWith('township-')) {
      // Indiana places townships with county offices on Row 29 (Class B on_ballot); other states
      // do not unconditionally inherit county rules for townships.
      return st === 'IN' ? 'county' : 'municipal';
    }
    if (
      id.includes('judge') ||
      id.includes('court') ||
      id.includes('magistrate') ||
      id.includes('justice-of-the-peace')
    ) {
      return id === 'justice-of-the-peace' ? 'county' : 'judicial';
    }
    if (
      id === 'mayor' ||
      id === 'city-council' ||
      id === 'city-officer' ||
      id.startsWith('city-') ||
      id.startsWith('town-') ||
      id.startsWith('village-') ||
      id.startsWith('borough-') ||
      id.includes('municipal')
    ) {
      if (SPECIAL_DISTRICT_TITLE_RE.test(title)) {
        return 'special_district';
      }
      return 'municipal';
    }
    if (
      id === 'governor' ||
      id === 'state-senate' ||
      id === 'state-house' ||
      id.startsWith('state-') ||
      id.startsWith('us-')
    ) {
      return 'state';
    }
  }

  if (/\b(?:party|committee\s*m[ae]n|central\s+committee|precinct\s+committee)\b/u.test(title)) {
    return 'party_committee';
  }
  if (
    /\b(?:school|unified|elementary|high\s+school|college|institute\s+of\s+technology)\b/u.test(
      title,
    )
  ) {
    return 'school';
  }
  // Map public-power / PUD / utility district / abbreviated `Dist.` to special_district BEFORE
  // municipal fallback (so e.g. Tahoe City PUD / Truckee Donner PUD routes to CA special districts).
  if (
    SPECIAL_DISTRICT_TITLE_RE.test(title) ||
    /\b(?:fire(?:\s+protection)?|water|sanitary|hospital|library|park|cemetery|conservation|improvement|metro(?:politan)?|community\s+services|irrigation|recreation|utility)\s+district\b/u.test(
      title,
    ) ||
    (/\bdist\.?\b/iu.test(title) &&
      !NON_SPECIAL_DISTRICT_TITLE_RE.test(title) &&
      !/\bdist\.?\s*#?\s*\d+\b/iu.test(title))
  ) {
    return 'special_district';
  }
  if (
    (CONSOLIDATED_CITY_COUNTY_RE.test(title) && CONSOLIDATED_COUNTY_OFFICE_TITLE_RE.test(title)) ||
    COUNTY_FUNCTION_TITLE_RE.test(title)
  ) {
    return 'county';
  }
  if (/\btownship\b/iu.test(title) && !/\bcounty\b/iu.test(title)) {
    return st === 'IN' ? 'county' : 'municipal';
  }
  if (
    /\b(?:mayor|city\s+council|town\s+council|alderman|village|selectboard|town\s+clerk|city\s+clerk|recorder)\b/u.test(
      title,
    )
  ) {
    return 'municipal';
  }
  if (/\b(?:county|justice\s+of\s+the\s+peace|supervisor)\b/u.test(title)) {
    return 'county';
  }
  return 'municipal';
}

/**
 * Resolves the governing statutory unopposed/write-in policy from `data/unopposed-rules.csv`
 * for a `(state, officeLevel)` query.
 *
 * Safety invariant: a municipal/town/township office NEVER inherits a state's `party_committee`,
 * `county` (except where statute explicitly groups them, such as IN townships), or partisan-only
 * rule. When a state allows any write-in to win in municipal/township races (Class C) or requires
 * statutory gating (e.g. MO townships under RSMo §§115.013/115.124), sole candidates are held
 * with `writein_can_beat` until the canvass/verification. Unknown states or uncovered scopes fail
 * closed to Class D (`writein_can_beat`).
 */
export function resolveUnopposedRule(
  rules: readonly UnopposedRuleRow[],
  input: UnopposedRuleLookupInput,
): ResolvedUnopposedRule {
  const state = input.state.trim().toUpperCase();
  const township = isTownshipOffice(input.officeTypeId, input.officeTitle);
  let level: UnopposedRuleOfficeLevel =
    input.officeLevel ?? officeLevelFromTypeId(input.officeTypeId, input.officeTitle, state);

  // State-specific township level scoping (even if caller omitted state when computing officeLevel).
  if (township) {
    if (state === 'IN') {
      level = 'county';
    } else if (state === 'MN' || state === 'KS' || state === 'ME' || state === 'MO') {
      level = 'municipal';
    }
  }

  const stateRules = rules.filter((row) => row.state === state);

  const exactLevelMatches = stateRules.filter((row) => row.office_levels.includes(level));
  const rawCandidates =
    exactLevelMatches.length > 0
      ? exactLevelMatches
      : stateRules.filter((row) => row.office_levels.includes('all'));

  // Exclude township-only rows (e.g. KS townships, MO townships) for non-township offices,
  // and restrict township queries to township-specific rows when the state defines one.
  const hasTownshipSpecificRow = rawCandidates.some(
    (row) => row.scope.trim().toLowerCase() === 'townships',
  );
  const candidates = rawCandidates.filter((row) => {
    const scopeLower = row.scope.trim().toLowerCase();
    if (scopeLower === 'townships') {
      return township;
    }
    if (township && hasTownshipSpecificRow) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return {
      ruleClass: 'D',
      policy: 'writein_can_beat',
      statute: null,
      matchedRule: null,
    };
  }

  // Prefer office-specific exceptions (e.g. AR mayor/circuit clerk stays on ballot while other
  // AR county/council/JP/constable seats are off-ballot; CT regular municipal vs § 9-224a vacancy
  // detected strictly from contest notice metadata under municipal authority).
  const titleLower = (input.officeTitle ?? '').toLowerCase();
  const typeLower = (input.officeTypeId ?? '').toLowerCase();
  const picked =
    candidates.find((row) => {
      const scopeLower = row.scope.toLowerCase();
      if (state === 'AR') {
        const isMayorOrCircuitClerk =
          typeLower === 'mayor' ||
          typeLower === 'circuit-clerk' ||
          /\b(?:mayor|circuit\s+clerk)\b/u.test(titleLower);
        const isExceptionRow = scopeLower.includes('mayor') || scopeLower.includes('circuit clerk');
        return isMayorOrCircuitClerk ? isExceptionRow : !isExceptionRow;
      }
      if (state === 'CT' && level === 'municipal') {
        // Require confirmed municipal authority AND explicit contest notice metadata for C.G.S.
        // § 9-224a vacancy elections — never infer from `/\bvacancy\b/` in the office title.
        const isConfirmedMunicipalVacancy =
          input.isMunicipalVacancyElection === true && input.isMunicipalAuthority === true;
        return isConfirmedMunicipalVacancy
          ? scopeLower.includes('vacancy')
          : scopeLower.includes('regular');
      }
      if (
        input.partisan === true &&
        scopeLower.includes('partisan') &&
        !scopeLower.includes('nonpartisan')
      ) {
        return true;
      }
      if (input.partisan === false && scopeLower.includes('nonpartisan')) {
        return true;
      }
      return false;
    }) ??
    // When multiple rows share a level, fail conservatively toward Class C/D, then Class B, then Class A.
    [...candidates].sort((a, b) => {
      const rank = (cls: UnopposedRuleClass): number =>
        cls === 'C' || cls === 'D' ? 0 : cls === 'B' ? 1 : 2;
      return rank(a.rule_class) - rank(b.rule_class);
    })[0];

  if (picked === undefined) {
    return {
      ruleClass: 'D',
      policy: 'writein_can_beat',
      statute: null,
      matchedRule: null,
    };
  }

  return {
    ruleClass: picked.rule_class,
    policy: picked.policy,
    statute: picked.statute,
    matchedRule: picked,
  };
}

// --- Path A: Explicit Source Status Flag --------------------------------------------------------

export type ExplicitReportOptions = {
  readonly state?: string;
  readonly jurisdiction?: string | null;
  readonly electionDate?: string | null;
  readonly sourceUrl: string;
};

type ExplicitGroup = {
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly jurisdiction: string | null;
  readonly magnitude: number;
  readonly candidates: {
    readonly name: string;
    readonly party: string | null;
    readonly statusFlag: string;
  }[];
  hasContested: boolean;
};

function emitExplicitGroups(
  groups: ReadonlyMap<string, ExplicitGroup>,
  meta: {
    readonly state: string;
    readonly electionDate: string | null;
    readonly sourceFormat: ExplicitUnopposedFormat;
    readonly statutoryBasis: string | null;
    readonly sourceUrl: string;
  },
  strippedPiiCount: number,
): UnopposedEngineResult {
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];

  for (const [key, group] of groups) {
    if (group.hasContested || group.candidates.length > group.magnitude) {
      rejected.push({
        contestKey: key,
        officeTitle: group.officeTitle,
        reason: 'contested_exceeds_magnitude',
        detail: `Contest is contested or has ${String(group.candidates.length)} candidates for ${String(group.magnitude)} seat(s).`,
      });
      continue;
    }
    if (group.candidates.length === 0) {
      vacancies.push({
        state: meta.state,
        jurisdiction: group.jurisdiction,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: meta.electionDate,
        magnitude: group.magnitude,
        qualifiedCount: 0,
        unfilledSeats: group.magnitude,
        reason: 'no_qualified_candidates',
        sourceFormat: meta.sourceFormat,
        sourceUrl: meta.sourceUrl,
      });
      continue;
    }
    let emitted = 0;
    for (const candidate of group.candidates) {
      const record = buildWinnerRecord({
        path: 'explicit_status_flag',
        state: meta.state,
        jurisdiction: group.jurisdiction,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: meta.electionDate,
        candidateName: candidate.name,
        party: candidate.party,
        magnitude: group.magnitude,
        statusFlag: candidate.statusFlag,
        sourceFormat: meta.sourceFormat,
        statutoryBasis: meta.statutoryBasis,
        sourceUrl: meta.sourceUrl,
      });
      if (record === null) {
        rejected.push({
          contestKey: key,
          officeTitle: group.officeTitle,
          reason: 'pii_detected',
          detail: 'Candidate row rejected due to invalid name or embedded personal data.',
        });
        continue;
      }
      winners.push(record);
      emitted += 1;
    }
    if (emitted < group.magnitude) {
      vacancies.push({
        state: meta.state,
        jurisdiction: group.jurisdiction,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: meta.electionDate,
        magnitude: group.magnitude,
        qualifiedCount: emitted,
        unfilledSeats: group.magnitude - emitted,
        reason: emitted === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
        sourceFormat: meta.sourceFormat,
        sourceUrl: meta.sourceUrl,
      });
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount };
}

const CFMR009_REAL_CONTEST_LINE =
  /^(?<office>.*?)\s*On\s+Ballot:\s*(?<onBallot>Yes|No)\s*(?<contestId>\d+)?\s*Vote\s+For:\s*(?<mag>\d+)\b/iu;

const CFMR009_REAL_CANDIDATE_LINE =
  /^(?<name>[A-Z][^\d:]{2,80}?)(?:\s+(?<party>REP|DEM|NPP|LIB|GRN|P&F|PF|AI|NP))?\s*Qualified(?:\s+\d+\s+Candidate\s+Stmt\b.*|\s+\d+\b.*|\s*$)/u;

const CFMR009_BOILERPLATE_LINE =
  /^(?:Contest|Contests:|Candidate\s+List|Final\s+Qualified\s+Candidate\s+List|Qualified\s+Candidates\s+Only|All\s+Qualified\s+Dates|All\s+Contests|Candidates\s+flagged|Incumbent|\(No\s+Ballot\s+Designation\)|Page\s+\d+|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4})/iu;

const CFMR009_WRAPPED_OFFICE_LINE = /^[A-Z][A-Za-z ,.'&/\-\d()]+$/u;

function scrubCfmr009Text(raw: string): { readonly text: string; readonly strippedCount: number } {
  const base = scrubPiiText(raw);
  let strippedCount = base.strippedCount;
  const kept: string[] = [];
  for (const rawLine of base.text.split('\n')) {
    const trimmed = words(rawLine);
    if (trimmed === '') continue;
    if (CFMR009_CONTACT_LINE.test(trimmed) || CFMR009_CITY_STATE_ZIP_LINE.test(trimmed)) {
      strippedCount += 1;
      continue;
    }
    kept.push(trimmed);
  }
  return { text: kept.join('\n'), strippedCount };
}

/**
 * Path A1: Parses California DFM/DIMS `CFMR009` county candidate reports in the real clerk PDF
 * text layout (contest header carrying `On Ballot: Yes|No` + contest number + `Vote For: N`, with
 * qualified candidate lines below carrying `Qualified`), as well as tabular CSV exports and
 * labeled block-text fixtures. All personal contact fields are stripped in memory at read time.
 */
export function parseCaCfmr009Report(
  raw: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'CA').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const defaultJurisdiction = opts.jurisdiction ?? null;
  const statutoryBasis = 'CA Elec. Code 10515 / 10229 (CFMR009)';

  const trimmed = raw.replace(/^\uFEFF/u, '').trim();
  const firstLine = trimmed.split(/\r?\n/u)[0] ?? '';
  const looksTabular =
    (firstLine.includes(',') || firstLine.includes('\t')) &&
    /(?:on[\s_-]*ballot|vote[\s_-]*for)/iu.test(firstLine);

  if (looksTabular) {
    const { rows, strippedPiiCount } = parseTabularRecords(trimmed);
    const groups = new Map<string, ExplicitGroup>();
    for (const row of rows) {
      const officeRaw = lookupColumn(row, [
        'contest',
        'office',
        'officetitle',
        'contesttitle',
        'race',
      ]);
      const candidateRaw = lookupColumn(row, ['candidate', 'candidatename', 'name', 'ballotname']);
      const voteForRaw = lookupColumn(row, ['votefor', 'numtoelect', 'seats', 'magnitude']);
      const onBallotRaw = lookupColumn(row, ['onballot', 'ballotstatus', 'onballotflag']);
      const statusRaw = lookupColumn(row, ['status', 'candidatestatus', 'filingstatus']);
      const partyRaw = lookupColumn(row, ['party', 'partypreference', 'partyname']);
      const jurisdiction =
        lookupColumn(row, ['jurisdiction', 'county', 'district']) ?? defaultJurisdiction;

      if (officeRaw === null || officeRaw === '') continue;
      const magnitude = parsePositiveInt(voteForRaw) ?? 1;
      const { officeTitle, seat } = splitOfficeAndSeat(officeRaw);
      const key = `${normalizeContestKey(jurisdiction ?? '')}::${normalizeContestKey(officeTitle)}`;
      const onBallotNorm = (onBallotRaw ?? '').toLowerCase();
      const isOffBallot =
        onBallotNorm === 'no' ||
        onBallotNorm === 'n' ||
        onBallotNorm === 'false' ||
        /\b(?:appointed|elected)\s+in\s+lieu\b/iu.test(statusRaw ?? '');
      const isOnBallot = onBallotNorm === 'yes' || onBallotNorm === 'y' || onBallotNorm === 'true';

      if (isOnBallot) {
        const existing = groups.get(key);
        if (existing !== undefined) existing.hasContested = true;
        continue;
      }
      if (!isOffBallot) continue;

      const group = groups.get(key) ?? {
        officeTitle,
        seat,
        jurisdiction,
        magnitude,
        candidates: [],
        hasContested: false,
      };
      groups.set(key, group);

      if (isExcludedFilerStatus(statusRaw)) continue;
      const name = candidateRaw === null ? null : cleanCandidateName(candidateRaw);
      if (name === null) continue;
      group.candidates.push({
        name,
        party: cleanParty(partyRaw),
        statusFlag: 'On Ballot: No',
      });
    }
    return emitExplicitGroups(
      groups,
      {
        state,
        electionDate,
        sourceFormat: 'ca-cfmr009',
        statutoryBasis,
        sourceUrl: opts.sourceUrl,
      },
      strippedPiiCount,
    );
  }

  // Real DFM/DIMS CFMR009 clerk report layout: contest line carries `On Ballot: Yes|No` and
  // `Vote For: N`; qualified candidates stand below with `Qualified`.
  const { text: scrubbedCfmr, strippedCount: cfmrStripped } = scrubCfmr009Text(trimmed);
  const cfmrLines = scrubbedCfmr.split('\n').filter((line) => line !== '');
  const hasRealCfmrLayout = cfmrLines.some((line) => CFMR009_REAL_CONTEST_LINE.test(line));

  if (hasRealCfmrLayout) {
    const groups = new Map<string, ExplicitGroup>();
    let currentKey: string | null = null;
    let currentOnBallot = false;
    let prevLine = '';
    let prevWasCandidateOrContest = true;

    for (const line of cfmrLines) {
      const contestMatch = CFMR009_REAL_CONTEST_LINE.exec(line);
      if (contestMatch?.groups !== undefined) {
        const headOffice = words(contestMatch.groups['office'] ?? '');
        const canPrepend =
          !prevWasCandidateOrContest &&
          prevLine !== '' &&
          headOffice.length < 25 &&
          CFMR009_WRAPPED_OFFICE_LINE.test(prevLine) &&
          !CFMR009_BOILERPLATE_LINE.test(prevLine) &&
          !CFMR009_CONTACT_LINE.test(prevLine);
        const fullOffice = words(canPrepend ? `${prevLine} ${headOffice}` : headOffice);
        const onBallot = (contestMatch.groups['onBallot'] ?? '').toLowerCase() === 'yes';
        const magnitude = parsePositiveInt(contestMatch.groups['mag']) ?? 1;
        const contestId = contestMatch.groups['contestId'] ?? '';

        currentOnBallot = onBallot;
        prevLine = line;
        prevWasCandidateOrContest = true;

        if (onBallot || fullOffice === '') {
          currentKey = null;
          continue;
        }
        const { officeTitle, seat } = splitOfficeAndSeat(fullOffice);
        const baseKey = `${normalizeContestKey(defaultJurisdiction ?? '')}::${normalizeContestKey(officeTitle)}`;
        const key = contestId !== '' && groups.has(baseKey) ? `${baseKey}#${contestId}` : baseKey;
        currentKey = key;
        if (!groups.has(key)) {
          groups.set(key, {
            officeTitle,
            seat,
            jurisdiction: defaultJurisdiction,
            magnitude,
            candidates: [],
            hasContested: false,
          });
        }
        continue;
      }

      if (CFMR009_BOILERPLATE_LINE.test(line)) {
        prevLine = '';
        prevWasCandidateOrContest = true;
        continue;
      }

      const candMatch = CFMR009_REAL_CANDIDATE_LINE.exec(line);
      if (candMatch?.groups !== undefined) {
        prevLine = line;
        prevWasCandidateOrContest = true;
        if (currentOnBallot || currentKey === null) continue;
        const group = groups.get(currentKey);
        if (group === undefined) continue;
        const name = cleanCandidateName(candMatch.groups['name'] ?? '');
        if (name === null) continue;
        if (group.candidates.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
        group.candidates.push({
          name,
          party: cleanParty(candMatch.groups['party'] ?? null),
          statusFlag: 'On Ballot: No',
        });
        continue;
      }

      prevLine = line;
      prevWasCandidateOrContest = false;
    }

    return emitExplicitGroups(
      groups,
      {
        state,
        electionDate,
        sourceFormat: 'ca-cfmr009',
        statutoryBasis,
        sourceUrl: opts.sourceUrl,
      },
      cfmrStripped,
    );
  }

  // Fallback labeled block-text format: scrub PII lines/tokens immediately in memory.
  const { text: scrubbed, strippedCount } = scrubPiiText(trimmed);
  const groups = new Map<string, ExplicitGroup>();

  let currentOffice: {
    readonly key: string;
    readonly officeTitle: string;
    readonly seat: string | null;
    readonly magnitude: number;
  } | null = null;
  let pendingCandidate: {
    name: string;
    party: string | null;
    status: string | null;
    onBallot: 'yes' | 'no' | null;
  } | null = null;

  const flushCandidate = (): void => {
    if (currentOffice === null || pendingCandidate === null) {
      pendingCandidate = null;
      return;
    }
    const group = groups.get(currentOffice.key) ?? {
      officeTitle: currentOffice.officeTitle,
      seat: currentOffice.seat,
      jurisdiction: defaultJurisdiction,
      magnitude: currentOffice.magnitude,
      candidates: [],
      hasContested: false,
    };
    if (pendingCandidate.onBallot === 'yes') {
      group.hasContested = true;
      groups.set(currentOffice.key, group);
      pendingCandidate = null;
      return;
    }
    const offBallot =
      pendingCandidate.onBallot === 'no' ||
      /\b(?:appointed|elected)\s+in\s+lieu\b/iu.test(pendingCandidate.status ?? '');
    if (offBallot) {
      groups.set(currentOffice.key, group);
      if (!isExcludedFilerStatus(pendingCandidate.status)) {
        const name = cleanCandidateName(pendingCandidate.name);
        if (name !== null) {
          group.candidates.push({
            name,
            party: cleanParty(pendingCandidate.party),
            statusFlag: 'On Ballot: No',
          });
        }
      }
    }
    pendingCandidate = null;
  };

  for (const rawLine of scrubbed.split('\n')) {
    const line = words(rawLine);
    if (line === '' || /^[-=_*]{4,}$/u.test(line)) continue;

    // Office header line with `Vote For: N`
    const officeMatch =
      /^(?:(?:Contest|Office)\s*:\s*)?(?<office>.+?)\s+(?:[-|]\s*)?(?:Vote\s+For|Number\s+to\s+be\s+Elected)\s*:?\s*(?<mag>\d+)\b/iu.exec(
        line,
      );
    if (officeMatch?.groups?.['office'] !== undefined && officeMatch.groups['mag'] !== undefined) {
      flushCandidate();
      const mag = parsePositiveInt(officeMatch.groups['mag']) ?? 1;
      const { officeTitle, seat } = splitOfficeAndSeat(officeMatch.groups['office']);
      const key = `${normalizeContestKey(defaultJurisdiction ?? '')}::${normalizeContestKey(officeTitle)}`;
      currentOffice = { key, officeTitle, seat, magnitude: mag };
      continue;
    }

    if (currentOffice === null) continue;

    // Single-line candidate entry: `Candidate: Jane Doe | Party: Nonpartisan | Status: Qualified | On Ballot: No`
    const candMatch = /^(?:Candidate(?:\s+Name)?|Name)\s*:\s*(?<rest>.+)$/iu.exec(line);
    if (candMatch?.groups?.['rest'] !== undefined) {
      flushCandidate();
      const rest = candMatch.groups['rest'];
      const onBallotInline = /\bOn\s+Ballot\s*:\s*(Yes|No|Y|N)\b/iu.exec(rest);
      const statusInline = /\bStatus\s*:\s*([^|;]+)/iu.exec(rest);
      const partyInline = /\bParty(?:\s+Preference)?\s*:\s*([^|;]+)/iu.exec(rest);
      const namePart = rest
        .replace(/\|.*$/u, '')
        .replace(/\b(?:Party(?:\s+Preference)?|Status|On\s+Ballot)\s*:.*$/iu, '')
        .trim();
      const onBallotVal = onBallotInline?.[1]?.toLowerCase();
      pendingCandidate = {
        name: namePart,
        party: partyInline?.[1]?.trim() ?? null,
        status: statusInline?.[1]?.trim() ?? null,
        onBallot:
          onBallotVal === 'no' || onBallotVal === 'n'
            ? 'no'
            : onBallotVal === 'yes' || onBallotVal === 'y'
              ? 'yes'
              : null,
      };
      continue;
    }

    // Continuation attribute lines for the current candidate
    const onBallotLine = /\bOn\s+Ballot\s*:\s*(Yes|No|Y|N)\b/iu.exec(line);
    if (onBallotLine?.[1] !== undefined && pendingCandidate !== null) {
      const val = onBallotLine[1].toLowerCase();
      pendingCandidate.onBallot = val === 'no' || val === 'n' ? 'no' : 'yes';
    }
    const statusLine = /\b(?:Filing\s+)?Status\s*:\s*([^|;]+)/iu.exec(line);
    if (statusLine?.[1] !== undefined && pendingCandidate !== null) {
      pendingCandidate.status = words(statusLine[1]);
    }
    const partyLine = /\bParty(?:\s+Preference)?\s*:\s*([^|;]+)/iu.exec(line);
    if (partyLine?.[1] !== undefined && pendingCandidate !== null) {
      pendingCandidate.party = words(partyLine[1]);
    }
  }
  flushCandidate();

  return emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'ca-cfmr009',
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
    },
    strippedCount,
  );
}

const SLO_SUFFIX_RE = /^(?:JR\.?|SR\.?|II|III|IV|V)$/iu;
const SLO_SECTION_RE =
  /^(?:COMMUNITY\s+SERVICES\s+DISTRICTS|SCHOOL\s+DISTRICTS|SPECIAL\s+DISTRICTS)$/iu;
const SLO_SUFFICIENT_START_RE = /^OFFICES\s+WITH\s+SUFFICIENT\s+CANDIDATES\b/iu;
const SLO_INSUFFICIENT_START_RE =
  /^OFFICES\s+WITH\s+NO\s+CANDIDATE\s+OR\s+AN\s+INSUFFICIENT\s+NUMBER\s+OF\s+CANDIDATES\b/iu;
const SLO_VACANCY_ENTRY_RE =
  /^(?<office>.+?)\s+[–—-]\s+(?:(?<filed>\d+)\s+CANDIDATES?\s+FILED|NO\s+CANDIDATES?\s+FILED)\s*\/\s*(?<open>\d+)\s+REMAINING\s+OFFICES?\s+OPEN\b/iu;

function splitSloNames(rawList: string): string[] {
  const pieces = rawList.split(',').map((piece) => words(piece));
  const merged: string[] = [];
  for (const piece of pieces) {
    if (piece === '') continue;
    if (SLO_SUFFIX_RE.test(piece) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1] ?? ''}, ${piece}`;
    } else {
      merged.push(piece);
    }
  }
  return merged;
}

function joinWrappedSloEntries(lines: readonly string[]): string[] {
  const entries: string[] = [];
  let current = '';
  const flush = () => {
    const cleaned = words(current);
    if (cleaned !== '') entries.push(cleaned);
    current = '';
  };
  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\(continued on next page\)$/iu.test(line)) continue;
    if (SLO_SECTION_RE.test(line)) {
      flush();
      continue;
    }
    const startsNew =
      current === '' ||
      (/\s[–—-]\s/u.test(current) &&
        !/[–—,-]$/u.test(current) &&
        !/^(?:AREA|DIVISION|TRUSTEE|TRUTEE|NO\s+CANDIDATES|\d+\s+REMAINING)/iu.test(line) &&
        (/\b(?:DISTRICT|BOARD\s+OF\s+EDUCATION)\b/iu.test(line) || /\s[–—-]\s/u.test(line)));
    if (startsNew) {
      flush();
      current = line;
    } else {
      current = `${current} ${line}`;
    }
  }
  flush();
  return entries;
}

/**
 * Parses San Luis Obispo County's Elections Code 10515 notice listing offices with sufficient
 * candidates (appointed in lieu of election) and offices with insufficient/no candidates
 * (vacancies only, never emitted as winners).
 */
export function parseSloSufficientCandidatesNotice(
  rawText: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'CA').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const jurisdiction = opts.jurisdiction ?? 'San Luis Obispo County';
  const statutoryBasis = 'CA Elec. Code 10515 (San Luis Obispo Notice)';
  const { text: scrubbed, strippedCount } = scrubPiiText(rawText);

  const sufficientLines: string[] = [];
  const insufficientLines: string[] = [];
  let mode: 'preamble' | 'sufficient' | 'insufficient' = 'preamble';

  for (const rawLine of scrubbed.split(/[\n\f]/u)) {
    const line = words(rawLine);
    if (line === '') continue;
    if (SLO_SUFFICIENT_START_RE.test(line)) {
      mode = 'sufficient';
      continue;
    }
    if (SLO_INSUFFICIENT_START_RE.test(line)) {
      mode = 'insufficient';
      continue;
    }
    if (mode === 'sufficient') {
      if (/^candidates\s+does\s+not\s+exceed/iu.test(line)) continue;
      sufficientLines.push(line);
    } else if (mode === 'insufficient') {
      if (
        /^(?:For\s+these|We\s+strongly|Please\s+complete|It\s+is\s+important|Any\s+individual|For\s+the\s+following|provide\s+our|submit|filling|general|timely|adopted|Board\s+of|office\s+will|November|October|special|encourage|meet\s+all|of\s+November)/iu.test(
          line,
        )
      ) {
        continue;
      }
      insufficientLines.push(line);
    }
  }

  const groups = new Map<string, ExplicitGroup>();
  for (const entry of joinWrappedSloEntries(sufficientLines)) {
    // Split on the LAST dash separator (`–`, `—`, or ` - `) so office strings with an internal
    // trustee-area dash (`... GOVERNING BOARD MEMBER – TRUSTEE AREA 2 – KATHRYN MADONNA`) keep
    // the trustee area in the office part.
    const matches = [...entry.matchAll(/\s+[–—-]\s+/gu)];
    const lastSep = matches.at(-1);
    if (lastSep?.index === undefined) continue;
    const rawOffice = words(entry.slice(0, lastSep.index));
    const rawNames = words(entry.slice(lastSep.index + lastSep[0].length));
    if (rawOffice === '' || rawNames === '') continue;
    const names = splitSloNames(rawNames)
      .map((name) => cleanCandidateName(name))
      .filter((name): name is string => name !== null);
    if (names.length === 0) continue;
    const { officeTitle, seat } = splitOfficeAndSeat(rawOffice);
    const key = `${normalizeContestKey(jurisdiction)}::${normalizeContestKey(officeTitle)}`;
    groups.set(key, {
      officeTitle,
      seat,
      jurisdiction,
      magnitude: names.length,
      candidates: names.map((name) => ({
        name,
        party: null,
        statusFlag: 'Appointed in Lieu (Sufficient Candidates)',
      })),
      hasContested: false,
    });
  }

  const result = emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'ca-cfmr009',
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
    },
    strippedCount,
  );

  const extraVacancies: VacancySignal[] = [];
  for (const entry of joinWrappedSloEntries(insufficientLines)) {
    const vac = SLO_VACANCY_ENTRY_RE.exec(entry);
    if (vac?.groups?.['office'] === undefined || vac.groups['open'] === undefined) continue;
    const unfilledSeats = parsePositiveInt(vac.groups['open']);
    if (unfilledSeats === null) continue;
    const qualifiedCount = parsePositiveInt(vac.groups['filed']) ?? 0;
    const { officeTitle, seat } = splitOfficeAndSeat(vac.groups['office']);
    if (officeTitle === '' || containsPii(officeTitle)) continue;
    extraVacancies.push({
      state,
      jurisdiction,
      officeTitle,
      seat,
      electionDate,
      magnitude: qualifiedCount + unfilledSeats,
      qualifiedCount,
      unfilledSeats,
      reason: qualifiedCount === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
      sourceFormat: 'ca-cfmr009',
      sourceUrl: opts.sourceUrl,
    });
  }

  return {
    winners: result.winners,
    vacancies: [...result.vacancies, ...extraVacancies],
    rejected: result.rejected,
    strippedPiiCount: result.strippedPiiCount,
  };
}

const OC_CERT_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(\d{2}|\d{4})\b/u;
const OC_CERT_SANTIAGO_RE = /\bSANTIAGO\s+GEOLOGIC\s+HAZARD\s+ABATEMENT\b/iu;
const OC_CERT_SKIP_LINE_RE =
  /^(?:attachment\s+[a-z0-9]+|page\s+\d+(?:\s+of\s+\d+)?|registrar\s+of\s+voters|certificate\s+of|nominees\s+to\s+be\s+appointed|november\s+\d|effective\b|ef\s+fective\b|fective\b|supervisorial\b|district\s+date\b|witness\s+my\s+hand|bob\s+page\b|i,\s+bob\s+page|my\s+certification|for\s+the\s+20\d\d|during\s+the\s+candidate|i\s+examined|only\s+one\s+candidate|the\s+number\s+of\s+candidates|chairman\s+\w+\s+has\s+nominated|supervisor\s+\w+\s+has\s+nominated|these\s+candidates\s+filed|board\s+of\s+supervisors|certain\s+elective\s+special|in\s+compliance\s+with|if\s+no\s+qualified|the\s+district\s+or\s+division|for\s+any\s+of\s+these|offices,\s+in\s+compliance|special\s+district\s+offices|to\s+be\s+appointed|\*\s*incumbent\b|\*\*\s*appointed\s+incumbent\b|\d+(?:st|nd|rd|th)\s*(?:&|,|\s)*.*district$|^(?:st|nd|rd|th)\b.*district$)/iu;

function parseOcEffectiveIso(rawDate: string): string | null {
  const m = OC_CERT_DATE_RE.exec(rawDate);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function normalizeOcCertificateLines(scrubbed: string): string[] {
  const rawLines = scrubbed
    .split(/[\n\f]/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
  const joined: string[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const cur = rawLines[i] ?? '';
    const next = rawLines[i + 1];
    // Rejoin leading ALL-CAPS fragment split from a heading across PDF text runs
    // (e.g. `E` + `L TORO WATER DISTRICT`, `SAN` + `TA MARGARITA...`, `EAST` + `ORANGE COUNTY...`).
    if (
      next !== undefined &&
      /^[A-Z]{1,5}$/u.test(cur) &&
      /\b(?:DISTRICT|DIST)\b/u.test(next) &&
      (OC_CERT_DATE_RE.test(next) || /^[A-Z0-9\s,./&-]+$/u.test(next))
    ) {
      const sep = cur === 'EAST' && /^ORANGE\b/u.test(next) ? ' ' : '';
      joined.push(`${cur}${sep}${next}`);
      i += 1;
      continue;
    }
    joined.push(cur);
  }
  return joined;
}

type OcParsedHeading = {
  readonly districtName: string;
  readonly seat: string | null;
  readonly isShortTerm: boolean;
  readonly effectiveDate: string | null;
  readonly skip: boolean;
};

function parseOcCertificateHeading(line: string): OcParsedHeading | null {
  const dateMatch = OC_CERT_DATE_RE.exec(line);
  const headPart =
    dateMatch?.index !== undefined ? words(line.slice(0, dateMatch.index)) : words(line);
  if (headPart === '') return null;
  // Require ALL-CAPS heading containing DISTRICT or DIST (including `... DIST` and `... DISTRICT OF ORANGE COUNTY`).
  if (headPart !== headPart.toUpperCase()) return null;
  if (!/\b(?:DISTRICT|DIST)\b/u.test(headPart)) return null;
  if (/^(?:DISTRICT\s+DATE|SUPERVISORIAL\s+DISTRICT|EFFECTIVE\s+DATE)$/u.test(headPart)) {
    return null;
  }

  const effectiveDate = dateMatch !== null ? parseOcEffectiveIso(dateMatch[0]) : null;
  if (OC_CERT_SANTIAGO_RE.test(headPart)) {
    return {
      districtName: headPart,
      seat: null,
      isShortTerm: false,
      effectiveDate,
      skip: true,
    };
  }

  let body = headPart;
  let isShortTerm = false;
  let seat: string | null = null;

  if (/,?\s*\bSHORT\s+TERM\b/u.test(body)) {
    isShortTerm = true;
    body = words(body.replace(/,?\s*\bSHORT\s+TERM\b/gu, ''));
  }
  body = words(body.replace(/,?\s*\bFULL\s+TERM\b/gu, ''));

  // Handle `DIVISION N`, official PDF typo `DIVISON N`, `TRUSTEE AREA N`, `AREA N`, `SEAT N`.
  const divMatch =
    /,?\s*\b(?:DIVISI?ON|TRUSTEE\s+AREA|AREA|SEAT)\s*(?:NO\.?\s*)?(\d+[A-Z]?|[IVX]{1,4}|[A-Z])\b/u.exec(
      body,
    );
  if (divMatch?.[1] !== undefined) {
    const label = /\bTRUSTEE\s+AREA\b/u.test(divMatch[0])
      ? 'Trustee Area'
      : /\bAREA\b/u.test(divMatch[0])
        ? 'Area'
        : /\bSEAT\b/u.test(divMatch[0])
          ? 'Seat'
          : 'Division';
    seat = `${label} ${divMatch[1]}`;
    body = words(body.replace(divMatch[0], ''));
  }

  body = body
    .replace(/,\s*$/u, '')
    .replace(/\bDIST\b$/u, 'DISTRICT')
    .replace(/\s*\/\s*/gu, '-');

  return {
    districtName: words(body),
    seat,
    isShortTerm,
    effectiveDate,
    skip: false,
  };
}

/**
 * Parses Orange County Registrar of Voters Certificates of Nominees to be Appointed in Lieu of
 * Election (2024 and 2026 primary certificates and supplemental addenda).
 *
 * Reads ALL-CAPS district headings (body, division, full vs short term, effective first day)
 * including headings ending in `DIST` or carrying `OF ORANGE COUNTY` after `DISTRICT`, parses
 * nominee names below (`*` sitting member, `**` appointed incumbent), skips Santiago Geologic
 * Hazard Abatement District, and omits 2024 short terms that ended in December 2026.
 */
export function parseOcAppointmentInLieuCertificate(
  rawText: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'CA').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const jurisdiction = opts.jurisdiction ?? 'Orange County';
  const statutoryBasis = 'CA Elec. Code 10515 (Orange County Registrar Certificate)';
  const { text: scrubbed, strippedCount } = scrubPiiText(rawText);

  const lines = normalizeOcCertificateLines(scrubbed);
  const groups = new Map<string, ExplicitGroup>();
  let current: OcParsedHeading | null = null;
  let seq = 0;

  for (const line of lines) {
    if (OC_CERT_SKIP_LINE_RE.test(line)) {
      if (
        /^(?:\*\s*incumbent|\*\*\s*appointed\s+incumbent|witness\s+my\s+hand|registrar\s+of\s+voters)/iu.test(
          line,
        )
      ) {
        current = null;
      }
      continue;
    }

    const heading = parseOcCertificateHeading(line);
    if (heading !== null) {
      current = heading;
      continue;
    }

    if (current === null || current.skip) continue;
    // Skip any standalone stray page/date/footer text.
    if (/^\d+$/u.test(line) || line.length < 3 || line.length > 90) continue;
    if (
      /\b(?:elections\s+code|board\s+of\s+supervisors|hereby\s+certify|declaration\s+of\s+candidacy|qualified\s+to\s+be\s+placed)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Parse candidate annotations: `*` sitting member, `**` appointed incumbent, and optional `(Four-year term)` / `(Two-year term)`.
    const isAppointed = /\*\*/u.test(line);
    const isIncumbent = !isAppointed && /\*/u.test(line);
    const lineShortTerm = /\(\s*(?:two-?year|short)\s+term\s*\)/iu.test(line);
    const effectiveShortTerm = current.isShortTerm || lineShortTerm;

    // Skip 2024 short terms that ended in December 2026.
    const effectiveYear = current.effectiveDate?.slice(0, 4) ?? electionDate?.slice(0, 4) ?? null;
    if (effectiveShortTerm && effectiveYear === '2024') continue;

    const strippedName = words(
      line
        .replace(/\*+/gu, ' ')
        .replace(/\(\s*(?:four-?year|two-?year|full|short)\s+term\s*\)/giu, ' ')
        .replace(/\s+Attachment\s+[A-Z0-9]+(?:\s+Page\s+\d+(?:\s+of\s+\d+)?)?\s*$/iu, ' ')
        .replace(/\s+Page\s+\d+\s+of\s+\d+\s*$/iu, ' ')
        .replace(/\s*[“"][^”"]*[”"]\s*/gu, ' '),
    );
    const cleaned = cleanCandidateName(strippedName);
    if (cleaned === null) continue;

    const statusParts = ['Appointed in Lieu'];
    if (isAppointed) statusParts.push('Appointed Incumbent');
    else if (isIncumbent) statusParts.push('Incumbent');
    if (current.effectiveDate !== null) statusParts.push(`Effective ${current.effectiveDate}`);

    const officeTitle = [
      current.districtName,
      current.seat,
      effectiveShortTerm ? 'Short Term' : null,
    ]
      .filter((part): part is string => part !== null && part !== '')
      .join(', ');

    const groupKey = `${normalizeContestKey(jurisdiction)}::${normalizeContestKey(officeTitle)}::${current.effectiveDate ?? String(seq)}`;
    const existing = groups.get(groupKey);
    if (existing !== undefined) {
      existing.candidates.push({
        name: cleaned,
        party: null,
        statusFlag: statusParts.join(' | '),
      });
      groups.set(groupKey, {
        ...existing,
        magnitude: existing.candidates.length,
      });
    } else {
      seq += 1;
      groups.set(groupKey, {
        officeTitle,
        seat: current.seat,
        jurisdiction,
        magnitude: 1,
        candidates: [
          {
            name: cleaned,
            party: null,
            statusFlag: statusParts.join(' | '),
          },
        ],
        hasContested: false,
      });
    }
  }

  return emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'ca-cfmr009',
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
    },
    strippedCount,
  );
}

/**
 * Path A2: Parses San Diego-style candidate filing exports with explicit `Election = NO` and
 * `Winner = YES` columns (immediately stripping any PII columns).
 */
export function parseSanDiegoUnopposedCsv(
  raw: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'CA').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const defaultJurisdiction = opts.jurisdiction ?? 'San Diego County';
  const { rows, strippedPiiCount } = parseTabularRecords(raw);
  const groups = new Map<string, ExplicitGroup>();

  for (const row of rows) {
    const officeRaw = lookupColumn(row, ['office', 'contest', 'officetitle', 'contesttitle']);
    const candidateRaw = lookupColumn(row, ['candidate', 'candidatename', 'name', 'ballotname']);
    const electionFlag = (
      lookupColumn(row, ['election', 'onballot', 'electionheld']) ?? ''
    ).toUpperCase();
    const winnerFlag = (
      lookupColumn(row, ['winner', 'elected', 'appointedinlieu']) ?? ''
    ).toUpperCase();
    const statusRaw = lookupColumn(row, ['status', 'candidatestatus', 'filingstatus']);
    const partyRaw = lookupColumn(row, ['party', 'partypreference']);
    const voteForRaw = lookupColumn(row, ['votefor', 'seats', 'numtoelect', 'magnitude']);
    const jurisdiction =
      lookupColumn(row, ['jurisdiction', 'district', 'county']) ?? defaultJurisdiction;

    if (officeRaw === null || officeRaw === '') continue;
    const magnitude = parsePositiveInt(voteForRaw) ?? 1;
    const { officeTitle, seat } = splitOfficeAndSeat(officeRaw);
    const key = `${normalizeContestKey(jurisdiction)}::${normalizeContestKey(officeTitle)}`;

    if (electionFlag === 'YES' || electionFlag === 'Y') {
      const existing = groups.get(key);
      if (existing !== undefined) existing.hasContested = true;
      continue;
    }
    if (electionFlag !== 'NO' && electionFlag !== 'N') continue;

    const group = groups.get(key) ?? {
      officeTitle,
      seat,
      jurisdiction,
      magnitude,
      candidates: [],
      hasContested: false,
    };
    groups.set(key, group);

    if (winnerFlag !== 'YES' && winnerFlag !== 'Y') continue;
    if (isExcludedFilerStatus(statusRaw)) continue;
    const name = candidateRaw === null ? null : cleanCandidateName(candidateRaw);
    if (name === null) continue;
    group.candidates.push({
      name,
      party: cleanParty(partyRaw),
      statusFlag: 'Election=NO, Winner=YES',
    });
  }

  return emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'ca-san-diego',
      statutoryBasis: 'CA Elec. Code 10515 (Election=NO, Winner=YES)',
      sourceUrl: opts.sourceUrl,
    },
    strippedPiiCount,
  );
}

/**
 * Path A3: Parses Florida Division of Elections / County Supervisor of Elections exports
 * carrying explicit `Unopposed` or `Elected` status flags (stripping all PII columns).
 */
export function parseFlUnopposedCsv(
  raw: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'FL').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const defaultJurisdiction = opts.jurisdiction ?? null;
  const { rows, strippedPiiCount } = parseTabularRecords(raw);
  const groups = new Map<string, ExplicitGroup>();

  for (const row of rows) {
    const officeRaw = lookupColumn(row, [
      'office',
      'officetitle',
      'contest',
      'contestname',
      'race',
    ]);
    const directName = lookupColumn(row, ['candidate', 'candidatename', 'name', 'fullname']);
    const first = lookupColumn(row, ['firstname', 'first', 'canfirstname']);
    const last = lookupColumn(row, ['lastname', 'last', 'canlastname']);
    const candidateRaw =
      directName !== null && directName !== ''
        ? directName
        : first !== null && last !== null && first !== '' && last !== ''
          ? `${first} ${last}`
          : null;
    const statusRaw = lookupColumn(row, [
      'status',
      'candidatestatus',
      'qualifyingstatus',
      'result',
    ]);
    const partyRaw = lookupColumn(row, ['party', 'partyname', 'partycode']);
    const voteForRaw = lookupColumn(row, ['votefor', 'seats', 'magnitude', 'numtoelect']);
    const jurisdiction =
      lookupColumn(row, ['county', 'jurisdiction', 'municipality']) ?? defaultJurisdiction;

    if (officeRaw === null || officeRaw === '' || statusRaw === null) continue;
    if (isExcludedFilerStatus(statusRaw)) continue;

    const statusNorm = words(statusRaw);
    const isUnopposedOrElected = /\b(?:unopposed|elected)\b/iu.test(statusNorm);
    if (!isUnopposedOrElected) continue;

    const magnitude = parsePositiveInt(voteForRaw) ?? 1;
    const { officeTitle, seat } = splitOfficeAndSeat(officeRaw);
    const key = `${normalizeContestKey(jurisdiction ?? '')}::${normalizeContestKey(officeTitle)}`;
    const group = groups.get(key) ?? {
      officeTitle,
      seat,
      jurisdiction,
      magnitude,
      candidates: [],
      hasContested: false,
    };
    groups.set(key, group);

    const name = candidateRaw === null ? null : cleanCandidateName(candidateRaw);
    if (name === null) continue;
    group.candidates.push({
      name,
      party: cleanParty(partyRaw),
      statusFlag: statusNorm,
    });
  }

  return emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'fl-unopposed',
      statutoryBasis: 'FL Stat. 101.151(7) / 101.252 (Unopposed/Elected)',
      sourceUrl: opts.sourceUrl,
    },
    strippedPiiCount,
  );
}

/**
 * Path A3b: Parses a Florida Voter Focus `candidate_pr.php` HTML group page into county-scoped
 * `UnopposedWinnerRecord` entries carrying vote dates for `Elected` and `Unopposed` candidates.
 */
export function parseFlVoterFocusCandidateHtml(
  html: string,
  opts: {
    readonly county: string;
    readonly groupNumber: number;
    readonly voteDate: string;
    readonly sourceUrl?: string;
  },
): UnopposedEngineResult {
  const parsed = parseFlVoterFocusCandidatePage(html, opts);
  const winners = flVoterFocusWinnersToUnopposedRecords(parsed.winners);
  return {
    winners,
    vacancies: [],
    rejected: [],
    strippedPiiCount: parsed.droppedContact,
  };
}

/**
 * Path A4: Parses Louisiana Secretary of State candidate qualifying exports carrying explicit
 * `Unopposed` status flags (stripping all PII columns).
 */
export function parseLaUnopposedCsv(
  raw: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  const state = (opts.state ?? 'LA').toUpperCase();
  const electionDate = opts.electionDate ?? null;
  const defaultJurisdiction = opts.jurisdiction ?? null;
  const { rows, strippedPiiCount } = parseTabularRecords(raw);
  const groups = new Map<string, ExplicitGroup>();

  for (const row of rows) {
    const officeBase = lookupColumn(row, ['office', 'officetitle', 'officename', 'contest']);
    const officeDesc = lookupColumn(row, ['officetitledescription', 'description']);
    const officeRaw =
      officeBase !== null && officeDesc !== null && officeDesc !== ''
        ? `${officeBase}, ${officeDesc}`
        : officeBase;
    const candidateSingle = lookupColumn(row, ['candidate', 'candidatename', 'name', 'ballotname']);
    const firstPart = lookupColumn(row, ['ballotfirstname', 'firstname']);
    const lastPart = lookupColumn(row, ['ballotlastname', 'lastname']);
    const suffixPart = lookupColumn(row, ['ballotsuffix', 'suffix']);
    const candidateRaw =
      candidateSingle ??
      (firstPart !== null && lastPart !== null
        ? [firstPart, lastPart, suffixPart].filter(Boolean).join(' ')
        : null);
    const statusRaw = lookupColumn(row, [
      'outcome',
      'status',
      'qualifyingstatus',
      'candidatestatus',
    ]);
    const partyRaw = lookupColumn(row, ['party', 'partyaffiliation', 'partycode']);
    const voteForRaw = lookupColumn(row, [
      'numbertobeelected',
      'seats',
      'votefor',
      'numtoelect',
      'magnitude',
    ]);
    const jurisdiction =
      lookupColumn(row, ['parish', 'jurisdiction', 'municipality']) ?? defaultJurisdiction;

    if (officeRaw === null || officeRaw === '' || statusRaw === null) continue;
    if (isExcludedFilerStatus(statusRaw)) continue;

    const statusNorm = words(statusRaw);
    if (!/\bunopposed\b/iu.test(statusNorm)) continue;

    const magnitude = parsePositiveInt(voteForRaw) ?? 1;
    const { officeTitle, seat } = splitOfficeAndSeat(officeRaw);
    const key = `${normalizeContestKey(jurisdiction ?? '')}::${normalizeContestKey(officeTitle)}`;
    const group = groups.get(key) ?? {
      officeTitle,
      seat,
      jurisdiction,
      magnitude,
      candidates: [],
      hasContested: false,
    };
    groups.set(key, group);

    const name = candidateRaw === null ? null : cleanCandidateName(candidateRaw);
    if (name === null) continue;
    group.candidates.push({
      name,
      party: cleanParty(partyRaw),
      statusFlag: statusNorm,
    });
  }

  return emitExplicitGroups(
    groups,
    {
      state,
      electionDate,
      sourceFormat: 'la-unopposed',
      statutoryBasis: 'LA R.S. 18:511(B) (Unopposed)',
      sourceUrl: opts.sourceUrl,
    },
    strippedPiiCount,
  );
}

/** Dispatches Path A explicit-status-flag parsing by format. */
export function parseExplicitUnopposedReport(
  format: ExplicitUnopposedFormat,
  raw: string,
  opts: ExplicitReportOptions,
): UnopposedEngineResult {
  switch (format) {
    case 'ca-cfmr009':
      return parseCaCfmr009Report(raw, opts);
    case 'ca-san-diego':
      return parseSanDiegoUnopposedCsv(raw, opts);
    case 'fl-unopposed':
      return parseFlUnopposedCsv(raw, opts);
    case 'la-unopposed':
      return parseLaUnopposedCsv(raw, opts);
  }
}

// --- Path B: Exact Set Subtraction (Qualified_Filers - Contested_Ballot) ------------------------

export type CancellationOrderProof = {
  readonly documentRef: string;
  readonly orderDate: string;
  readonly sourceUrl: string;
};

export type QualifiedFilerInput = {
  readonly contestKey: string;
  readonly officeTitle: string;
  readonly jurisdiction?: string | null;
  readonly seat?: string | null;
  readonly magnitude: number;
  readonly candidateName: string;
  readonly party?: string | null;
  readonly status: string;
};

export type SetSubtractionInput = {
  readonly state: string;
  readonly policy: SoleCandidatePolicy;
  readonly cancellationOrderProof?: CancellationOrderProof | null;
  /** ISO date (`YYYY-MM-DD`) when the qualified-filers snapshot was published. */
  readonly snapshotDate: string;
  /** ISO date (`YYYY-MM-DD`) of the final filing/withdrawal/write-in qualification deadline. */
  readonly finalDeadlineDate: string;
  readonly electionDate?: string | null;
  readonly sourceUrl: string;
  readonly statutoryBasis?: string | null;
  readonly filers: readonly QualifiedFilerInput[];
  /** Contest keys present on the official contested ballot (excluded from unopposed derivation). */
  readonly contestedBallotKeys: ReadonlySet<string> | readonly string[];
};

function hasValidCancellationProof(
  proof: CancellationOrderProof | null | undefined,
  finalDeadlineDate: string,
): boolean {
  if (proof === null || proof === undefined) return false;
  if (words(proof.documentRef) === '' || words(proof.sourceUrl) === '') return false;
  if (!isValidIsoDate(proof.orderDate)) return false;
  return proof.orderDate > finalDeadlineDate;
}

/**
 * Path B: Exact set subtraction (`Qualified_Filers - Contested_Ballot`).
 *
 * Enforces all five statutory safety invariants:
 *   1. Policy gate: `off_ballot_declared` allowed; `off_ballot_if_local_vote` requires valid
 *      post-deadline `cancellationOrderProof`; `writein_can_beat` and `on_ballot` hard-blocked.
 *   2. Snapshot deadline gate: `snapshotDate > finalDeadlineDate` strictly required.
 *   3. Qualification filter: excludes `Withdrawn`, `Disqualified`, `Did Not Qualify`, etc.
 *   4. Cardinality & ballot exclusion: `0 < qualified.length <= magnitude` AND contest not in
 *      `contestedBallotKeys`.
 *   5. Explicit vacancy emission: emits `unfilledSeats: magnitude - qualified.length` whenever
 *      `qualified.length < magnitude` on an uncontested off-ballot contest.
 */
export function deriveUnopposedBySetSubtraction(input: SetSubtractionInput): UnopposedEngineResult {
  const state = input.state.toUpperCase();
  const electionDate = input.electionDate ?? null;
  const rejected: RejectedContest[] = [];
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];

  // Group all distinct contests upfront so policy/deadline rejections report every affected contest.
  type ContestBucket = {
    readonly rawContestKey: string;
    readonly normalizedKey: string;
    readonly officeTitle: string;
    readonly jurisdiction: string | null;
    readonly seat: string | null;
    readonly magnitude: number;
    readonly filers: QualifiedFilerInput[];
  };
  const contests = new Map<string, ContestBucket>();
  for (const filer of input.filers) {
    const normalizedKey = normalizeContestKey(filer.contestKey);
    const existing = contests.get(normalizedKey);
    if (existing !== undefined) {
      existing.filers.push(filer);
    } else {
      const split = splitOfficeAndSeat(filer.officeTitle);
      contests.set(normalizedKey, {
        rawContestKey: filer.contestKey,
        normalizedKey,
        officeTitle: split.officeTitle,
        jurisdiction: filer.jurisdiction ?? null,
        seat: filer.seat ?? split.seat,
        magnitude: filer.magnitude,
        filers: [filer],
      });
    }
  }

  const rejectAll = (reason: RejectionReason, detail: string): UnopposedEngineResult => {
    for (const contest of contests.values()) {
      rejected.push({
        contestKey: contest.rawContestKey,
        officeTitle: contest.officeTitle,
        reason,
        detail,
      });
    }
    return { winners: [], vacancies: [], rejected, strippedPiiCount: 0 };
  };

  // Invariant 1: Statutory policy safety gate
  switch (input.policy) {
    case 'writein_can_beat':
      return rejectAll(
        'policy_blocked_writein_can_beat',
        'Hard-blocked: write-in candidates can defeat sole filers under state statute.',
      );
    case 'on_ballot':
      return rejectAll(
        'policy_blocked_on_ballot',
        'Hard-blocked: sole candidates remain on the ballot and must win votes.',
      );
    case 'off_ballot_if_local_vote':
      if (!hasValidCancellationProof(input.cancellationOrderProof, input.finalDeadlineDate)) {
        return rejectAll(
          'missing_cancellation_order',
          'Policy off_ballot_if_local_vote requires explicit post-deadline cancellation order proof.',
        );
      }
      break;
    case 'off_ballot_declared':
      break;
  }

  // Invariant 2: Strict post-deadline snapshot gate (`snapshotDate > finalDeadlineDate`)
  if (
    !isValidIsoDate(input.snapshotDate) ||
    !isValidIsoDate(input.finalDeadlineDate) ||
    !(input.snapshotDate > input.finalDeadlineDate)
  ) {
    return rejectAll(
      'pre_deadline_snapshot',
      `Snapshot date (${input.snapshotDate}) must be strictly after final deadline date (${input.finalDeadlineDate}).`,
    );
  }

  // Normalize contested ballot contest keys
  const contestedNormalized = new Set<string>();
  for (const key of input.contestedBallotKeys) {
    contestedNormalized.add(normalizeContestKey(key));
  }

  const statutoryBasis =
    input.statutoryBasis ??
    (input.policy === 'off_ballot_if_local_vote' && input.cancellationOrderProof
      ? `Cancellation Order ${words(input.cancellationOrderProof.documentRef)} (${input.cancellationOrderProof.orderDate})`
      : 'Statutory off-ballot unopposed declaration');

  for (const contest of contests.values()) {
    if (!Number.isInteger(contest.magnitude) || contest.magnitude < 1) {
      rejected.push({
        contestKey: contest.rawContestKey,
        officeTitle: contest.officeTitle,
        reason: 'invalid_magnitude',
        detail: `Invalid seat magnitude: ${String(contest.magnitude)}.`,
      });
      continue;
    }

    // Invariant 4a: Contest must NOT appear in contested ballot set
    if (contestedNormalized.has(contest.normalizedKey)) {
      rejected.push({
        contestKey: contest.rawContestKey,
        officeTitle: contest.officeTitle,
        reason: 'present_in_contested_ballot',
        detail: 'Contest appears on the contested ballot and cannot be derived off-ballot.',
      });
      continue;
    }

    // Invariant 3: Exclude Withdrawn | Disqualified | Did Not Qualify and deduplicate qualified names
    const seenNames = new Set<string>();
    const qualified: { readonly name: string; readonly party: string | null }[] = [];
    for (const filer of contest.filers) {
      if (isExcludedFilerStatus(filer.status)) continue;
      const cleanedName = cleanCandidateName(filer.candidateName);
      if (cleanedName === null) {
        if (containsPii(filer.candidateName)) {
          rejected.push({
            contestKey: contest.rawContestKey,
            officeTitle: contest.officeTitle,
            reason: 'pii_detected',
            detail: 'Candidate entry contained personal contact or voter-ID data.',
          });
        }
        continue;
      }
      const dedupeKey = cleanedName.toLowerCase();
      if (seenNames.has(dedupeKey)) continue;
      seenNames.add(dedupeKey);
      qualified.push({ name: cleanedName, party: cleanParty(filer.party) });
    }

    // Invariant 4b: Check `0 < qualified.length <= magnitude`
    if (qualified.length > contest.magnitude) {
      rejected.push({
        contestKey: contest.rawContestKey,
        officeTitle: contest.officeTitle,
        reason: 'contested_exceeds_magnitude',
        detail: `${String(qualified.length)} qualified filers exceed magnitude ${String(contest.magnitude)}.`,
      });
      continue;
    }

    if (qualified.length === 0) {
      // Invariant 5: All seats unfilled -> emit explicit vacancy signal and reject winner derivation
      vacancies.push({
        state,
        jurisdiction: contest.jurisdiction,
        officeTitle: contest.officeTitle,
        seat: contest.seat,
        electionDate,
        magnitude: contest.magnitude,
        qualifiedCount: 0,
        unfilledSeats: contest.magnitude,
        reason: 'no_qualified_candidates',
        sourceFormat: 'set-subtraction',
        sourceUrl: input.sourceUrl,
      });
      rejected.push({
        contestKey: contest.rawContestKey,
        officeTitle: contest.officeTitle,
        reason: 'no_qualified_filers',
        detail: `0 qualified filers remain after excluding withdrawn/disqualified filings; ${String(contest.magnitude)} seat(s) unfilled.`,
      });
      continue;
    }

    // Emit unopposed winners
    let emitted = 0;
    for (const candidate of qualified) {
      const record = buildWinnerRecord({
        path: 'set_subtraction',
        state,
        jurisdiction: contest.jurisdiction,
        officeTitle: contest.officeTitle,
        seat: contest.seat,
        electionDate,
        candidateName: candidate.name,
        party: candidate.party,
        magnitude: contest.magnitude,
        statusFlag: 'Set Subtraction (Off-Ballot Unopposed)',
        sourceFormat: 'set-subtraction',
        statutoryBasis,
        sourceUrl: input.sourceUrl,
      });
      if (record === null) {
        rejected.push({
          contestKey: contest.rawContestKey,
          officeTitle: contest.officeTitle,
          reason: 'pii_detected',
          detail: 'Contest metadata or candidate entry failed PII check.',
        });
        continue;
      }
      winners.push(record);
      emitted += 1;
    }

    // Invariant 5: Emit explicit vacancy signal when qualified < magnitude
    if (emitted < contest.magnitude) {
      vacancies.push({
        state,
        jurisdiction: contest.jurisdiction,
        officeTitle: contest.officeTitle,
        seat: contest.seat,
        electionDate,
        magnitude: contest.magnitude,
        qualifiedCount: emitted,
        unfilledSeats: contest.magnitude - emitted,
        reason: emitted === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
        sourceFormat: 'set-subtraction',
        sourceUrl: input.sourceUrl,
      });
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount: 0 };
}

// --- Path C: Cancellation Notices (UT PMN, DE, AZ 16-410/16-822, TX Forms 13-1/13-2) ------------

export type CancellationNoticeOptions = {
  readonly county?: string | null;
  readonly jurisdiction?: string | null;
  readonly electionDate?: string | null;
  readonly sourceUrl: string;
};

type NoticeSpec = {
  readonly state: string;
  readonly format: CancellationNoticeFormat;
  readonly statutoryBasis: string;
  readonly triggerPattern: RegExp;
};

const NOTICE_SPECS: Readonly<Record<CancellationNoticeFormat, NoticeSpec>> = {
  'ut-pmn': {
    state: 'UT',
    format: 'ut-pmn',
    statutoryBasis: 'UT Code 20A-1-206 (Public Notice of Election Cancellation)',
    triggerPattern:
      /\b(?:20A-1-206|cancel(?:ed|led|lation)\s+of\s+(?:the\s+)?(?:municipal|local|district|general|primary)?\s*election|election\s+(?:has\s+been\s+|is\s+)?cancel(?:ed|led))\b/iu,
  },
  'de-canceled': {
    state: 'DE',
    format: 'de-canceled',
    statutoryBasis: 'DE Title 15 (Election Canceled - Unopposed)',
    triggerPattern:
      /\b(?:election\s+(?:has\s+been\s+|is\s+)?cancel(?:ed|led)|notice\s+of\s+cancel(?:ed|lation)\s+of\s+election|no\s+election\s+(?:will\s+be|shall\s+be)\s+held)\b/iu,
  },
  'az-cancellation': {
    state: 'AZ',
    format: 'az-cancellation',
    statutoryBasis: 'AZ A.R.S. 16-410 / 16-822 (Election Cancellation & Appointment)',
    triggerPattern:
      /\b(?:16-410|16-822|15-424|15-1442|48-(?:802|1012|1908|2010)|canceable|cancel(?:ing|ling|ed|led|lation)\s+(?:the\s+)?(?:[\w\s]{0,40})?election|request\s+for\s+appointment[\s\S]{0,400}insufficient\s+candidates)\b/iu,
  },
  'tx-form-13': {
    state: 'TX',
    format: 'tx-form-13',
    statutoryBasis: 'TX Elec. Code 2.052-2.053 (Form 13-1 / Form 13-2)',
    triggerPattern:
      /\b(?:form\s*13-[12]|order\s+of\s+cancel(?:ed|lation)|certification\s+of\s+unopposed\s+candidates|2\.05[123])\b/iu,
  },
  'co-cancellation': {
    state: 'CO',
    format: 'co-cancellation',
    statutoryBasis: 'C.R.S. 1-5-208(1.5) / 1-13.5-513 / 31-10-507 (Notice of Cancellation)',
    triggerPattern:
      /\b(?:1-5-208|1-13\.5-513|31-10-507|notice\s+of\s+cancel(?:ed|lation)\s+of\s+(?:regular\s+)?election|election\s+(?:has\s+been\s+|is\s+hereby\s+|is\s+)?cancel(?:ed|led)|deemed\s+elected\s+by\s+acclamation)\b/iu,
  },
  'ok-unopposed': {
    state: 'OK',
    format: 'ok-unopposed',
    statutoryBasis: '26 O.S. 6-102 (Unopposed Candidate Certificate of Election)',
    triggerPattern:
      /\b(?:26\s+o\.?s\.?\s*§?\s*6-102|certificate\s+of\s+election\s*[-–—]?\s*unopposed|elected\s+unopposed|unopposed\s+candidates?\s+declared\s+elected)\b/iu,
  },
  'md-municipal-cancellation': {
    state: 'MD',
    format: 'md-municipal-cancellation',
    statutoryBasis: 'MD Municipal Charter (Cancelled Unopposed Municipal Election)',
    triggerPattern:
      /\b(?:municipal\s+election\s+(?:has\s+been\s+|is\s+)?cancel(?:ed|led)|notice\s+of\s+cancel(?:ed|lation)\s+of\s+(?:the\s+)?(?:town|city|municipal)\s+election|no\s+(?:town|city|municipal)\s+election\s+(?:will|shall)\s+be\s+held)\b/iu,
  },
  'id-nez-perce-unopposed': {
    state: 'ID',
    format: 'id-nez-perce-unopposed',
    statutoryBasis: 'Idaho Code 34-1407 / 50-405 (Unopposed / Non-Election Winner Declaration)',
    triggerPattern:
      /\b(?:nez\s+perce|unopposed|elected\s+without\s+(?:an?\s+)?election|no\s+election\s+(?:required|held)|non[-\s]?election|declared\s+elected)\b/iu,
  },
  'mo-st-charles-non-election': {
    state: 'MO',
    format: 'mo-st-charles-non-election',
    statutoryBasis: 'RSMo 115.124 (Filing-Stage Non-Election Notice)',
    triggerPattern: /\b(?:non[-\s]?election|no\s+election|115\.124)\b/iu,
  },
};

const NOTICE_HEADER_SKIP =
  /^(?:office|contest|position|title)\s*[\t|:]\s*(?:candidate|name|unopposed)/iu;

const NOTICE_OFFICE_CANDIDATE_LINE =
  /^(?:[-*•]\s*)?(?:(?:Office|Position|Contest)\s*:\s*)?(?<office>[A-Za-z0-9][^|:—–\n]{2,110}?)(?:\s*\((?:Vote\s+For|Seats?)\s*:?\s*(?<mag1>\d+)\))?\s*(?:\||—|–|:|\s-\s)\s*(?:(?:Candidate|Winner|Appointed|Declared\s+Elected|Unopposed\s+Candidate)\s*:\s*)?(?<cand>[A-Za-z][A-Za-z.'’; -]{2,140}?)(?:\s*\((?<party>Democrat(?:ic)?|Republican|Libertarian|Independent|Nonpartisan|DEM|REP|LIB|IND|NP|D|R)\))?(?:\s*\((?:Vote\s+For|Seats?)\s*:?\s*(?<mag2>\d+)\))?(?:\s*[-–—]\s*(?:declared\s+elected|elected|appointed|unopposed))?\.?$/iu;

const NOTICE_PROSE_DECLARED =
  /\b(?<cand>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s+(?:is\s+hereby\s+|has\s+been\s+|is\s+)?(?:declared\s+elected|appointed(?:\s+in\s+lieu\s+of\s+election)?|deemed\s+elected)\s+(?:to\s+(?:the\s+office\s+of\s+)?|as\s+)(?<office>[A-Za-z0-9][A-Za-z0-9 ,.'#/-]{2,90}?)(?:\.|;|$)/gu;

const NOTICE_VACANCY_LINE =
  /^(?:[-*•]\s*)?(?:(?:Office|Position|Contest)\s*:\s*)?(?<office>[A-Za-z0-9][^|:—–\n]{2,110}?)(?:\s*\((?:Vote\s+For|Seats?)\s*:?\s*(?<mag>\d+)\))?\s*(?:\||—|–|:|\s-\s)\s*(?:no\s+(?:qualified\s+)?candidates?\s+filed|vacant|unfilled(?:\s+seats?\s*:\s*(?<unfilled>\d+))?)\b/iu;

// --- Utah PMN cancellation-notice helpers -------------------------------------------------------

export type UtahPmnSearchQuery = {
  readonly title: string;
  readonly agenda: string;
  readonly maxRowsPerWindow: number;
};

/**
 * Returns the two targeted Utah Public Notice Website (PMN) search queries for election
 * cancellation notices, keeping each date window below 25 rows.
 */
export function buildUtahPmnSearchQueries(): readonly UtahPmnSearchQuery[] {
  return [
    { title: 'cancel', agenda: 'elected', maxRowsPerWindow: 25 },
    { title: 'cancel', agenda: 'election', maxRowsPerWindow: 25 },
  ];
}

/**
 * Computes the statutory Utah municipal/local term end date (`YYYY-12-31`) from an odd-year
 * election date or term start year and term length, correcting notices that misprint a 4-year
 * term as ending one year too late (e.g. Jan 1, 2026 - Dec 31, 2030 -> `2029-12-31`).
 */
export function computeUtahStatutoryTermEnd(
  electionDate: string | null,
  termYears: number | null,
  startYearHint?: number | null,
): string | null {
  if (termYears === null || !Number.isInteger(termYears) || termYears < 1 || termYears > 6) {
    return null;
  }
  const electionYear =
    electionDate !== null && isValidIsoDate(electionDate) ? Number(electionDate.slice(0, 4)) : null;
  const startYear =
    startYearHint !== undefined && startYearHint !== null && Number.isInteger(startYearHint)
      ? startYearHint
      : electionYear !== null
        ? electionYear + 1
        : null;
  if (startYear === null) return null;
  return `${String(startYear + termYears - 1)}-12-31`;
}

const UT_SIGNING_STAFF_RE =
  /\b(?:(?:city|town|village|district|board|deputy|county)\s+(?:clerk|recorder|secretary|attorney|manager|administrator)|clerk\s*\/\s*recorder|recorder\s*\/\s*clerk|elections?\s+officer|attest(?:ed)?\s*:|posted\s+by|published\s+by|submitted\s+by|signed\s+by|certified\s+by|for\s+(?:questions|information|accommodations)\s+contact)\b/iu;

const UT_DRAFT_RESOLUTION_RE =
  /\b(?:draft\s+resolution|proposed\s+resolution|discussion\s+and\s+possible\s+action\s+to\s+cancel|to\s+consider\s+cancel(?:l)?ing|public\s+hearing\s+to\s+consider\s+cancel(?:l)?ing|agenda\s+item\b[^.\n]{0,80}\bcancel(?:l)?(?:ing|ation)?)\b/iu;

const UT_ENACTED_CANCELLATION_RE =
  /\b(?:declared\s+elected|considered\s+to\s+be\s+elected|deemed\s+elected|hereby\s+cancel(?:s|ed|led)|has\s+been\s+cancel(?:ed|led)|is\s+(?:hereby\s+)?cancel(?:ed|led)|will\s+be\s+filled\s+on\b)\b/iu;

const UT_CONTESTED_SECTION_RE =
  /\b(?:contested\s+(?:races?|offices?|elections?)|remaining\s+on\s+the\s+ballot|offices?\s+on\s+the\s+ballot|election\s+will\s+(?:still\s+)?be\s+held\s+for)\b/iu;

const UT_TERM_PREFIX_RE = /^(?<years>\d)\s*[-\s]?year(?:\s+term)?\s*[:–—-]\s*(?<rest>.+)$/iu;

const UT_HEADING_OFFICE_RE =
  /^(?:(?:CANDIDATES?\s+)?(?:DECLARED\s+ELECTED|ELECTED\s+UNOPPOSED|UNOPPOSED)\s+(?:TO\s+)?(?:THE\s+)?(?:OFFICE\s+OF\s+)?(?<off1>[A-Za-z0-9 /&-]{3,70})|(?:THE\s+)?OFFICE\s+OF\s+(?<off2>[A-Za-z0-9 /&-]{3,70})|(?<off3>(?:MAYOR|TOWN\s+COUNCIL(?:\s+MEMBERS?)?|CITY\s+COUNCIL(?:\s+MEMBERS?)?|COUNCIL\s*MEMBERS?|BOARD\s+OF\s+TRUSTEES|TRUSTEES?|BOARD\s+MEMBERS?)(?:\s*\([^)]*\))?))\s*:?\s*$/iu;

const UT_INLINE_OFFICE_NAME_RE =
  /^(?:[-*•]\s*)?(?<office>Mayor|City\s+Council\s+Member|Town\s+Council\s+Member|Council\s*Member|Town\s+Council|City\s+Council|Board\s+Member|Board\s+Trustee|Trustee(?:\s+District\s+\d+)?)\s+(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})(?:\s*\((?<term>\d)[-\s]?year(?:\s+term)?\))?\.?$/u;

const UT_NAME_DASH_OFFICE_RE =
  /^(?:[-*•]\s*)?(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s*[-–—]\s*(?<office>Mayor|City\s+Council(?:\s+Member)?|Town\s+Council(?:\s+Member)?|Council\s*Member|Council|Board\s+Member|Trustee(?:\s+District\s+\d+)?)(?:\s*[-–—]\s*(?<term>\d)[-\s]?year(?:\s+term)?)?(?:\s*\([^)]*\))?\.?$/iu;

const UT_PAREN_OFFICE_LIST_RE =
  /(?:considered\s+to\s+be\s+elected|declared\s+elected|elected\s+unopposed|deemed\s+elected)[^:\n]{0,60}:\s*(?<list>[^\n]+)/giu;

const UT_PAREN_ITEM_RE =
  /(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s*\(\s*(?<office>[A-Za-z0-9 /&-]{3,45})\s*\)/gu;

const UT_FILLED_BY_RE =
  /\b(?:The\s+|One\s+|Two\s+|Three\s+|Four\s+|\d+\s+)?(?<office>Mayoral|Mayor|Council\s*Member|Town\s+Council|City\s+Council|Board\s+Member|Trustee)\s+seats?\s+will\s+be\s+filled\s+(?:on\s+(?:[A-Z][a-z]+\.?\s+\d{1,2},?\s+(?<year>20\d{2}))\s+)?by\s*:\s*(?<names>(?:\b[A-Z]\.|[^.\n])+)/giu;

function sliceUtahPmnBody(raw: string): string {
  let text = raw;
  const descIdx = text.search(/\bDescription\s*\/\s*Agenda\b/iu);
  if (descIdx !== -1) {
    text = text.slice(descIdx).replace(/^Description\s*\/\s*Agenda\s*:?\s*/iu, '');
  }
  const endIdx = text.search(
    /\b(?:Notice\s+of\s+Special\s+Accommodations|Notice\s+of\s+Electronic\s+or\s+Telephone\s+Participation|Notice\s+of\s+Public\s+Notice\s+Website)\b/iu,
  );
  if (endIdx !== -1) {
    text = text.slice(0, endIdx);
  }
  return text;
}

function normalizeUtahOfficeLabel(raw: string): string {
  const trimmed = words(raw)
    .replace(/\([^)]*\)/gu, '')
    .replace(/\b(?:\d|one|two|three|four)[-\s]+year\s+term\b/giu, '')
    .replace(/^the\s+office\s+of\s+/iu, '')
    .replace(/^office\s+of\s+/iu, '')
    .replace(/[:;.,-]+$/u, '')
    .trim();
  if (/^mayoral$/iu.test(trimmed)) return 'Mayor';
  if (/^council$/iu.test(trimmed)) return 'Council Member';
  if (trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed)) {
    return trimmed
      .split(/\s+/u)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }
  return trimmed;
}

function isUtahTermOnlyLabel(label: string): boolean {
  return /^(?:\d|one|two|three|four)[-\s]+year(?:\s+term)?$/iu.test(words(label));
}

function refineAzStatutoryBasis(text: string, fallback: string): string {
  const has410 = /\b16-410\b/u.test(text);
  const has822 = /\b16-822\b/u.test(text);
  const has15424 = /\b15-424\b/u.test(text);
  const has151442 = /\b15-1442\b/u.test(text);
  const hasTitle48 = /\b48-(?:802|1012|1908|2010)\b/u.test(text);
  if (has15424 && !has410 && !has822)
    return 'AZ A.R.S. 15-424 (School Board Election Cancellation)';
  if (has151442 && !has410 && !has822) {
    return 'AZ A.R.S. 15-1442 (Community College Election Cancellation)';
  }
  if (hasTitle48 && !has410 && !has822) {
    return 'AZ A.R.S. Title 48 (Special District Election Cancellation)';
  }
  if (has410 && !has822) return 'AZ A.R.S. 16-410 (Election Cancellation & Appointment)';
  if (has822 && !has410) return 'AZ A.R.S. 16-822 (Precinct Committeeman Cancellation)';
  return fallback;
}

// --- Arizona County Cancellation Layouts (Yavapai, Navajo, Pinal, Graham) ----------------------

const AZ_WRITE_IN_PREFIX = /^(?:write[\s-]*in)\s*(?:[-–—:]|\s+)\s*/iu;
const AZ_CITY_STATE_ZIP_LINE = /^[A-Z][A-Za-z.' -]{1,40},?\s+(?:AZ|Az)\s+\d{5}(?:-\d{4})?$/u;
const AZ_WORD_NUMBERS: Readonly<Record<string, number>> = {
  zero: 0,
  no: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const AZ_NAME_SURNAME_PREFIXES = new Set([
  'mc',
  'mac',
  'de',
  'la',
  'le',
  'van',
  'von',
  'di',
  'du',
  'st',
]);
const AZ_SUFFIX_TOKENS = new Set(['JR', 'JR.', 'SR', 'SR.', 'II', 'III', 'IV', 'V']);

function parseAzWordOrDigitCount(raw: string): number | null {
  const norm = words(raw).toLowerCase();
  if (/^\d{1,2}$/u.test(norm)) return Number(norm);
  return AZ_WORD_NUMBERS[norm] ?? null;
}

function titleCaseAzToken(token: string): string {
  if (token === '') return token;
  if (/^[A-Z]\.?$/u.test(token)) return token;
  if (AZ_SUFFIX_TOKENS.has(token.toUpperCase())) {
    const upper = token.toUpperCase();
    if (upper === 'JR' || upper === 'JR.') return 'Jr.';
    if (upper === 'SR' || upper === 'SR.') return 'Sr.';
    return upper;
  }
  // Keep short all-caps initials like "BK" or "JJ"
  if (/^[A-Z]{2}$/u.test(token)) return token;
  return token
    .split('-')
    .map((part) => {
      if (part === '') return part;
      const lower = part.toLowerCase();
      if (lower.startsWith('mc') && lower.length > 2) {
        return `Mc${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
      }
      if (lower.startsWith("o'") && lower.length > 2) {
        return `O'${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
      }
      return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
    })
    .join('-');
}

function splitGluedCamelToken(raw: string): string {
  // Repair PDF text-extraction glitches like `JosephHolyoak` -> `Joseph Holyoak` without breaking
  // surname prefixes like `VanCleave`, `LeFevre`, `McAnally`, or `MacGregor`.
  return raw.replace(
    /\b([A-Z][a-z]{2,})([A-Z][a-z]{2,})\b/gu,
    (match, left: string, right: string) => {
      if (AZ_NAME_SURNAME_PREFIXES.has(left.toLowerCase())) return match;
      return `${left} ${right}`;
    },
  );
}

function normalizeAzCandidateName(raw: string): string | null {
  let text = words(raw)
    .replace(/^[•*·-]\s*/u, '')
    .replace(AZ_WRITE_IN_PREFIX, '')
    .replace(/\s*[–—-]\s*\d\s*(?:yr\.?|year)\s*term\s*$/iu, '')
    .replace(/\s+\d\s*(?:yr\.?|year)\s*term\s*$/iu, '')
    .replace(/[“”]/gu, '"')
    .replace(/[’‘]/gu, "'")
    .trim();

  if (text === '' || PLACEHOLDER_CANDIDATE.test(text)) return null;
  if (/^write[\s-]*ins?\b/iu.test(text)) return null;

  // Handle `LAST, FIRST [MIDDLE] [SUFFIX]` format (Navajo 2026 school letter, Graham list)
  const commaParts = text.split(',').map((part) => words(part));
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    commaParts[0] !== '' &&
    commaParts[1] !== '' &&
    !AZ_SUFFIX_TOKENS.has(commaParts[1].toUpperCase())
  ) {
    const lastPart = commaParts[0];
    const firstTokens = commaParts[1].split(' ').filter((t) => t !== '');
    let suffix: string | null = null;
    const lastFirstTok = firstTokens.at(-1);
    if (lastFirstTok !== undefined && AZ_SUFFIX_TOKENS.has(lastFirstTok.toUpperCase())) {
      suffix = firstTokens.pop() ?? null;
    }
    const isAllCaps = text === text.toUpperCase() && /[A-Z]/u.test(text);
    const fmt = (s: string) =>
      isAllCaps
        ? s
            .split(' ')
            .map((tok) => titleCaseAzToken(tok))
            .join(' ')
        : s;
    const rebuilt = [
      fmt(firstTokens.join(' ')),
      fmt(lastPart),
      ...(suffix === null ? [] : [titleCaseAzToken(suffix)]),
    ]
      .filter((p) => p !== '')
      .join(' ');
    text = rebuilt;
  } else {
    text = splitGluedCamelToken(text);
    if (text === text.toUpperCase() && /[A-Z]/u.test(text)) {
      text = text
        .split(' ')
        .map((tok) => titleCaseAzToken(tok))
        .join(' ');
    }
  }

  return cleanCandidateName(text);
}

type AzStructuredEntry = {
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly magnitude: number;
  readonly strictMagnitude: boolean;
  readonly candidates: { readonly name: string; readonly termYears: number | null }[];
  readonly explicitVacancies: number;
};

function emitAzStructuredEntries(
  entries: readonly AzStructuredEntry[],
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult {
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  const seenWinnerKeys = new Set<string>();

  for (const entry of entries) {
    const contestKey = `${normalizeContestKey(entry.officeTitle)}::${normalizeContestKey(entry.seat ?? '')}`;
    if (entry.strictMagnitude && entry.candidates.length > entry.magnitude) {
      rejected.push({
        contestKey,
        officeTitle: entry.officeTitle,
        reason: 'contested_exceeds_magnitude',
        detail: `${String(entry.candidates.length)} candidates listed for ${String(entry.magnitude)} open seat(s); held pending clarification.`,
      });
      continue;
    }

    let emitted = 0;
    const effectiveMagnitude = Math.max(entry.magnitude, entry.candidates.length);
    for (const candidate of entry.candidates) {
      const dedupeKey = `${contestKey}::${candidate.name.toLowerCase()}`;
      if (seenWinnerKeys.has(dedupeKey)) continue;
      seenWinnerKeys.add(dedupeKey);

      const record = buildWinnerRecord({
        path: 'cancellation_notice',
        state: 'AZ',
        jurisdiction: meta.jurisdiction,
        officeTitle: entry.officeTitle,
        seat: entry.seat,
        electionDate: meta.electionDate,
        candidateName: candidate.name,
        party: null,
        magnitude: effectiveMagnitude,
        statusFlag: 'Election Cancelled - Appointed as if Elected',
        sourceFormat: 'az-cancellation',
        statutoryBasis: meta.statutoryBasis,
        sourceUrl: meta.sourceUrl,
        ...(candidate.termYears !== null ? { termYears: candidate.termYears } : {}),
      });
      if (record === null) {
        rejected.push({
          contestKey,
          officeTitle: entry.officeTitle,
          reason: 'pii_detected',
          detail: 'Notice entry rejected due to invalid name or embedded personal data.',
        });
        continue;
      }
      winners.push(record);
      emitted += 1;
    }

    const unfilled =
      entry.explicitVacancies > 0
        ? entry.explicitVacancies
        : Math.max(0, entry.magnitude - emitted);
    if (unfilled > 0) {
      vacancies.push({
        state: 'AZ',
        jurisdiction: meta.jurisdiction,
        officeTitle: entry.officeTitle,
        seat: entry.seat,
        electionDate: meta.electionDate,
        magnitude: Math.max(entry.magnitude, emitted + unfilled),
        qualifiedCount: emitted,
        unfilledSeats: unfilled,
        reason: emitted === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
        sourceFormat: 'az-cancellation',
        sourceUrl: meta.sourceUrl,
      });
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount: meta.strippedPiiCount };
}

function splitYavapaiNameList(raw: string): string[] {
  // Split comma / `and` separated names while preserving suffixes (`Jr.`, `Sr.`, `II`).
  const cleaned = words(raw)
    .replace(/\s+and\s+/giu, ', ')
    .replace(/\.$/u, '');
  const parts = cleaned.split(',').map((p) => words(p));
  const merged: string[] = [];
  for (const part of parts) {
    if (part === '') continue;
    if (AZ_SUFFIX_TOKENS.has(part.toUpperCase()) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1] ?? ''} ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

function parseYavapaiOpenSeatsFromWhereas(text: string): ReadonlyMap<string, number> {
  const flat = words(text.replace(/\n/gu, ' '));
  const counts = new Map<string, number>();
  const re =
    /\b(zero|no|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+positions?\s+on\s+the\s+Board\s+of\s+Directors\s+for\s+(.+?)\s+(?:were|was)\s+open\b/giu;
  let match = re.exec(flat);
  while (match !== null) {
    const n = parseAzWordOrDigitCount(match[1] ?? '');
    const district = words((match[2] ?? '').replace(/\bDistric\s+t\b/giu, 'District'));
    if (n !== null && district !== '') {
      counts.set(normalizeContestKey(district), n);
    }
    match = re.exec(flat);
  }
  return counts;
}

function lookupYavapaiOpenSeats(
  district: string,
  counts: ReadonlyMap<string, number>,
): number | null {
  const key = normalizeContestKey(district);
  const direct = counts.get(key);
  if (direct !== undefined) return direct;
  // Handle minor wording differences in WHEREAS (e.g. `Ventura Ranch Water Improvement District`
  // vs `Ventura Ranch Domestic Water Improvement District`).
  const simplified = key.replace(/\bdomestic\s+/gu, '');
  for (const [k, v] of counts) {
    if (k.replace(/\bdomestic\s+/gu, '') === simplified) return v;
  }
  return null;
}

function parseYavapaiResolutionLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  const markerIdx = text.search(/are\s+appointed\s*:/iu);
  if (markerIdx < 0) return null;
  const openSeatCounts = parseYavapaiOpenSeatsFromWhereas(text.slice(0, markerIdx));
  const tail = text.slice(markerIdx).replace(/^are\s+appointed\s*:/iu, '');

  const rawLines: string[] = [];
  for (const raw of tail.split('\n')) {
    const line = words(raw).replace(/\bDistric\s+t\b/giu, 'District');
    if (line === '') continue;
    if (/^===\s*PAGE\b/iu.test(line)) continue;
    if (
      /^(?:YAVAPAI\s+COUNTY\s+BOARD\s+OF\s+SUPERVISORS|RESOLUTION\s+NO\.|Page\s+\d+\s+of\s+\d+)/iu.test(
        line,
      )
    ) {
      continue;
    }
    if (
      /^(?:Approved\s+and\s+Adopted|PASSED,?\s+APPROVED|ATTEST:|APPROVED\s+AS\s+TO\s+FORM|th$)/iu.test(
        line,
      )
    ) {
      break;
    }
    rawLines.push(line);
  }

  // Join wrapped continuation lines onto the preceding district entry (e.g. Res 2139 wrapped names).
  const joinedLines: string[] = [];
  const districtLineRe = /^(?:[•*·]\s*)?(.+?\bDistrict)\s*(?:[–—]|-\s*|\s+-\s*)(.+)$/iu;
  for (const line of rawLines) {
    if (districtLineRe.test(line)) {
      joinedLines.push(line);
    } else if (joinedLines.length > 0 && !/^_+$/.test(line)) {
      joinedLines[joinedLines.length - 1] = `${joinedLines[joinedLines.length - 1] ?? ''} ${line}`;
    }
  }

  const entries: AzStructuredEntry[] = [];
  for (const line of joinedLines) {
    const m = districtLineRe.exec(line);
    if (m?.[1] === undefined || m[2] === undefined) continue;
    const district = words(m[1].replace(/^[•*·]\s*/u, ''));
    const rhs = words(m[2]);
    const openSeats = lookupYavapaiOpenSeats(district, openSeatCounts);

    if (/^no\s+(?:persons?|one|candidates?)\s+filed\b/iu.test(rhs)) {
      // Ventura Ranch had 0 positions open in 2026: never emit a false vacancy when openSeats === 0.
      if (openSeats === 0) continue;
      entries.push({
        officeTitle: district,
        seat: null,
        magnitude: openSeats ?? 1,
        strictMagnitude: false,
        candidates: [],
        explicitVacancies: openSeats ?? 1,
      });
      continue;
    }

    const candidates: { readonly name: string; readonly termYears: number | null }[] = [];
    for (const piece of splitYavapaiNameList(rhs)) {
      const cleaned = normalizeAzCandidateName(piece);
      if (cleaned !== null && holderName(cleaned) !== null) {
        candidates.push({ name: cleaned, termYears: 4 });
      }
    }
    if (candidates.length === 0) continue;
    const mag = openSeats !== null && openSeats > 0 ? openSeats : candidates.length;
    entries.push({
      officeTitle: district,
      seat: null,
      magnitude: mag,
      strictMagnitude: false,
      candidates,
      explicitVacancies: Math.max(0, mag - candidates.length),
    });
  }

  if (entries.length === 0) return null;
  return emitAzStructuredEntries(entries, meta);
}

function parseYavapaiSchoolLetterLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  if (!/Yavapai\s+County/iu.test(text) || !/School\s+District[\s\t]+Seats?/iu.test(text)) {
    return null;
  }

  const entriesByKey = new Map<
    string,
    {
      officeTitle: string;
      seat: string | null;
      magnitude: number;
      candidates: { readonly name: string; readonly termYears: number | null }[];
      vacancies: number;
    }
  >();

  let currentDistrict: string | null = null;
  let currentSeats = 1;
  let inTable = false;
  let vacantSection = false;

  const ensureEntry = (district: string, seats: number) => {
    const { officeTitle, seat } = splitOfficeAndSeat(district);
    const key = normalizeContestKey(officeTitle);
    const existing = entriesByKey.get(key);
    if (existing !== undefined) {
      if (seats > existing.magnitude) existing.magnitude = seats;
      return existing;
    }
    const created = { officeTitle, seat, magnitude: seats, candidates: [], vacancies: 0 };
    entriesByKey.set(key, created);
    return created;
  };

  for (const raw of text.split('\n')) {
    const line = raw.replace(/\t+/gu, '\t').trim();
    if (line === '') continue;
    const flat = words(line);
    if (/^===\s*PAGE\b/iu.test(flat)) continue;
    if (/^Sincerely\b/iu.test(flat)) break;
    if (/^CANCEL\s+AND\s+APPOINT$/iu.test(flat)) {
      vacantSection = false;
      continue;
    }
    if (/^CANCEL\s+AND\s+DECLARE\s+VACANT$/iu.test(flat)) {
      vacantSection = true;
      currentDistrict = null;
      continue;
    }
    if (/^School\s+District\b/iu.test(flat)) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    if (
      /^\(Years\)$/iu.test(flat) ||
      /^(?:Steve\s+King|Tim\s+Carter|Yavapai\s+County|Y\s+AVAPAI|The\s+First\s+Choice|www\.|Phone\b|Fax\b|\d{4}\s+Centerpointe|Prescott,?\s+AZ)/iu.test(
        flat,
      )
    ) {
      continue;
    }

    // Continuation row: `<term> [Year] <Candidate|VACANT>`
    const contMatch = /^([246])(?:\s+Years?)?\s+(.+)$/iu.exec(flat);
    if (contMatch?.[1] !== undefined && contMatch[2] !== undefined && currentDistrict !== null) {
      const termYears = Number(contMatch[1]);
      const rhs = words(contMatch[2]);
      const entry = ensureEntry(currentDistrict, currentSeats);
      if (vacantSection || /^vacant$/iu.test(rhs)) {
        entry.vacancies += 1;
      } else {
        const cleaned = normalizeAzCandidateName(rhs);
        if (cleaned !== null && holderName(cleaned) !== null) {
          entry.candidates.push({ name: cleaned, termYears });
        }
      }
      continue;
    }

    // District start row: `<District> <Seats> <Term> [Year] <Candidate|VACANT>`
    const fullMatch =
      /^([A-Za-z][A-Za-z0-9 .#&/'-]{1,65}?)\s+(\d{1,2})\s+([246])(?:\s+Years?)?\s+(.+)$/iu.exec(
        flat,
      );
    if (
      fullMatch?.[1] !== undefined &&
      fullMatch[2] !== undefined &&
      fullMatch[3] !== undefined &&
      fullMatch[4] !== undefined
    ) {
      currentDistrict = words(fullMatch[1]);
      currentSeats = Number(fullMatch[2]);
      const termYears = Number(fullMatch[3]);
      const rhs = words(fullMatch[4]);
      const entry = ensureEntry(currentDistrict, currentSeats);
      if (vacantSection || /^vacant$/iu.test(rhs)) {
        entry.vacancies += 1;
      } else {
        const cleaned = normalizeAzCandidateName(rhs);
        if (cleaned !== null && holderName(cleaned) !== null) {
          entry.candidates.push({ name: cleaned, termYears });
        }
      }
    }
  }

  if (entriesByKey.size === 0) return null;
  const entries: AzStructuredEntry[] = [...entriesByKey.values()].map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: e.magnitude,
    strictMagnitude: false,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(entries, meta);
}

function parseNavajoSpecialDistrictExhibitA(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  if (!/Exhibit\s+A/iu.test(text) || !/\(\d+\s+Positions?\s+Available\)/iu.test(text)) {
    return null;
  }
  const exhibit = text.split(/Exhibit\s+A/iu).at(-1) ?? '';
  type NavajoDistrictBucket = {
    officeTitle: string;
    seat: string | null;
    magnitude: number;
    candidates: { readonly name: string; readonly termYears: number | null }[];
    vacancies: number;
  };
  const entries: NavajoDistrictBucket[] = [];

  let current: NavajoDistrictBucket | null = null;
  let pendingPositions: number | null = null;
  let pendingVacantOrTerm: 'vacant' | number | null = null;

  const startDistrict = (rawDistrict: string, positions: number): NavajoDistrictBucket | null => {
    const clean = words(rawDistrict.replace(/[,;]+$/u, ''));
    if (clean === '') return null;
    const { officeTitle, seat } = splitOfficeAndSeat(clean);
    const created: NavajoDistrictBucket = {
      officeTitle,
      seat,
      magnitude: positions,
      candidates: [],
      vacancies: 0,
    };
    entries.push(created);
    return created;
  };

  for (const raw of exhibit.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const flat = words(line);
    if (
      /^===\s*PAGE\b/iu.test(flat) ||
      /^Navajo\s+County\s*-/iu.test(flat) ||
      /^ATTEST:/iu.test(flat)
    ) {
      continue;
    }

    // Check `(N Position(s) Available)` header
    const posMatch = /\((\d+)\s+Positions?\s+Available\)/iu.exec(flat);
    if (posMatch?.[1] !== undefined) {
      const n = Number(posMatch[1]);
      const nameOnly = words(
        flat.replace(/\(\d+\s+Positions?\s+Available\)/giu, '').replace(/[,;]+$/u, ''),
      );
      if (nameOnly !== '') {
        current = startDistrict(nameOnly, n) ?? current;
        pendingPositions = null;
      } else if (
        current !== null &&
        current.candidates.length === 0 &&
        current.vacancies === 0 &&
        current.magnitude === 0
      ) {
        current.magnitude = n;
        pendingPositions = null;
      } else {
        pendingPositions = n;
      }
      pendingVacantOrTerm = null;
      continue;
    }

    // Split `Vacant` / `4 year term` across two lines (seen in Navajo 2026 DWID PDF)
    if (/^vacant$/iu.test(flat)) {
      if (current !== null) {
        if (pendingVacantOrTerm !== null && typeof pendingVacantOrTerm === 'number') {
          current.vacancies += 1;
          pendingVacantOrTerm = null;
        } else {
          pendingVacantOrTerm = 'vacant';
        }
      }
      continue;
    }
    const soloTerm = /^(\d)\s*[-\s]?\s*year\s+term$/iu.exec(flat);
    if (soloTerm?.[1] !== undefined) {
      if (current !== null && pendingVacantOrTerm === 'vacant') {
        current.vacancies += 1;
        pendingVacantOrTerm = null;
      } else {
        pendingVacantOrTerm = Number(soloTerm[1]);
      }
      continue;
    }

    // Standard candidate/vacant row: `<Name> <TAB or spaces> <N>[-]year term`
    const candMatch = /^(.+?)(?:\t+|\s+)(\d)\s*[-\s]?\s*year\s+term$/iu.exec(line);
    if (candMatch?.[1] !== undefined && candMatch[2] !== undefined && current !== null) {
      const termYears = Number(candMatch[2]);
      const rawName = words(candMatch[1]);
      if (/^vacant$/iu.test(rawName)) {
        current.vacancies += 1;
      } else {
        const cleaned = normalizeAzCandidateName(rawName);
        if (cleaned !== null && holderName(cleaned) !== null) {
          current.candidates.push({ name: cleaned, termYears });
        }
      }
      pendingVacantOrTerm = null;
      continue;
    }

    // Standalone district name line (either preceded by `(N Positions Available)` or followed by it)
    if (pendingPositions !== null) {
      current = startDistrict(flat, pendingPositions) ?? current;
      pendingPositions = null;
      pendingVacantOrTerm = null;
    } else if (/\b(?:Dist\.?|District|DWID|Sanitary|Fire|Hospital|Mountain|NPC)\b/iu.test(flat)) {
      current = startDistrict(flat, 0) ?? current;
      pendingVacantOrTerm = null;
    }
  }

  if (entries.length === 0) return null;
  const structured: AzStructuredEntry[] = entries.map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: e.magnitude > 0 ? e.magnitude : Math.max(1, e.candidates.length + e.vacancies),
    strictMagnitude: e.magnitude > 0,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(structured, meta);
}

const NAVAJO_SCHOOL_DISTRICT_HEADER_RE =
  /^(?:(?:Winslow|Winlsow|Joseph\s+City|Holbrook|Snowflake|Cedar|Blue\s+Ridge|Heber[\s-]+Overgaard|Show\s+Low|Whiteriver|Pinon|Kayenta)\s+(?:USD\s*)?#?\s*\d+(?:\s*\(Ward\s+\d+\))?|(?:NAVIT|NATIVE)\s*(?:[–—-]\s*)?[A-Za-z][A-Za-z0-9 #/'-]+?)(?:\s*[–—-]?\s*(\d)\s*(?:yr\.?|year)\s*term)?$/iu;

function parseNavajoSchoolExhibitA(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  if (
    !/NAVAJO\s+COUNTY\s+BOARD\s+OF\s+SUPERVISORS/iu.test(text) ||
    !/Exhibit\s+A/iu.test(text) ||
    /\(\d+\s+Positions?\s+Available\)/iu.test(text)
  ) {
    return null;
  }

  const exhibit = text.split(/Exhibit\s+A/iu).at(-1) ?? '';
  const entries = new Map<
    string,
    {
      officeTitle: string;
      seat: string | null;
      magnitude: number;
      candidates: { readonly name: string; readonly termYears: number | null }[];
      vacancies: number;
    }
  >();

  let currentDistrict: string | null = null;
  let currentSeat: string | null = null;
  let currentTermYears = 4;
  let currentBlockSeats = 1;

  const ensureEntry = (district: string, seat: string | null, seats: number) => {
    const key = `${normalizeContestKey(district)}::${normalizeContestKey(seat ?? '')}`;
    const existing = entries.get(key);
    if (existing !== undefined) {
      if (seats > existing.magnitude) existing.magnitude = seats;
      return existing;
    }
    const created = { officeTitle: district, seat, magnitude: seats, candidates: [], vacancies: 0 };
    entries.set(key, created);
    return created;
  };

  for (const raw of exhibit.split('\n')) {
    const flat = words(raw);
    if (
      flat === '' ||
      /^===\s*PAGE\b/iu.test(flat) ||
      /^Navajo\s+County\s*-/iu.test(flat) ||
      /^For\s+each\s+district\s+representative\b/iu.test(flat)
    ) {
      continue;
    }

    // Block seat/term header: `For Three (4 yr. term)`, `For Two (4-Year Terms)`, `Each for 4 yr. term`
    const forBlock =
      /^For\s+(One|Two|Three|Four|Five|\d)\s*\(\s*(\d)\s*[-\s]?\s*(?:yr\.?|year)\s*terms?\s*\)$/iu.exec(
        flat,
      );
    if (forBlock?.[1] !== undefined && forBlock[2] !== undefined) {
      currentBlockSeats = parseAzWordOrDigitCount(forBlock[1]) ?? 1;
      currentTermYears = Number(forBlock[2]);
      continue;
    }
    const eachBlock = /^Each\s+for\s+(\d)\s*[-\s]?\s*(?:yr\.?|year)\s*terms?$/iu.exec(flat);
    if (eachBlock?.[1] !== undefined) {
      currentTermYears = Number(eachBlock[1]);
      continue;
    }

    // School district heading (including `NAVIT - Joseph City USD #2 -4 yr. term` or `Holbrook USD #3 (Ward 1)`)
    const cleanHeading = flat.replace(/\s*[–—-]\s*(\d)\s*(?:yr\.?|year)\s*term$/iu, '').trim();
    if (NAVAJO_SCHOOL_DISTRICT_HEADER_RE.test(flat)) {
      const inlineTerm = /\b(\d)\s*(?:yr\.?|year)\s*term$/iu.exec(flat);
      const wardParen = /\(\s*Ward\s*#?\s*(\d+)\s*\)/iu.exec(cleanHeading);
      currentDistrict = words(
        cleanHeading
          .replace(/\(\s*Ward\s*#?\s*\d+\s*\)/giu, '')
          .replace(/^Winlsow\b/iu, 'Winslow')
          .replace(/^Heber-Overgaard\s+#6$/iu, 'Heber-Overgaard USD #6')
          .replace(/^(NAVIT|NATIVE)\s*[-–—]\s*/iu, '$1 - '),
      );
      currentSeat = wardParen?.[1] !== undefined ? `Ward ${wardParen[1]}` : null;
      currentTermYears = inlineTerm?.[1] !== undefined ? Number(inlineTerm[1]) : 4;
      currentBlockSeats = 1;
      continue;
    }

    if (currentDistrict === null) continue;

    // Candidate or Vacant line inside current district
    const noBullet = words(flat.replace(/^[•*·]\s*/u, ''));
    const inlineTermMatch = /\b(\d)\s*(?:yr\.?|year)\s*term\s*$/iu.exec(noBullet);
    const rowTermYears =
      inlineTermMatch?.[1] !== undefined ? Number(inlineTermMatch[1]) : currentTermYears;
    const withoutTerm = words(
      noBullet
        .replace(/\s*[–—-]\s*\d\s*(?:yr\.?|year)\s*term\s*$/iu, '')
        .replace(/\s+\d\s*(?:yr\.?|year)\s*term\s*$/iu, ''),
    );

    const wardMatch = /\s*[–—-]\s*Ward\s*#?\s*(\d+)\s*$/iu.exec(withoutTerm);
    const rowSeat = wardMatch?.[1] !== undefined ? `Ward ${wardMatch[1]}` : currentSeat;
    const rawName = words(withoutTerm.replace(/\s*[–—-]\s*Ward\s*#?\s*\d+\s*$/iu, ''));

    if (/^vacant$/iu.test(rawName)) {
      const entry = ensureEntry(currentDistrict, rowSeat, currentBlockSeats);
      entry.vacancies += 1;
      continue;
    }

    const cleanedName = normalizeAzCandidateName(rawName);
    if (cleanedName !== null && holderName(cleanedName) !== null) {
      const entry = ensureEntry(currentDistrict, rowSeat, currentBlockSeats);
      entry.candidates.push({ name: cleanedName, termYears: rowTermYears });
    }
  }

  if (entries.size === 0) return null;
  const structured: AzStructuredEntry[] = [...entries.values()].map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: Math.max(e.magnitude, e.candidates.length + e.vacancies),
    strictMagnitude: false,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(structured, meta);
}

function parsePinalResolutionLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  if (
    !/CENTRAL\s+ARIZONA\s+WATER\s+CONSERVATION/iu.test(text) &&
    !/RESOLUTION\s+NO\.?\s*082626-ED-01/iu.test(text)
  ) {
    return null;
  }

  const familyPrefixes = [
    'COLLEGE AND JOINT',
    'DOMESTIC WATER IMPROVEMENT DISTRICTS:',
    'FIRE DISTRICTS:',
    'SANITARY DISTRICTS:',
    'SCHOOL DISTRICTS:',
  ];
  const entries = new Map<
    string,
    {
      officeTitle: string;
      seat: string | null;
      candidates: { readonly name: string; readonly termYears: number | null }[];
      vacancies: number;
    }
  >();

  let active = false;
  let currentBody: string | null = null;

  const ensureEntry = (body: string, seat: string | null) => {
    const key = `${normalizeContestKey(body)}::${normalizeContestKey(seat ?? '')}`;
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const created = { officeTitle: body, seat, candidates: [], vacancies: 0 };
    entries.set(key, created);
    return created;
  };

  for (const raw of text.split('\n')) {
    const line = words(raw);
    if (line === '') continue;
    if (/^CENTRAL\s+ARIZONA\s+WATER\s+CONSERVATION/iu.test(line)) {
      active = true;
      currentBody = line.replace(/:+$/u, '');
      continue;
    }
    if (/^and\s+are\s+the\s+only\s+persons\b/iu.test(line)) break;
    if (!active || /^===|^RESOLUTION\s+NO\b/iu.test(line)) continue;

    if (familyPrefixes.some((p) => line.toUpperCase().startsWith(p)) && line.endsWith(':')) {
      currentBody = null;
      continue;
    }

    const rowMatch =
      /^(?:(.+?\s+Seat|District\s+\d+)\s*[:–—-]\s*)?(.+?)\s*\((\d)-year\s+term\)$/iu.exec(line);
    if (/no\s+candidate/iu.test(line) && currentBody !== null) {
      const seat = rowMatch?.[1] !== undefined ? words(rowMatch[1]) : null;
      const entry = ensureEntry(currentBody, seat);
      entry.vacancies += 1;
      continue;
    }
    if (rowMatch?.[2] !== undefined && rowMatch[3] !== undefined && currentBody !== null) {
      const seat = rowMatch[1] !== undefined ? words(rowMatch[1]) : null;
      const cleaned = normalizeAzCandidateName(rowMatch[2]);
      const termYears = Number(rowMatch[3]);
      if (cleaned !== null && holderName(cleaned) !== null) {
        const entry = ensureEntry(currentBody, seat);
        entry.candidates.push({ name: cleaned, termYears });
      }
      continue;
    }
    if (line === line.toUpperCase() || /^[A-Z0-9 .#&'’-]+$/u.test(line)) {
      currentBody = line.replace(/:+$/u, '');
    }
  }

  if (entries.size === 0) return null;
  const structured: AzStructuredEntry[] = [...entries.values()].map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: Math.max(1, e.candidates.length + e.vacancies),
    strictMagnitude: false,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(structured, meta);
}

function parseGrahamCancellationLayouts(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  // Layout 1: Graham Request for Appointment PDF (`REQUEST FOR APPOINTMENT ... Safford Rural Fire`)
  if (/REQUEST\s+FOR\s+APPOINTMENT/iu.test(text) && /appointed\s+to\s+the\s+/iu.test(text)) {
    const flat = words(text.replace(/\n/gu, ' '));
    const distMatch = /appointed\s+to\s+the\s+(.+?)\s+Board\b/iu.exec(flat);
    const nameLine = text
      .split('\n')
      .map((l) => words(l))
      .find((l) => /^Name\s*:/iu.test(l));
    const rawName = nameLine?.replace(/^Name\s*:\s*/iu, '') ?? '';
    const cleaned = normalizeAzCandidateName(rawName);
    if (distMatch?.[1] !== undefined && cleaned !== null && holderName(cleaned) !== null) {
      return emitAzStructuredEntries(
        [
          {
            officeTitle: words(distMatch[1]),
            seat: null,
            magnitude: 1,
            strictMagnitude: false,
            candidates: [{ name: cleaned, termYears: 4 }],
            explicitVacancies: 0,
          },
        ],
        meta,
      );
    }
  }

  // Layout 2: Graham Local Candidates List — ONLY the `CANCEABLE` section (uncontested seats)
  if (/\bCANCEABLE\b/iu.test(text)) {
    const idx = text.search(/\bCANCEABLE\b/iu);
    const lineStart = text.lastIndexOf('\n', idx);
    const tail = text.slice(lineStart >= 0 ? lineStart + 1 : idx);
    const entries: AzStructuredEntry[] = [];
    let currentDistrict: string | null = null;
    let currentSeats = 1;
    let currentCands: { readonly name: string; readonly termYears: number | null }[] = [];

    const flush = (): void => {
      if (currentDistrict !== null && currentCands.length > 0) {
        const { officeTitle, seat } = splitOfficeAndSeat(currentDistrict);
        entries.push({
          officeTitle,
          seat,
          magnitude: currentSeats,
          strictMagnitude: true,
          candidates: currentCands,
          explicitVacancies: Math.max(0, currentSeats - currentCands.length),
        });
      }
      currentDistrict = null;
      currentSeats = 1;
      currentCands = [];
    };

    for (const raw of tail.split('\n')) {
      const line = raw.trim();
      if (line === '' || /^===\s*PAGE\b/iu.test(line)) continue;
      const heading = /^(.+?)\s+SEATS\s+AVAILABLE\s+NAME\b/iu.exec(words(line));
      if (heading?.[1] !== undefined) {
        flush();
        currentDistrict = words(heading[1]);
        continue;
      }
      if (currentDistrict === null) continue;
      const flat = words(line);
      // Row like `COUNCIL MEMBER THATCHER 1 MERRIMAN, BK` or `COUNCIL MEMBER SOLOMON 2` or `ESCOBEDO, CRYSTAL`
      const seatAndCand = /^(?:COUNCIL|BOARD)\s+MEMBER\s+[A-Z .'-]+?\s+(\d)\s+(.+)$/iu.exec(flat);
      if (seatAndCand?.[1] !== undefined && seatAndCand[2] !== undefined) {
        currentSeats = Number(seatAndCand[1]);
        const cleaned = normalizeAzCandidateName(seatAndCand[2]);
        if (cleaned !== null && holderName(cleaned) !== null) {
          currentCands.push({ name: cleaned, termYears: 4 });
        }
        continue;
      }
      const seatOnly = /^(?:COUNCIL|BOARD)\s+MEMBER\s+([A-Z .'-]+?)\s+(\d)$/iu.exec(flat);
      if (seatOnly?.[1] !== undefined && seatOnly[2] !== undefined) {
        currentSeats = Number(seatOnly[2]);
        if (/^HOSPITAL\s+DIST$/iu.test(currentDistrict)) {
          currentDistrict = `${words(seatOnly[1])} Hospital District`;
        }
        continue;
      }
      if (/^[A-Z][A-Z .'-]+,\s*[A-Z][A-Z .'"-]+$/u.test(flat)) {
        const cleaned = normalizeAzCandidateName(flat);
        if (cleaned !== null && holderName(cleaned) !== null) {
          currentCands.push({ name: cleaned, termYears: 4 });
        }
      }
    }
    flush();
    if (entries.length > 0) return emitAzStructuredEntries(entries, meta);
  }

  // Layout 3: Graham BOS Agenda Memo body (`EAC Dist 2 - Lois Ann Moody`, `Safford Rural Fire - Bill Brandau`)
  if (
    /uncontested\s+district\s+races/iu.test(text) &&
    /\b(?:EAC|Safford\s+Rural\s+Fire)\b/iu.test(text)
  ) {
    const entries: AzStructuredEntry[] = [];
    const memoMatches = [
      ...text.matchAll(
        /\b((?:EAC\s+Dist(?:rict)?\.?\s*\d+|Safford\s+Rural\s+Fire(?:\s+District)?|[A-Z][A-Za-z.' -]{2,40}\s+(?:District|Fire|ESD|USD)))\s*[–—-]\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})(?=\s+(?:EAC|Safford|Source\b|Form\b|\n|$))/gu,
      ),
    ];
    for (const m of memoMatches) {
      if (m[1] === undefined || m[2] === undefined) continue;
      const rawOffice = words(m[1]);
      const cleaned = normalizeAzCandidateName(m[2]);
      if (cleaned === null || holderName(cleaned) === null) continue;
      const isCollege = /^EAC\b/iu.test(rawOffice);
      const { officeTitle, seat } = splitOfficeAndSeat(rawOffice);
      entries.push({
        officeTitle,
        seat,
        magnitude: 1,
        strictMagnitude: false,
        candidates: [{ name: cleaned, termYears: isCollege ? 6 : 4 }],
        explicitVacancies: 0,
      });
    }
    if (entries.length > 0) return emitAzStructuredEntries(entries, meta);
  }

  return null;
}

function parseCochiseSchoolResolutionLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  // Layout A (Cochise 2024/2026 school cancellation resolutions & Mohave 2026 school cancellations):
  // District heading with `#N` / `No. N` (or Technology District), followed by `Last, First` or
  // `First Last [\t 4 Year Term]` lines, and optional `N positions remain` / `No candidates` lines.
  const hasDistrictNumberLine =
    /^(?:[A-Z][A-Za-z .'-]+?\s+(?:Unified|Elementary|Union\s+High(?:\s+School)?|School|Technology)\s+(?:School\s+)?District(?:\s*(?:#|No\.?)\s*\d{1,3})?|[A-Z][A-Za-z .'-]+?\s+(?:USD|ESD|UHSD)\s*(?:#|No\.?)?\s*\d{1,3})\s*$/imu.test(
      text,
    );
  const hasCochiseOrSchoolMarker =
    /\b(?:Cochise\s+County|Resolution\s+2[46]-(?:16|30)|positions?\s+remain|seats?\s+remain|School\s+Board\s+Elections?)\b/iu.test(
      text,
    );
  if (!hasDistrictNumberLine || !hasCochiseOrSchoolMarker) return null;

  const entries = new Map<
    string,
    {
      officeTitle: string;
      seat: string | null;
      candidates: { readonly name: string; readonly termYears: number | null }[];
      vacancies: number;
    }
  >();

  const ensureEntry = (district: string) => {
    const cleanDist = words(
      district
        .replace(/\s*(?:#|No\.?)\s*\d{1,3}\s*$/iu, '')
        .replace(/\bHS\b/gu, 'High School')
        .replace(/:+$/u, ''),
    );
    const key = normalizeContestKey(cleanDist);
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const created = { officeTitle: cleanDist, seat: null, candidates: [], vacancies: 0 };
    entries.set(key, created);
    return created;
  };

  let currentDistrict: string | null = null;
  let inOpenSection = false;

  const districtHeaderRe =
    /^(?<dist>[A-Za-z][A-Za-z .'-]{2,70}?(?:\s+(?:Unified|Elementary|Union\s+High(?:\s+School)?|High\s+School|Technology|Vocational\s+Education)\s+(?:School\s+)?District|\s+(?:USD|ESD|UHSD|HS\s+District))(?:\s*(?:#|No\.?)\s*\d{1,3})?)\s*:?$/iu;

  const remainInlineRe =
    /^(?<dist>.+?)\s*(?:[-–—:]|\s+)\s*(?<count>\d{1,2}|one|two|three|four|five)\s+(?:positions?|seats?)\s+(?:remain|open|vacant|unfilled)/iu;

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const flat = words(line);
    if (/^===\s*PAGE\b/iu.test(flat)) continue;
    if (/^(?:PASSED|APPROVED|ATTEST|BOARD\s+OF\s+SUPERVISORS\s+OF\s+COCHISE)/iu.test(flat)) {
      if (entries.size > 0 && /^PASSED|^APPROVED\s+AND\s+ADOPTED|^ATTEST/iu.test(flat)) break;
      continue;
    }
    if (
      /^(?:WHEREAS|NOW,?\s*THEREFORE|BE\s+IT\s+RESOLVED|A\s+RESOLUTION|RESOLUTION\s+NO\.|Page\s+\d+)/iu.test(
        flat,
      )
    ) {
      continue;
    }
    if (
      /\b(?:positions?\s+remain|no\s+candidates?\s+filed|unfilled\s+positions?|vacancies?\s+remaining)\b/iu.test(
        flat,
      ) &&
      !/\d/.test(flat) &&
      !districtHeaderRe.test(flat)
    ) {
      inOpenSection = true;
      currentDistrict = null;
      continue;
    }

    // Inline remaining-positions line: `Bisbee Unified District #2 - 1 position remains` or `Apache Elementary District: 2 positions remain`
    const remInline = remainInlineRe.exec(flat);
    if (remInline?.groups?.['dist'] && remInline.groups['count']) {
      const count = parseAzWordOrDigitCount(remInline.groups['count']);
      if (count !== null && count > 0) {
        const entry = ensureEntry(remInline.groups['dist']);
        entry.vacancies += count;
        currentDistrict = entry.officeTitle;
        continue;
      }
    }

    // Standalone remaining-positions line under current district: `2 positions remain` / `1 seat open`
    const remSolo =
      /^(?<count>\d{1,2}|one|two|three|four|five)\s+(?:positions?|seats?)\s+(?:remain|open|vacant|unfilled)/iu.exec(
        flat,
      );
    if (remSolo?.groups?.['count'] && currentDistrict !== null) {
      const count = parseAzWordOrDigitCount(remSolo.groups['count']);
      if (count !== null && count > 0) {
        const entry = ensureEntry(currentDistrict);
        entry.vacancies += count;
      }
      continue;
    }

    // District heading line
    const dMatch = districtHeaderRe.exec(flat);
    if (dMatch?.groups?.['dist'] !== undefined) {
      currentDistrict = dMatch.groups['dist'];
      ensureEntry(currentDistrict);
      continue;
    }

    if (currentDistrict === null) continue;

    // No candidate / vacant line
    if (/^(?:no\s+(?:candidates?|filings?|filers?)|vacant|vacancy|none)\b/iu.test(flat)) {
      const entry = ensureEntry(currentDistrict);
      entry.vacancies += 1;
      continue;
    }

    if (inOpenSection) continue;

    // Candidate line: optional trailing tab/space + `4 Year Term` / `2-Year Term`, optional `write in`
    const termMatch = /(?:\t+|\s*[-–—]?\s*)(\d)\s*[-\s]?\s*(?:yr\.?|year)\s*term\s*$/iu.exec(line);
    const termYears = termMatch?.[1] !== undefined ? Number(termMatch[1]) : 4;
    const rawName = words(
      line
        .replace(/(?:\t+|\s*[-–—]?\s*)\d\s*[-\s]?\s*(?:yr\.?|year)\s*term\s*$/iu, '')
        .replace(/\s*\(?\bwrite[\s-]*in\b\)?\s*$/iu, ''),
    );
    const cleaned = normalizeAzCandidateName(rawName);
    if (cleaned !== null && holderName(cleaned) !== null) {
      const entry = ensureEntry(currentDistrict);
      entry.candidates.push({ name: cleaned, termYears });
    }
  }

  if (entries.size === 0) return null;
  const structured: AzStructuredEntry[] = [...entries.values()].map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: Math.max(1, e.candidates.length + e.vacancies),
    strictMagnitude: false,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(structured, meta);
}

function parseCochiseDistrictResolutionLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  // Layout B (Cochise 2024 & 2026 special taxing district cancellation resolutions):
  // Heading: `District Name (N Seats)` or `District Name (N)` or `District Name [N Seats]`,
  // followed by one candidate name per line or `No Candidates Filed`.
  const bracketHeaderRe =
    /^(?<dist>[A-Za-z][A-Za-z0-9 .&/'-]{2,80}?)\s*[([]\s*(?<count>\d{1,2})(?:\s+(?:Seats?|Positions?|Members?|Open\s+Seats?))?\s*[)\]]\s*:?$/iu;

  const lines = text.split('\n').map((l) => words(l));
  const headerHits = lines.filter((l) => {
    const m = bracketHeaderRe.exec(l);
    return (
      m?.groups?.['dist'] !== undefined &&
      /\b(?:Fire|Water|Sanitary|Hospital|College|Road|RIMD|REMD|Irrigation|Flood|District|Precinct)\b/iu.test(
        m.groups['dist'],
      )
    );
  }).length;
  if (headerHits === 0) return null;

  const entries: {
    officeTitle: string;
    seat: string | null;
    magnitude: number;
    candidates: { readonly name: string; readonly termYears: number | null }[];
    vacancies: number;
  }[] = [];

  let current: (typeof entries)[number] | null = null;

  for (const flat of lines) {
    if (flat === '' || /^===\s*PAGE\b/iu.test(flat)) continue;
    if (/^(?:PASSED|APPROVED\s+AND\s+ADOPTED|ATTEST)/iu.test(flat) && entries.length > 0) {
      break;
    }
    if (
      /^(?:WHEREAS|NOW,?\s*THEREFORE|BE\s+IT\s+RESOLVED|A\s+RESOLUTION|RESOLUTION\s+NO\.|Page\s+\d+)/iu.test(
        flat,
      )
    ) {
      continue;
    }

    const hMatch = bracketHeaderRe.exec(flat);
    if (
      hMatch?.groups?.['dist'] !== undefined &&
      hMatch.groups['count'] !== undefined &&
      /\b(?:Fire|Water|Sanitary|Hospital|College|Road|RIMD|REMD|Irrigation|Flood|District|Precinct)\b/iu.test(
        hMatch.groups['dist'],
      )
    ) {
      const rawDist = words(hMatch.groups['dist']);
      const mag = Number(hMatch.groups['count']);
      const { officeTitle, seat } = splitOfficeAndSeat(rawDist);
      current = {
        officeTitle,
        seat,
        magnitude: mag,
        candidates: [],
        vacancies: 0,
      };
      entries.push(current);
      continue;
    }

    if (current === null) continue;

    if (
      /^(?:no\s+(?:candidates?|filings?|filers?|one\s+filed)|none|vacant|vacancy)\b/iu.test(flat)
    ) {
      continue;
    }

    const inlineTerm = /\b(\d)\s*[-\s]?\s*(?:yr\.?|year)\s*term\b/iu.exec(flat);
    const defaultYears = /\bCollege\b/iu.test(current.officeTitle) ? 6 : 4;
    const termYears = inlineTerm?.[1] !== undefined ? Number(inlineTerm[1]) : defaultYears;
    const withoutTerm = words(
      flat
        .replace(/\s*\(?\d\s*[-\s]?\s*(?:yr\.?|year)\s*term\)?\s*$/iu, '')
        .replace(/\s*\(?\bwrite[\s-]*in\b\)?\s*$/iu, ''),
    );
    const cleaned = normalizeAzCandidateName(withoutTerm);
    if (cleaned !== null && holderName(cleaned) !== null) {
      current.candidates.push({ name: cleaned, termYears });
    }
  }

  if (entries.length === 0) return null;
  const structured: AzStructuredEntry[] = entries.map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: Math.max(e.magnitude, e.candidates.length),
    strictMagnitude: e.magnitude > 0,
    candidates: e.candidates,
    explicitVacancies: Math.max(0, e.magnitude - e.candidates.length),
  }));
  return emitAzStructuredEntries(structured, meta);
}

function parseYumaGridLayout(
  text: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  // Layout C (Yuma 2024 & 2026 two-column grid): left column = full term (4-year, or 6-year for
  // Arizona Western College), right column = 2-year term. Supports explicit `[FULL]` / `[2-YEAR]`
  // column tags emitted by `extractAzPdfLines` as well as tab-separated grid lines.
  const hasYumaGridHeader =
    /(?:full|4[\s-]*year|6[\s-]*year)\s+term.*2[\s-]*year\s+term/iu.test(text) ||
    /\[2-YEAR\]/u.test(text);
  if (!hasYumaGridHeader) return null;

  const entries = new Map<
    string,
    {
      officeTitle: string;
      seat: string | null;
      candidates: { readonly name: string; readonly termYears: number | null }[];
      vacancies: number;
    }
  >();

  const ensureEntry = (rawDist: string) => {
    const cleanedDist = words(
      rawDist
        .replace(/\s*\(\d+\s*(?:seats?|positions?)\)\s*$/iu, '')
        .replace(/\s*[-–—]\s*\d+\s*(?:seats?|positions?)\s*$/iu, '')
        .replace(/\s*(?:#|No\.?)\s*\d{1,3}\s*$/iu, '')
        .replace(/:+$/u, ''),
    );
    const { officeTitle, seat } = splitOfficeAndSeat(cleanedDist);
    const key = `${normalizeContestKey(officeTitle)}::${normalizeContestKey(seat ?? '')}`;
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const created = { officeTitle, seat, candidates: [], vacancies: 0 };
    entries.set(key, created);
    return created;
  };

  let current: ReturnType<typeof ensureEntry> | null = null;
  const distLineRe =
    /\b(?:Elementary|Unified|Union\s+High|School\s+District|Technical\s+Education|College|Fire\s+District|Pest\s+Abatement|Water\s+District|Sanitary\s+District|Improvement\s+District|ESD|USD|UHSD|STEDY)\b/iu;

  const pushCell = (
    target: ReturnType<typeof ensureEntry>,
    rawCell: string,
    termYears: number,
  ): void => {
    const cell = words(rawCell);
    if (cell === '' || /^[-–—]+$/u.test(cell) || /^n\/a$/iu.test(cell)) return;
    const vacCount =
      /^(?:no\s+(?:candidates?|filers?|filings?)\s*(?:[-–—:(]\s*(\d{1,2})\s*(?:seats?|positions?|open)?)?|(\d{1,2})\s*(?:seats?|positions?)\s*[-–—:]?\s*(?:no\s+(?:candidates?|filers?)|vacant|open)|vacant|vacancy|open\s+seat)/iu.exec(
        cell,
      );
    if (vacCount !== null) {
      const explicitN = vacCount[1] ?? vacCount[2];
      target.vacancies += explicitN !== undefined ? Number(explicitN) : 1;
      return;
    }
    const cleaned = normalizeAzCandidateName(cell.replace(/\s*\(?\bwrite[\s-]*in\b\)?\s*$/iu, ''));
    if (cleaned !== null && holderName(cleaned) !== null) {
      target.candidates.push({ name: cleaned, termYears });
    }
  };

  for (const raw of text.split('\n')) {
    const trimmed = raw.trim();
    if (trimmed === '') continue;
    const flat = words(trimmed);
    if (
      /^===\s*PAGE\b/iu.test(flat) ||
      /(?:full|4[\s-]*year|6[\s-]*year)\s+term.*2[\s-]*year\s+term/iu.test(flat) ||
      /^(?:District|School\s+District|Special\s+District)\s+(?:Full|4[\s-]*Year)/iu.test(flat) ||
      /^(?:EXHIBIT\s+[AB]|YUMA\s+COUNTY|CANCELLATION\s+OF|GENERAL\s+ELECTION|Page\s+\d+)/iu.test(
        flat,
      )
    ) {
      continue;
    }

    // Explicit `[FULL]` / `[2-YEAR]` tagged row emitted by positioned PDF extractor or test fixture.
    if (trimmed.includes('[FULL]') || trimmed.includes('[2-YEAR]')) {
      const fullIdx = trimmed.indexOf('[FULL]');
      const twoIdx = trimmed.indexOf('[2-YEAR]');
      const leadEnd =
        fullIdx >= 0 && twoIdx >= 0 ? Math.min(fullIdx, twoIdx) : fullIdx >= 0 ? fullIdx : twoIdx;
      const lead = words(trimmed.slice(0, leadEnd));
      if (lead !== '' && distLineRe.test(lead)) {
        current = ensureEntry(lead);
      }
      if (current === null) continue;
      const fullYears = /\bCollege\b/iu.test(current.officeTitle)
        ? 6
        : /\bPest\s+Abatement\b/iu.test(current.officeTitle)
          ? 2
          : 4;
      if (fullIdx >= 0) {
        const afterFull = trimmed.slice(fullIdx + '[FULL]'.length);
        const fullCell =
          twoIdx > fullIdx ? afterFull.slice(0, twoIdx - fullIdx - '[FULL]'.length) : afterFull;
        pushCell(current, fullCell, fullYears);
      }
      if (twoIdx >= 0) {
        const twoCell = trimmed.slice(twoIdx + '[2-YEAR]'.length);
        pushCell(current, twoCell, 2);
      }
      continue;
    }

    // Tab-separated row: `District\tFullTermCandidate\tTwoYearCandidate` or `\tFullTerm\tTwoYear`
    if (trimmed.includes('\t')) {
      const cols = trimmed.split('\t').map((c) => words(c));
      if (cols[0] !== undefined && cols[0] !== '' && distLineRe.test(cols[0])) {
        current = ensureEntry(cols[0]);
        const fullYears = /\bCollege\b/iu.test(current.officeTitle)
          ? 6
          : /\bPest\s+Abatement\b/iu.test(current.officeTitle)
            ? 2
            : 4;
        if (cols[1] !== undefined) pushCell(current, cols[1], fullYears);
        if (cols[2] !== undefined) pushCell(current, cols[2], 2);
        continue;
      }
      if (current !== null) {
        const fullYears = /\bCollege\b/iu.test(current.officeTitle)
          ? 6
          : /\bPest\s+Abatement\b/iu.test(current.officeTitle)
            ? 2
            : 4;
        if (cols.length >= 2) {
          pushCell(current, cols[0] ?? '', fullYears);
          pushCell(current, cols[1] ?? '', 2);
        }
      }
      continue;
    }

    // Standalone district heading line
    if (distLineRe.test(flat)) {
      current = ensureEntry(flat);
      const seatHint =
        /\((\d{1,2})\s*(?:seats?|positions?)[^)]*no\s+(?:candidates?|filers?)\)/iu.exec(flat);
      if (seatHint?.[1] !== undefined) {
        current.vacancies += Number(seatHint[1]);
      }
      continue;
    }

    if (current !== null) {
      const fullYears = /\bCollege\b/iu.test(current.officeTitle)
        ? 6
        : /\bPest\s+Abatement\b/iu.test(current.officeTitle)
          ? 2
          : 4;
      pushCell(current, flat, fullYears);
    }
  }

  if (entries.size === 0) return null;
  const structured: AzStructuredEntry[] = [...entries.values()].map((e) => ({
    officeTitle: e.officeTitle,
    seat: e.seat,
    magnitude: Math.max(1, e.candidates.length + e.vacancies),
    strictMagnitude: false,
    candidates: e.candidates,
    explicitVacancies: e.vacancies,
  }));
  return emitAzStructuredEntries(structured, meta);
}

function parseAzStructuredCancellation(
  scrubbedText: string,
  meta: {
    readonly jurisdiction: string | null;
    readonly electionDate: string | null;
    readonly statutoryBasis: string;
    readonly sourceUrl: string;
    readonly strippedPiiCount: number;
  },
): UnopposedEngineResult | null {
  // Strip any remaining AZ city/state/zip lines before layout parsing.
  let extraStripped = 0;
  const cleanedLines: string[] = [];
  for (const line of scrubbedText.split('\n')) {
    if (AZ_CITY_STATE_ZIP_LINE.test(words(line))) {
      extraStripped += 1;
      continue;
    }
    cleanedLines.push(line);
  }
  const azText = cleanedLines.join('\n');
  const nextMeta = { ...meta, strippedPiiCount: meta.strippedPiiCount + extraStripped };

  return (
    parseYavapaiResolutionLayout(azText, nextMeta) ??
    parseYavapaiSchoolLetterLayout(azText, nextMeta) ??
    parseNavajoSpecialDistrictExhibitA(azText, nextMeta) ??
    parseNavajoSchoolExhibitA(azText, nextMeta) ??
    parsePinalResolutionLayout(azText, nextMeta) ??
    parseGrahamCancellationLayouts(azText, nextMeta) ??
    parseYumaGridLayout(azText, nextMeta) ??
    parseCochiseDistrictResolutionLayout(azText, nextMeta) ??
    parseCochiseSchoolResolutionLayout(azText, nextMeta)
  );
}

function refineTxStatutoryBasis(text: string, fallback: string): string {
  const has131 = /\b13-1\b/u.test(text);
  const has132 = /\b13-2\b/u.test(text);
  if (has131 && !has132) return 'TX Elec. Code 2.052 (Form 13-1 Certification of Unopposed)';
  if (has132 && !has131) return 'TX Elec. Code 2.053 (Form 13-2 Order of Cancellation)';
  return fallback;
}

const AZ_SECTION_FAMILIES: readonly (readonly [string, string])[] = [
  ['COLLEGE AND JOINT', 'school'],
  ['DOMESTIC WATER IMPROVEMENT DISTRICTS:', 'water'],
  ['FIRE DISTRICTS:', 'fire'],
  ['SANITARY DISTRICTS:', 'sanitary'],
  ['SCHOOL DISTRICTS:', 'school'],
];

const AZ_BLOCK_TERM_LINE =
  /^(?:(?<seat>.+?\s+Seat|District\s+\d+)\s*[:–-]\s*)?(?<name>.+?)\s*\((?<term>\d)-year\s+term\)$/iu;

const AZ_BLOCK_NO_CANDIDATE_LINE =
  /^(?:(?<seat>.+?\s+Seat|District\s+\d+)\s*[:–-]\s*)?no\s+candidates?(?:\s*\((?<term>\d)-year\s+term\))?$/iu;

const AZ_COUNTY_FROM_BOS =
  /\bBOARD\s+OF\s+SUPERVISORS\s+OF\s+(?<county>[A-Z][A-Za-z .'-]+?)\s+COUNTY\b/iu;

const MONTH_INDEX: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function inferAzResolutionElectionDate(text: string): string | null {
  const m =
    /\b(?:ELECTIONS?\s+OF|SCHEDULED\s+FOR)\s+(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<day>\d{1,2}),?\s+(?<year>\d{4})\b/iu.exec(
      text,
    );
  if (!m?.groups?.['month'] || !m.groups['day'] || !m.groups['year']) return null;
  const mm = MONTH_INDEX[m.groups['month'].toLowerCase()];
  if (mm === undefined) return null;
  const dd = m.groups['day'].padStart(2, '0');
  const iso = `${m.groups['year']}-${mm}-${dd}`;
  return isValidIsoDate(iso) ? iso : null;
}

function inferAzResolutionCounty(text: string, opts: CancellationNoticeOptions): string | null {
  if (opts.county !== undefined && opts.county !== null && words(opts.county) !== '') {
    return words(opts.county);
  }
  const m = AZ_COUNTY_FROM_BOS.exec(text);
  if (m?.groups?.['county'] !== undefined) {
    const raw = words(m.groups['county'])
      .toLowerCase()
      .replace(/\b\w/gu, (c) => c.toUpperCase());
    return `${raw} County`;
  }
  if (opts.jurisdiction && /\bcounty\b/iu.test(opts.jurisdiction)) {
    return words(opts.jurisdiction);
  }
  return null;
}

function isAzBlockResolution(text: string): boolean {
  const hasSectionHeader =
    /^CENTRAL\s+ARIZONA\s+WATER\s+CONSERVATION/imu.test(text) ||
    AZ_SECTION_FAMILIES.some(([prefix]) =>
      new RegExp(`^\\s*${prefix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'imu').test(text),
    );
  const hasTermLines = /\(\d-year\s+term\)/iu.test(text);
  return hasSectionHeader && hasTermLines;
}

function parseAzBlockResolution(
  scrubbed: string,
  opts: CancellationNoticeOptions,
  statutoryBasis: string,
  strippedCount: number,
): UnopposedEngineResult {
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];

  const county = inferAzResolutionCounty(scrubbed, opts);
  const electionDate = opts.electionDate ?? inferAzResolutionElectionDate(scrubbed);

  type BlockContest = {
    readonly body: string;
    readonly family: string | null;
    readonly seat: string | null;
    readonly candidates: { readonly name: string; readonly termYears: number }[];
    vacancyCount: number;
  };
  const contests = new Map<string, BlockContest>();

  const getContest = (body: string, family: string | null, seat: string | null): BlockContest => {
    const key = `${normalizeContestKey(body)}::${normalizeContestKey(seat ?? '')}`;
    const existing = contests.get(key);
    if (existing !== undefined) return existing;
    const created: BlockContest = {
      body,
      family,
      seat,
      candidates: [],
      vacancyCount: 0,
    };
    contests.set(key, created);
    return created;
  };

  let inBody = false;
  let currentFamily: string | null = null;
  let currentBody: string | null = null;

  for (const rawLine of scrubbed.split('\n')) {
    const line = words(rawLine);
    if (line === '') continue;

    if (/^CENTRAL\s+ARIZONA\s+WATER\s+CONSERVATION/iu.test(line)) {
      inBody = true;
      currentFamily = 'canal_project';
      currentBody = line.replace(/:+$/u, '').trim();
      continue;
    }

    const sectionHit = AZ_SECTION_FAMILIES.find(
      ([prefix]) => line.toUpperCase().startsWith(prefix) && line.endsWith(':'),
    );
    if (sectionHit !== undefined) {
      inBody = true;
      currentFamily = sectionHit[1];
      currentBody = null;
      continue;
    }

    if (/^and\s+are\s+the\s+only\s+persons\b/iu.test(line)) {
      break;
    }
    if (!inBody) continue;

    // Skip repeated page headers so multi-page district blocks remain attached to their body.
    if (/^(?:===|RESOLUTION\s+NO\.?)/iu.test(line)) {
      continue;
    }

    // Vacancy line (`No candidates`, `No candidates (4-year term)`, `Seat: No candidate (2-year term)`)
    const vacMatch = AZ_BLOCK_NO_CANDIDATE_LINE.exec(line);
    if (vacMatch !== null) {
      if (currentBody !== null) {
        const seat = vacMatch.groups?.['seat'] ? words(vacMatch.groups['seat']) : null;
        const contest = getContest(currentBody, currentFamily, seat);
        contest.vacancyCount += 1;
      }
      continue;
    }

    // Candidate appointment line (`[Seat: ]Candidate Name (N-year term)`)
    const candMatch = AZ_BLOCK_TERM_LINE.exec(line);
    if (candMatch?.groups?.['name'] !== undefined && candMatch.groups['term'] !== undefined) {
      if (currentBody === null) continue;
      const seat = candMatch.groups['seat'] ? words(candMatch.groups['seat']) : null;
      const rawName = words(candMatch.groups['name']);
      const termYears = Number(candMatch.groups['term']);
      if (/\bno\s+candidates?\b/iu.test(rawName)) {
        const contest = getContest(currentBody, currentFamily, seat);
        contest.vacancyCount += 1;
        continue;
      }
      const cleaned = cleanCandidateName(rawName);
      if (cleaned === null || holderName(cleaned) === null) {
        rejected.push({
          contestKey: normalizeContestKey(currentBody),
          officeTitle: currentBody,
          reason: 'pii_detected',
          detail: 'Resolution candidate entry failed name or PII validation.',
        });
        continue;
      }
      const contest = getContest(currentBody, currentFamily, seat);
      if (!contest.candidates.some((c) => c.name.toLowerCase() === cleaned.toLowerCase())) {
        contest.candidates.push({ name: cleaned, termYears });
      }
      continue;
    }

    // Uppercase district heading line (preserved across page breaks).
    if (line === line.toUpperCase() && /^[A-Z0-9 .#&'’/-]+$/u.test(line)) {
      currentBody = line.replace(/:+$/u, '').trim();
    }
  }

  for (const [key, contest] of contests) {
    const officeTitle =
      contest.seat !== null
        ? `${contest.body} Governing Board, ${contest.seat}`
        : `${contest.body} Governing Board`;
    const magnitude = Math.max(1, contest.candidates.length + contest.vacancyCount);
    let emitted = 0;

    for (const candidate of contest.candidates) {
      const record = buildWinnerRecord({
        path: 'cancellation_notice',
        state: 'AZ',
        county,
        jurisdiction: contest.body,
        officeTitle,
        seat: contest.seat,
        electionDate,
        candidateName: candidate.name,
        party: null,
        magnitude,
        termYears: candidate.termYears,
        districtCategory: contest.family,
        statusFlag: 'Election Cancelled - Appointed in Lieu',
        sourceFormat: 'az-cancellation',
        statutoryBasis,
        sourceUrl: opts.sourceUrl,
      });
      if (record === null) {
        rejected.push({
          contestKey: key,
          officeTitle,
          reason: 'pii_detected',
          detail: 'Resolution entry rejected due to invalid name or embedded personal data.',
        });
        continue;
      }
      winners.push(record);
      emitted += 1;
    }

    if (contest.vacancyCount > 0) {
      vacancies.push({
        state: 'AZ',
        jurisdiction: contest.body,
        officeTitle,
        seat: contest.seat,
        electionDate,
        magnitude,
        qualifiedCount: emitted,
        unfilledSeats: contest.vacancyCount,
        reason: emitted === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
        sourceFormat: 'az-cancellation',
        sourceUrl: opts.sourceUrl,
      });
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount: strippedCount };
}

/**
 * Path C: Parses official election cancellation notices and resolutions across UT PMN, DE,
 * AZ (A.R.S. 16-410 / 16-822), TX (Forms 13-1 / 13-2), and ID (Nez Perce County odd-year
 * unopposed winner sheets).
 */
export function parseCancellationNotice(
  format: CancellationNoticeFormat,
  rawText: string,
  opts: CancellationNoticeOptions,
): UnopposedEngineResult {
  const spec = NOTICE_SPECS[format];
  const scopedRaw = format === 'ut-pmn' ? sliceUtahPmnBody(rawText) : rawText;
  const { text: scrubbed, strippedCount } = scrubPiiText(scopedRaw);
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];

  if (!spec.triggerPattern.test(scrubbed)) {
    return { winners, vacancies, rejected, strippedPiiCount: strippedCount };
  }

  if (format === 'id-nez-perce-unopposed') {
    return parseNezPerceUnopposedLines(scrubbed.split('\n'), {
      electionDate: opts.electionDate ?? null,
      sourceUrl: opts.sourceUrl,
      county: opts.county ?? 'Nez Perce County',
      strippedPiiCount: strippedCount,
    });
  }

  // A draft or proposed resolution to consider cancelling an election is NOT a cancellation.
  if (
    format === 'ut-pmn' &&
    UT_DRAFT_RESOLUTION_RE.test(scrubbed) &&
    !UT_ENACTED_CANCELLATION_RE.test(scrubbed)
  ) {
    rejected.push({
      contestKey: normalizeContestKey(opts.jurisdiction ?? 'ut-pmn'),
      officeTitle: 'Cancellation Notice',
      reason: 'missing_cancellation_order',
      detail: 'Draft or proposed resolution is not an enacted election cancellation.',
    });
    return { winners, vacancies, rejected, strippedPiiCount: strippedCount };
  }

  const statutoryBasis =
    format === 'az-cancellation'
      ? refineAzStatutoryBasis(scrubbed, spec.statutoryBasis)
      : format === 'tx-form-13'
        ? refineTxStatutoryBasis(scrubbed, spec.statutoryBasis)
        : spec.statutoryBasis;

  if (format === 'az-cancellation' && isAzBlockResolution(scrubbed)) {
    return parseAzBlockResolution(scrubbed, opts, statutoryBasis, strippedCount);
  }

  const county =
    opts.county ??
    (opts.jurisdiction && /\bcounty\b/iu.test(opts.jurisdiction) ? words(opts.jurisdiction) : null);
  const jurisdiction = opts.jurisdiction ?? null;
  const electionDate = opts.electionDate ?? null;

  if (format === 'az-cancellation') {
    const structured = parseAzStructuredCancellation(scrubbed, {
      jurisdiction,
      electionDate,
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
      strippedPiiCount: strippedCount,
    });
    if (structured !== null) return structured;
  }

  type NoticeContest = {
    readonly officeTitle: string;
    readonly seat: string | null;
    magnitude: number;
    readonly candidates: {
      readonly name: string;
      readonly party: string | null;
      readonly termYears: number | null;
      readonly startYearHint: number | null;
    }[];
    explicitUnfilled: number | null;
  };
  const contests = new Map<string, NoticeContest>();

  const addCandidate = (
    rawOffice: string,
    rawCandidate: string,
    rawParty: string | null,
    mag: number | null,
    termYears: number | null = null,
    startYearHint: number | null = null,
  ): void => {
    if (format === 'ut-pmn') {
      if (UT_SIGNING_STAFF_RE.test(rawOffice) || UT_SIGNING_STAFF_RE.test(rawCandidate)) return;
      if (isUtahTermOnlyLabel(rawOffice)) return;
    }
    const cleanedCandidate = cleanCandidateName(rawCandidate);
    if (cleanedCandidate === null || holderName(cleanedCandidate) === null) return;
    const normalizedOffice = format === 'ut-pmn' ? normalizeUtahOfficeLabel(rawOffice) : rawOffice;
    const { officeTitle, seat } = splitOfficeAndSeat(normalizedOffice);
    if (officeTitle === '' || containsPii(officeTitle)) return;
    const key = normalizeContestKey(officeTitle);
    const entry = contests.get(key) ?? {
      officeTitle,
      seat,
      magnitude: mag ?? 1,
      candidates: [],
      explicitUnfilled: null,
    };
    if (mag !== null && mag > entry.magnitude) entry.magnitude = mag;
    if (!entry.candidates.some((c) => c.name.toLowerCase() === cleanedCandidate.toLowerCase())) {
      entry.candidates.push({
        name: cleanedCandidate,
        party: cleanParty(rawParty),
        termYears,
        startYearHint,
      });
    }
    contests.set(key, entry);
  };

  // Detect notice-wide term length / start year when stated once in the header (e.g. Utah Form 2).
  let defaultUtTermYears: number | null = null;
  let defaultUtStartYear: number | null = null;
  if (format === 'ut-pmn') {
    const spanMatch =
      /\bterm\s+from\s+[A-Z][a-z]+\.?\s+\d{1,2},?\s+(20\d{2})\s+(?:through|to|-|–)\s+[A-Z][a-z]+\.?\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(
        scrubbed,
      );
    if (spanMatch?.[1] !== undefined && spanMatch[2] !== undefined) {
      const sY = Number(spanMatch[1]);
      const eY = Number(spanMatch[2]);
      defaultUtStartYear = sY;
      const diff = eY - sY + 1;
      if (diff === 2 || diff === 4) defaultUtTermYears = diff;
    }
    const declaredYearsMatch = /\bfor\s+a\s+(\d)[-\s]?year\s+term\b/iu.exec(scrubbed);
    if (declaredYearsMatch?.[1] !== undefined) {
      defaultUtTermYears = Number(declaredYearsMatch[1]);
    }
  }

  // Utah Form 3A & Form 3B running-text extractors (can span multiple sentences on one line).
  if (format === 'ut-pmn') {
    const cancelPortion = scrubbed.split(UT_CONTESTED_SECTION_RE)[0] ?? scrubbed;
    UT_PAREN_OFFICE_LIST_RE.lastIndex = 0;
    for (const m of cancelPortion.matchAll(UT_PAREN_OFFICE_LIST_RE)) {
      const list = m.groups?.['list'] ?? '';
      UT_PAREN_ITEM_RE.lastIndex = 0;
      for (const item of list.matchAll(UT_PAREN_ITEM_RE)) {
        const cand = item.groups?.['name'];
        const off = item.groups?.['office'];
        if (cand !== undefined && off !== undefined) {
          addCandidate(off, cand, null, null, defaultUtTermYears, defaultUtStartYear);
        }
      }
    }

    UT_FILLED_BY_RE.lastIndex = 0;
    for (const m of cancelPortion.matchAll(UT_FILLED_BY_RE)) {
      const off = m.groups?.['office'];
      const namesRaw = m.groups?.['names'];
      const yearHint =
        m.groups?.['year'] !== undefined ? Number(m.groups['year']) : defaultUtStartYear;
      if (off === undefined || namesRaw === undefined) continue;
      for (const piece of namesRaw.split(/\s*(?:,|;|\band\b)\s*/iu)) {
        const cleaned = piece.trim();
        if (cleaned !== '') {
          addCandidate(off, cleaned, null, null, defaultUtTermYears, yearHint);
        }
      }
    }
  }

  let currentUtHeadingOffice: string | null = null;
  let currentUtHeadingTermYears: number | null = defaultUtTermYears;
  let inContestedSection = false;

  for (const rawLine of scrubbed.split('\n')) {
    const line = words(rawLine);
    if (line === '' || NOTICE_HEADER_SKIP.test(line)) continue;
    if (isExcludedFilerStatus(line)) continue;

    if (format === 'ut-pmn') {
      if (UT_CONTESTED_SECTION_RE.test(line)) {
        inContestedSection = true;
        currentUtHeadingOffice = null;
        continue;
      }
      if (inContestedSection) continue;
      if (UT_SIGNING_STAFF_RE.test(line)) {
        currentUtHeadingOffice = null;
        continue;
      }

      // Form 1 heading: `CANDIDATES DECLARED ELECTED TO OFFICE OF TOWN COUNCIL:`
      const headingMatch = UT_HEADING_OFFICE_RE.exec(line);
      if (headingMatch?.groups !== undefined) {
        const rawOff =
          headingMatch.groups['off1'] ?? headingMatch.groups['off2'] ?? headingMatch.groups['off3'];
        if (rawOff !== undefined && !UT_SIGNING_STAFF_RE.test(rawOff)) {
          const termInHeading = /\b(\d)[-\s]?year\b/iu.exec(rawOff);
          currentUtHeadingTermYears =
            termInHeading?.[1] !== undefined ? Number(termInHeading[1]) : defaultUtTermYears;
          currentUtHeadingOffice = normalizeUtahOfficeLabel(rawOff);
          continue;
        }
      }

      // Form 1 variant: `4 YEAR - Grace Smith` under an active office heading
      const termPref = UT_TERM_PREFIX_RE.exec(line);
      if (
        termPref?.groups?.['years'] !== undefined &&
        termPref.groups['rest'] !== undefined &&
        currentUtHeadingOffice !== null
      ) {
        const years = Number(termPref.groups['years']);
        addCandidate(
          currentUtHeadingOffice,
          termPref.groups['rest'],
          null,
          null,
          years,
          defaultUtStartYear,
        );
        continue;
      }

      // Form 3C: `Jennifer Dawson - Mayor - 4 year term (Jan. 1, 2026 - Dec. 31, 2030)`
      const nameDashOffice = UT_NAME_DASH_OFFICE_RE.exec(line);
      if (
        nameDashOffice?.groups?.['name'] !== undefined &&
        nameDashOffice.groups['office'] !== undefined
      ) {
        const years =
          nameDashOffice.groups['term'] !== undefined
            ? Number(nameDashOffice.groups['term'])
            : defaultUtTermYears;
        const startM = /\(\s*[A-Z][a-z]+\.?\s+\d{1,2},?\s+(20\d{2})\b/u.exec(line);
        const startHint = startM?.[1] !== undefined ? Number(startM[1]) : defaultUtStartYear;
        addCandidate(
          nameDashOffice.groups['office'],
          nameDashOffice.groups['name'],
          null,
          null,
          years,
          startHint,
        );
        continue;
      }

      // Form 2: `Mayor Rex Worthington` / `Council Member Alice Porter` (no separator)
      const inlineOfficeName = UT_INLINE_OFFICE_NAME_RE.exec(line);
      if (
        inlineOfficeName?.groups?.['office'] !== undefined &&
        inlineOfficeName.groups['name'] !== undefined
      ) {
        const years =
          inlineOfficeName.groups['term'] !== undefined
            ? Number(inlineOfficeName.groups['term'])
            : defaultUtTermYears;
        addCandidate(
          inlineOfficeName.groups['office'],
          inlineOfficeName.groups['name'],
          null,
          null,
          years,
          defaultUtStartYear,
        );
        continue;
      }
    }

    // Check explicit vacancy line first (e.g. `Board Trustee Seat 3 (Seats: 1) | No candidates filed`)
    const vacMatch = NOTICE_VACANCY_LINE.exec(line);
    if (vacMatch?.groups?.['office'] !== undefined) {
      const { officeTitle, seat } = splitOfficeAndSeat(vacMatch.groups['office']);
      if (officeTitle !== '' && !containsPii(officeTitle)) {
        const key = normalizeContestKey(officeTitle);
        const mag = parsePositiveInt(vacMatch.groups['mag']) ?? 1;
        const explicitUnfilled = parsePositiveInt(vacMatch.groups['unfilled']);
        const entry = contests.get(key) ?? {
          officeTitle,
          seat,
          magnitude: mag,
          candidates: [],
          explicitUnfilled,
        };
        if (mag > entry.magnitude) entry.magnitude = mag;
        if (explicitUnfilled !== null) entry.explicitUnfilled = explicitUnfilled;
        contests.set(key, entry);
      }
      continue;
    }

    // Check structured `Office | Candidate` or `Office: Candidate` line
    const lineMatch = NOTICE_OFFICE_CANDIDATE_LINE.exec(line);
    if (lineMatch?.groups?.['office'] !== undefined && lineMatch.groups['cand'] !== undefined) {
      const officeStr = words(lineMatch.groups['office']);
      // Skip metadata lines like `Date: ...`, `Resolution: ...`, `Statutory Authority: ...`
      if (
        /^(?:date|resolution|order|notice|subject|to|from|county|city|district|jurisdiction|municipality|entity|authority|statute|election\s+date|certification|signed|attested|form)$/iu.test(
          officeStr,
        ) ||
        (format === 'ut-pmn' &&
          (UT_SIGNING_STAFF_RE.test(officeStr) || isUtahTermOnlyLabel(officeStr)))
      ) {
        continue;
      }
      const mag =
        parsePositiveInt(lineMatch.groups['mag1']) ??
        parsePositiveInt(lineMatch.groups['mag2']) ??
        null;
      const rawCandidates = lineMatch.groups['cand'].split(/\s*;\s*|\s+and\s+/iu);
      for (const rawCand of rawCandidates) {
        addCandidate(
          officeStr,
          rawCand,
          lineMatch.groups['party'] ?? null,
          mag,
          defaultUtTermYears,
          defaultUtStartYear,
        );
      }
      continue;
    }

    // Utah Form 1 plain name line under an active office heading (e.g. `Nolan Jensen`)
    if (format === 'ut-pmn' && currentUtHeadingOffice !== null) {
      const plain = line.replace(/^[-*•]\s*/u, '').trim();
      if (
        !plain.includes(':') &&
        !/\b(?:notice|election|cancel|pursuant|resolution|dated|posted|signed|hereby|utah|code|accommodations)\b/iu.test(
          plain,
        ) &&
        holderName(plain) !== null
      ) {
        addCandidate(
          currentUtHeadingOffice,
          plain,
          null,
          null,
          currentUtHeadingTermYears,
          defaultUtStartYear,
        );
        continue;
      }
    }

    // Check prose sentence (`Jane Doe is hereby declared elected to the office of Mayor.`)
    NOTICE_PROSE_DECLARED.lastIndex = 0;
    let proseMatch = NOTICE_PROSE_DECLARED.exec(line);
    while (proseMatch !== null) {
      const cand = proseMatch.groups?.['cand'];
      const office = proseMatch.groups?.['office'];
      if (cand !== undefined && office !== undefined) {
        addCandidate(office, cand, null, null, defaultUtTermYears, defaultUtStartYear);
      }
      proseMatch = NOTICE_PROSE_DECLARED.exec(line);
    }
  }

  for (const [key, contest] of contests) {
    const effectiveMagnitude = Math.max(contest.magnitude, contest.candidates.length);
    let emitted = 0;
    for (const candidate of contest.candidates) {
      const termEnd =
        format === 'ut-pmn' && candidate.termYears !== null
          ? computeUtahStatutoryTermEnd(electionDate, candidate.termYears, candidate.startYearHint)
          : undefined;
      const record = buildWinnerRecord({
        path: 'cancellation_notice',
        state: spec.state,
        county,
        jurisdiction,
        officeTitle: contest.officeTitle,
        seat: contest.seat,
        electionDate,
        candidateName: candidate.name,
        party: candidate.party,
        magnitude: effectiveMagnitude,
        statusFlag: 'Election Cancelled - Declared Elected',
        sourceFormat: format,
        statutoryBasis,
        sourceUrl: opts.sourceUrl,
        ...(format === 'ut-pmn' && candidate.termYears !== null
          ? { termYears: candidate.termYears, termEnd: termEnd ?? null }
          : {}),
      });
      if (record === null) {
        rejected.push({
          contestKey: key,
          officeTitle: contest.officeTitle,
          reason: 'pii_detected',
          detail: 'Notice entry rejected due to invalid name or embedded personal data.',
        });
        continue;
      }
      winners.push(record);
      emitted += 1;
    }

    const unfilled =
      contest.explicitUnfilled !== null
        ? contest.explicitUnfilled
        : Math.max(0, contest.magnitude - emitted);
    if (unfilled > 0) {
      vacancies.push({
        state: spec.state,
        jurisdiction,
        officeTitle: contest.officeTitle,
        seat: contest.seat,
        electionDate,
        magnitude: Math.max(contest.magnitude, emitted + unfilled),
        qualifiedCount: emitted,
        unfilledSeats: unfilled,
        reason: emitted === 0 ? 'no_qualified_candidates' : 'underfilled_unopposed',
        sourceFormat: format,
        sourceUrl: opts.sourceUrl,
      });
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount: strippedCount };
}

// --- Nez Perce County, Idaho Odd-Year Unopposed Winner Sheets ------------------------------------

export const NEZ_PERCE_UNOPPOSED_PAST_RESULTS_URL =
  'https://nezpercecountyelections.gov/past-election-results/';

/** The four newest odd-year election cycles published by Nez Perce County Elections. */
export const NEZ_PERCE_UNOPPOSED_RECENT_CYCLES: readonly string[] = Object.freeze([
  '2025-11-04',
  '2025-05-20',
  '2023-11-07',
  '2023-05-16',
]);

const NEZ_PERCE_DISTRICT_HEADING_RE =
  /\b(?:city\s+of\b|school\s+district|joint\s+school|fire\s+(?:protection\s+)?district|cemetery\s+(?:maintenance\s+)?district|highway\s+district|water\s+(?:and\s+sewer\s+)?district|sewer\s+district|irrigation\s+district|library\s+district|recreation\s+district|hospital\s+district|soil\s+(?:and\s+water\s+)?conservation\s+district|auditorium\s+district|port\s+of\b)/iu;

const NEZ_PERCE_SEAT_LINE_RE =
  /^(?<seat>(?:sub[\s-]*district|subdistrict|zone|trustee\s+zone|commissioner\s+(?:sub[\s-]*district|district)|director\s+(?:sub[\s-]*district|zone|district)|seat|position|pos\.?|ward|district|mayor|city\s+council(?:\s+seat|\s+position|\s+member)?|council\s*(?:member|seat|position)|trustee|commissioner|director|supervisor|at[\s-]*large)(?:\s*(?:no\.?|#)?\s*[A-Z0-9-]+)?(?:\s*\((?:\d+\s*-?\s*year(?:\s+term)?|unexpired(?:\s+term)?|partial\s+term)\))?)(?:\s*[-–—:]\s*(?<rest>.+))?$/iu;

const NEZ_PERCE_NO_CANDIDATE_RE =
  /^(?:no\s+(?:qualified\s+)?candidates?\s+filed|no\s+filings?|none\s+filed|incumbent\s+holds?\s+over|no\s+candidate)$/iu;

const NEZ_PERCE_HEADER_NOISE_RE =
  /^(?:nez\s+perce\s+county|elections?\s+department|official\s+(?:unopposed|non-?election|results)|unopposed\s+candidates?|candidates?\s+elected\s+without|consolidated\s+election|general\s+election|may\s+\d{1,2},?\s+20\d{2}|november\s+\d{1,2},?\s+20\d{2}|page\s+\d+(?:\s+of\s+\d+)?|date\s+printed|updated\b|district\s+office\s+candidate|jurisdiction\s+seat\s+winner)/iu;

function inferIdDistrictCategory(jurisdiction: string): string | null {
  const lower = jurisdiction.toLowerCase();
  if (/\bschool\b/u.test(lower)) return 'school';
  if (/\bfire\b/u.test(lower)) return 'fire';
  if (/\bcemetery\b/u.test(lower)) return 'cemetery';
  if (/\bhighway\b/u.test(lower)) return 'highway';
  if (/\bwater|sewer\b/u.test(lower)) return 'water';
  if (/\blibrary\b/u.test(lower)) return 'library';
  if (/\brecreation\b/u.test(lower)) return 'recreation';
  if (/\bhospital\b/u.test(lower)) return 'hospital';
  if (/\bcity\b/u.test(lower)) return 'city';
  return null;
}

function inferIdOfficeRole(jurisdiction: string, seatLabel: string | null): string {
  const lower = jurisdiction.toLowerCase();
  const seatLower = (seatLabel ?? '').toLowerCase();
  if (/\bmayor\b/u.test(seatLower)) return 'Mayor';
  if (/\bcouncil\b/u.test(seatLower) || /\bcity\b/u.test(lower)) return 'City Council';
  if (/\bschool\b/u.test(lower)) return 'Board of Trustees';
  if (/\bfire\b/u.test(lower)) return 'Board of Commissioners';
  if (/\bhighway\b/u.test(lower)) return 'Highway District Commissioner';
  if (/\bcemetery\b/u.test(lower)) return 'Board of Trustees';
  if (/\bsoil\b/u.test(lower)) return 'Board of Supervisors';
  return 'Board of Directors';
}

function normalizeNezPerceSeatKey(seat: string | null): string {
  if (seat === null) return '';
  return normalizeContestKey(seat)
    .replace(/\b(?:2|4|6)\s+year\s+term\b/gu, '')
    .replace(/\b(?:2|4|6)\s+year\b/gu, '')
    .replace(/\bsub\s+district\b/gu, 'subdistrict')
    .replace(/\bsubdist\b/gu, 'subdistrict')
    .replace(/\bpos\b/gu, 'position')
    .replace(/\bno\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseInlineTermYears(text: string): number | null {
  const m = /\b(2|4|6)[-\s]?year\b/iu.exec(text);
  return m?.[1] !== undefined ? Number(m[1]) : null;
}

export type NezPerceUnopposedParseOptions = {
  readonly electionDate: string | null;
  readonly sourceUrl: string;
  readonly county?: string | null;
  readonly strippedPiiCount?: number;
};

/**
 * Parses lines extracted from a Nez Perce County odd-year unopposed / non-election winner PDF.
 * - Groups candidates by district and seat/subdistrict (including joint districts spanning Latah,
 *   Clearwater, or Lewis counties).
 * - Deduplicates repeated subdistrict entries within one sheet.
 * - Emits explicit `no_qualified_candidates` VacancySignals for `No candidate filed` entries (the
 *   incumbent holds over under Idaho law; never invents a winner or fails the parse).
 * - Strips any personal contact info in memory.
 */
export function parseNezPerceUnopposedLines(
  lines: readonly string[],
  opts: NezPerceUnopposedParseOptions,
): UnopposedEngineResult {
  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  let strippedPiiCount = opts.strippedPiiCount ?? 0;

  const electionDate =
    opts.electionDate !== null && isValidIsoDate(opts.electionDate) ? opts.electionDate : null;
  const county = opts.county ?? 'Nez Perce County';
  const statutoryBasis = NOTICE_SPECS['id-nez-perce-unopposed'].statutoryBasis;

  let currentDistrict: string | null = null;
  let currentSeat: string | null = null;
  let currentTermYears: number | null = null;
  const seenSeatKeys = new Set<string>();
  const seenCandidateKeys = new Set<string>();

  const recordNoCandidate = (district: string, seat: string | null): void => {
    const seatKey = `${normalizeContestKey(district)}|${normalizeNezPerceSeatKey(seat)}`;
    if (seenSeatKeys.has(seatKey)) return;
    seenSeatKeys.add(seatKey);
    const role = inferIdOfficeRole(district, seat);
    const officeTitle = seat !== null ? `${district} ${role}, ${seat}` : `${district} ${role}`;
    vacancies.push({
      state: 'ID',
      jurisdiction: district,
      officeTitle,
      seat,
      electionDate,
      magnitude: 1,
      qualifiedCount: 0,
      unfilledSeats: 1,
      reason: 'no_qualified_candidates',
      sourceFormat: 'id-nez-perce-unopposed',
      sourceUrl: opts.sourceUrl,
    });
  };

  const recordWinner = (
    district: string,
    seat: string | null,
    rawName: string,
    termYears: number | null,
  ): void => {
    const cleaned = words(rawName)
      .replace(
        /\s*\((?:incumbent|unopposed|elected|write-?in|\d+[-\s]?year(?:\s+term)?|unexpired(?:\s+term)?|partial\s+term)\)\s*$/iu,
        '',
      )
      .replace(/\s*[-–—]\s*(?:unopposed|elected|declared\s+elected)\s*$/iu, '')
      .trim();
    if (cleaned === '') return;
    if (NEZ_PERCE_NO_CANDIDATE_RE.test(cleaned)) {
      recordNoCandidate(district, seat);
      return;
    }
    if (containsPii(cleaned)) {
      strippedPiiCount += 1;
      rejected.push({
        contestKey: normalizeContestKey(`${district} ${seat ?? ''}`),
        officeTitle: `${district} ${seat ?? ''}`.trim(),
        reason: 'pii_detected',
        detail: 'Nez Perce entry rejected due to embedded personal data.',
      });
      return;
    }
    const parsedHolder = holderName(cleaned);
    if (parsedHolder === null) return;

    const normDist = normalizeContestKey(district);
    const normSeat = normalizeNezPerceSeatKey(seat);
    // Guard against `"subdistrict twice"` duplication within one PDF.
    const seatKey = normSeat !== '' ? `${normDist}|${normSeat}` : '';
    const candKey = `${normDist}|${normSeat}|${parsedHolder.full.toLowerCase()}`;
    if (seenCandidateKeys.has(candKey)) return;
    if (
      seatKey !== '' &&
      !/\b(?:council|at[\s-]*large)\b/iu.test(normSeat) &&
      seenSeatKeys.has(seatKey)
    ) {
      return;
    }
    if (seatKey !== '') seenSeatKeys.add(seatKey);
    seenCandidateKeys.add(candKey);

    const role = inferIdOfficeRole(district, seat);
    const officeTitle =
      seat !== null && !seat.toLowerCase().includes(role.toLowerCase())
        ? `${district} ${role}, ${seat}`
        : seat !== null
          ? `${district} ${seat}`
          : `${district} ${role}`;

    const record = buildWinnerRecord({
      path: 'cancellation_notice',
      state: 'ID',
      county,
      jurisdiction: district,
      officeTitle,
      seat,
      electionDate,
      candidateName: parsedHolder.full,
      party: null,
      magnitude: 1,
      termYears,
      districtCategory: inferIdDistrictCategory(district),
      statusFlag: 'Unopposed - Elected Without Election',
      sourceFormat: 'id-nez-perce-unopposed',
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
    });
    if (record !== null) {
      winners.push(record);
    }
  };

  for (const rawLine of lines) {
    const { text: scrubbedLine, strippedCount } = scrubPiiText(rawLine);
    strippedPiiCount += strippedCount;
    const line = words(scrubbedLine);
    if (line === '' || NEZ_PERCE_HEADER_NOISE_RE.test(line)) continue;
    if (isExcludedFilerStatus(line)) continue;

    // Explicit pipe/tab-delimited row: `District | Seat | Candidate`
    if (rawLine.includes('\t') || rawLine.includes('|')) {
      const sep = rawLine.includes('\t') ? '\t' : '|';
      const cells = rawLine
        .split(sep)
        .map((c) => words(c))
        .filter((c) => c !== '');
      if (cells.length >= 3 && NEZ_PERCE_DISTRICT_HEADING_RE.test(cells[0] ?? '')) {
        const dist = cells[0] ?? '';
        const seat = cells[1] ?? '';
        const cand = cells.slice(2).join(' ');
        currentDistrict = dist;
        currentSeat = seat;
        currentTermYears = parseInlineTermYears(seat) ?? parseInlineTermYears(cand);
        recordWinner(dist, seat, cand, currentTermYears);
        continue;
      }
    }

    // District heading (e.g., `Wheatland Fire Protection District`, `Genesee Cemetery Maintenance District`)
    if (
      NEZ_PERCE_DISTRICT_HEADING_RE.test(line) &&
      !NEZ_PERCE_SEAT_LINE_RE.test(line) &&
      !line.includes(':')
    ) {
      currentDistrict = line.replace(/[:–—-]+$/u, '').trim();
      currentSeat = null;
      currentTermYears = parseInlineTermYears(line);
      continue;
    }

    if (currentDistrict === null) continue;

    // Explicit "No candidate filed" line under active district/seat
    if (NEZ_PERCE_NO_CANDIDATE_RE.test(line)) {
      recordNoCandidate(currentDistrict, currentSeat);
      currentSeat = null;
      continue;
    }

    // Seat/subdistrict line (either standalone or `Subdistrict 2: Jane Doe` / `Zone 1 - No candidate filed`)
    const seatMatch = NEZ_PERCE_SEAT_LINE_RE.exec(line);
    if (seatMatch?.groups?.['seat'] !== undefined) {
      const seatLabel = words(seatMatch.groups['seat']);
      const rest = seatMatch.groups['rest'] !== undefined ? words(seatMatch.groups['rest']) : null;
      const years =
        parseInlineTermYears(seatLabel) ?? (rest !== null ? parseInlineTermYears(rest) : null);
      currentSeat = seatLabel;
      currentTermYears = years ?? currentTermYears;
      if (rest !== null && rest !== '') {
        if (NEZ_PERCE_NO_CANDIDATE_RE.test(rest)) {
          recordNoCandidate(currentDistrict, seatLabel);
        } else {
          for (const piece of rest.split(/\s*(?:;|,|\band\b)\s*/iu)) {
            if (piece.trim() !== '') {
              recordWinner(currentDistrict, seatLabel, piece, currentTermYears);
            }
          }
        }
        currentSeat = null;
      }
      continue;
    }

    // Plain candidate name line under the active district + seat
    recordWinner(currentDistrict, currentSeat, line, currentTermYears);
  }

  return { winners, vacancies, rejected, strippedPiiCount };
}

/**
 * Extracts lines from a three-column Nez Perce County unopposed-winners PDF using
 * `extractCanvassPdfLines` with explicit column splits and parses all unopposed seats.
 */
export async function parseNezPerceUnopposedPdf(
  raw: Uint8Array,
  opts: NezPerceUnopposedParseOptions & { readonly columns?: readonly number[] | undefined },
): Promise<UnopposedEngineResult> {
  const lines = await extractCanvassPdfLines(raw, {
    sourceId: 'id-nez-perce-unopposed',
    columns: opts.columns ?? [0, 200, 400],
  });
  return parseNezPerceUnopposedLines(lines, opts);
}

/**
 * Merges multiple odd-year Nez Perce County unopposed-winner papers (e.g., Nov 2025, May 2025,
 * Nov 2023, May 2023) so that:
 * 1. The newer paper wins for any `(jurisdiction, seat)` collision.
 * 2. A `"No candidate filed"` signal in a newer paper does NOT erase an older winner for that
 *    seat (under Idaho law the incumbent holds over until a successor qualifies).
 * 3. No board ever emits more winners than its configured seat count (`maxSeatsByBoard`).
 */
export function mergeNezPerceUnopposedPapers(
  papers: readonly {
    readonly electionDate: string;
    readonly result: UnopposedEngineResult;
  }[],
  opts?: {
    readonly maxSeatsByBoard?: ReadonlyMap<string, number> | undefined;
  },
): UnopposedEngineResult {
  const ordered = [...papers].sort((a, b) =>
    a.electionDate > b.electionDate ? -1 : a.electionDate < b.electionDate ? 1 : 0,
  );

  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  let strippedPiiCount = 0;

  const filledSeatKeys = new Set<string>();
  const seenBoardPerson = new Set<string>();
  const boardCounts = new Map<string, number>();

  for (const paper of ordered) {
    strippedPiiCount += paper.result.strippedPiiCount;
    rejected.push(...paper.result.rejected);

    for (const w of paper.result.winners) {
      const boardKey = normalizeContestKey(w.jurisdiction ?? w.officeTitle);
      const seatNorm = normalizeNezPerceSeatKey(w.seat);
      const seatKey = seatNorm !== '' ? `${boardKey}|${seatNorm}` : '';
      const personKey = `${boardKey}|${w.candidateName.toLowerCase()}`;

      if (seenBoardPerson.has(personKey)) continue;
      if (
        seatKey !== '' &&
        !/\b(?:council|at[\s-]*large)\b/iu.test(seatNorm) &&
        filledSeatKeys.has(seatKey)
      ) {
        continue;
      }

      const maxSeats = opts?.maxSeatsByBoard?.get(boardKey);
      const currentCount = boardCounts.get(boardKey) ?? 0;
      if (maxSeats !== undefined && currentCount >= maxSeats) {
        continue;
      }

      if (seatKey !== '') filledSeatKeys.add(seatKey);
      seenBoardPerson.add(personKey);
      boardCounts.set(boardKey, currentCount + 1);
      winners.push(w);
    }

    for (const v of paper.result.vacancies) {
      const boardKey = normalizeContestKey(v.jurisdiction ?? v.officeTitle);
      const seatNorm = normalizeNezPerceSeatKey(v.seat);
      const seatKey = seatNorm !== '' ? `${boardKey}|${seatNorm}` : '';
      if (seatKey !== '' && filledSeatKeys.has(seatKey)) continue;
      vacancies.push(v);
    }
  }

  return { winners, vacancies, rejected, strippedPiiCount };
}

// --- Missouri St. Charles Non-Election & Callaway Historical Access Hold (`CR-96`) --------------

export type MoHeldHostEntry = {
  readonly host: string;
  readonly county: string;
  readonly reason: string;
  readonly allowLiveFetch: false;
  readonly allowAlternateRoute: false;
};

/**
 * Normalized hostname registry for Missouri election hosts placed on access hold.
 * Keyed strictly by normalized hostname (independent of the county label field) so nonstandard
 * labels like `"Callaway County, results page"` can NEVER bypass a historical warning.
 */
export const MO_HELD_ELECTION_HOSTS: Readonly<Record<string, MoHeldHostEntry>> = Object.freeze({
  'callawaycountyclerk.com': {
    host: 'callawaycountyclerk.com',
    county: 'Callaway',
    reason:
      'Historical Part 9 access warning on results index (suspected challenge/parked host); block all live fetches and alternate routes pending review.',
    allowLiveFetch: false,
    allowAlternateRoute: false,
  },
});

/** Normalizes a URL or host string to bare lowercase hostname without `www.` for access-hold checks. */
export function normalizeMoElectionHost(urlOrHost: string): string {
  const trimmed = urlOrHost.trim();
  if (trimmed === '') return '';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    return parsed.hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\//u, '')
      .replace(/\/.*$/u, '')
      .replace(/:\d+$/u, '')
      .replace(/^www\./u, '');
  }
}

/**
 * Returns the active Missouri access-hold record when a URL or hostname is blocked (for example
 * ANY request targeting `callawaycountyclerk.com`), regardless of county label formatting.
 */
export function getMoHeldElectionHost(urlOrHost: string): MoHeldHostEntry | null {
  const host = normalizeMoElectionHost(urlOrHost);
  if (host === '') return null;
  if (host in MO_HELD_ELECTION_HOSTS) {
    return MO_HELD_ELECTION_HOSTS[host] ?? null;
  }
  for (const [heldHost, entry] of Object.entries(MO_HELD_ELECTION_HOSTS)) {
    if (host.endsWith(`.${heldHost}`)) {
      return entry;
    }
  }
  return null;
}

/** True when live retrieval against the Missouri election URL or hostname is hard-blocked. */
export function isMoElectionHostHeld(urlOrHost: string): boolean {
  return getMoHeldElectionHost(urlOrHost) !== null;
}

export type MoStCharlesBoundSchoolRow = UnopposedWinnerRecord & {
  readonly targetSlug: string;
  readonly unitKey: string;
  readonly locator: string;
  /** Printed listing order on page 17; NEVER a permanent seat number. */
  readonly printedOrder: number;
  readonly permanentSeatNumber: null;
  readonly verificationPending: readonly string[];
};

export type MoBlockedNonElectionRow = {
  readonly jurisdiction: string;
  readonly officeTitle: string;
  readonly candidateName: string | null;
  readonly locator: string;
  readonly printedOrder: number;
  readonly termYears: number | null;
  readonly blockReason:
    | 'electorate_and_subdistrict_unresolved_owner_hold'
    | 'rsmo_115_124_post_withdrawal_ineligible'
    | 'held_host_blocked';
  readonly detail: string;
};

export type MoStCharlesNonElectionResult = UnopposedEngineResult & {
  readonly boundSchoolPositions: readonly MoStCharlesBoundSchoolRow[];
  readonly blockedRows: readonly MoBlockedNonElectionRow[];
};

const MO_NON_ELECTION_SECTION_RE =
  /^\s*(?:non[-\s]?election(?:\s+section|\s+notices?)?|no\s+election\s+required)\b/iu;
const MO_WENTZVILLE_RE = /\bwentzville\s+r[-\s]?iv\b/iu;
const MO_PWSD_WATER_RE = /\b(?:public\s+water\s+supply\s+district|pwsd)\b/iu;
const MO_TERM_YEARS_RE = /\b(\d+|one|two|three|four|five|six)[-\s]?year(?:\s+term)?\b/iu;
const MO_TERM_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function parseMoTermYears(text: string): number | null {
  const m = MO_TERM_YEARS_RE.exec(text);
  if (m?.[1] === undefined) return null;
  const tok = m[1].toLowerCase();
  if (tok in MO_TERM_WORDS) return MO_TERM_WORDS[tok] ?? null;
  const n = Number(tok);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : null;
}

/**
 * Parses the dedicated St. Charles County filing packet Non-Election section (e.g. page 17) under
 * RSMo § 115.124:
 * - Blocks immediately if `opts.sourceUrl` targets a held Missouri host (e.g. `callawaycountyclerk.com`).
 * - Binds verified school-district non-election rows (such as the 3 Wentzville R-IV School District
 *   three-year positions) to their canonical school slug with exact page/line locators and printed
 *   order (`permanentSeatNumber: null`), flagging final notice / oath / seating verification.
 * - HARD-BLOCKS Public Water Supply District rows (e.g. PWSD #2 director) from promotion because
 *   electorate and subdistrict remain unconfirmed (`CR-33` / `DN-87` owner-only hold).
 * - Enforces RSMo § 115.124: if `initialQualifiedCountsByDistrict` shows more candidates originally
 *   filed than open seats (a later withdrawal reduced the list), rejects off-ballot declaration.
 * - Strips all personal contact data in memory.
 */
export function parseMoStCharlesNonElectionSection(
  rawText: string,
  opts: {
    readonly electionDate: string;
    readonly sourceUrl: string;
    readonly pageNumber?: number;
    /** Optional original-filer counts before any later withdrawal (RSMo § 115.124 guard). */
    readonly initialQualifiedCountsByDistrict?: Readonly<Record<string, number>>;
  },
): MoStCharlesNonElectionResult {
  const heldHost = getMoHeldElectionHost(opts.sourceUrl);
  if (heldHost !== null) {
    return {
      winners: [],
      vacancies: [],
      rejected: [
        {
          contestKey: normalizeContestKey(heldHost.host),
          officeTitle: `${heldHost.county} County`,
          reason: 'policy_blocked_on_ballot',
          detail: heldHost.reason,
        },
      ],
      strippedPiiCount: 0,
      boundSchoolPositions: [],
      blockedRows: [
        {
          jurisdiction: `${heldHost.county} County`,
          officeTitle: 'All contests',
          candidateName: null,
          locator: 'host-check',
          printedOrder: 0,
          termYears: null,
          blockReason: 'held_host_blocked',
          detail: heldHost.reason,
        },
      ],
    };
  }

  const scrubbed = scrubPiiText(rawText);
  let strippedPiiCount = scrubbed.strippedCount;
  const page = opts.pageNumber ?? 17;
  const electionDate = isValidIsoDate(opts.electionDate) ? opts.electionDate : null;
  const statutoryBasis = NOTICE_SPECS['mo-st-charles-non-election'].statutoryBasis;

  const lines = scrubbed.text.split(/\r?\n/u);
  let inNonElectionSection = false;
  let currentJurisdiction: string | null = null;
  let currentKind: 'school' | 'water' | 'other' | null = null;
  let currentTermYears: number | null = null;
  let currentMagnitude = 1;
  let currentOrder = 0;

  type PendingCandidate = {
    readonly jurisdiction: string;
    readonly kind: 'school' | 'water' | 'other';
    readonly termYears: number | null;
    readonly magnitude: number;
    readonly name: string;
    readonly locator: string;
    readonly printedOrder: number;
  };
  const pending: PendingCandidate[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    if (!inNonElectionSection) {
      if (MO_NON_ELECTION_SECTION_RE.test(line)) {
        inNonElectionSection = true;
      }
      continue;
    }

    // Detect district heading inside the Non-Election section
    if (MO_WENTZVILLE_RE.test(line) || /\bschool\s+district\b/iu.test(line)) {
      currentJurisdiction = line
        .replace(/\s*\([^)]*\)\s*/gu, ' ')
        .replace(/\s*[-–—:]\s*.*$/u, '')
        .trim();
      if (MO_WENTZVILLE_RE.test(line)) {
        currentJurisdiction = 'Wentzville R-IV School District';
      }
      currentKind = 'school';
      currentTermYears = parseMoTermYears(line);
      const voteFor = /\b(?:vote\s+for|elect|seats?|openings?)\s*:?\s*(\d+)\b/iu.exec(line);
      currentMagnitude = voteFor?.[1] !== undefined ? Number(voteFor[1]) : 3;
      currentOrder = 0;
      continue;
    }

    if (MO_PWSD_WATER_RE.test(line)) {
      currentJurisdiction = line
        .replace(/\s*\([^)]*\)\s*/gu, ' ')
        .replace(/\s*[-–—:]\s*.*$/u, '')
        .trim();
      currentKind = 'water';
      currentTermYears = parseMoTermYears(line);
      const voteFor = /\b(?:vote\s+for|elect|seats?|openings?)\s*:?\s*(\d+)\b/iu.exec(line);
      currentMagnitude = voteFor?.[1] !== undefined ? Number(voteFor[1]) : 1;
      currentOrder = 0;
      continue;
    }

    if (currentJurisdiction === null || currentKind === null) continue;

    // Sub-header specifying term or role only (e.g. "Board Member - 3 Year Term (Vote for 3)")
    if (/^(?:board\s+(?:of\s+education|member|of\s+directors)|director|trustee)\b/iu.test(line)) {
      const years = parseMoTermYears(line);
      if (years !== null) currentTermYears = years;
      const voteFor = /\b(?:vote\s+for|elect|seats?|openings?)\s*:?\s*(\d+)\b/iu.exec(line);
      if (voteFor?.[1] !== undefined) currentMagnitude = Number(voteFor[1]);
      continue;
    }

    if (isExcludedFilerStatus(line)) continue;
    if (containsPii(line)) {
      strippedPiiCount += 1;
      continue;
    }

    const cleanedName = words(
      line
        .replace(/^\d+[.)]\s*/u, '')
        .replace(/\s*[-–—|]\s*(?:3|three|2|two|1|one)[-\s]?year(?:\s+term)?.*$/iu, '')
        .replace(/\s*\((?:incumbent|non-?election|unopposed|3[-\s]?year(?:\s+term)?)\)\s*$/iu, ''),
    );
    const parsedHolder = holderName(cleanedName);
    if (parsedHolder === null) continue;

    currentOrder += 1;
    pending.push({
      jurisdiction: currentJurisdiction,
      kind: currentKind,
      termYears: parseMoTermYears(line) ?? currentTermYears,
      magnitude: currentMagnitude,
      name: parsedHolder.full,
      locator: `p${String(page)} L${String(i + 1)}`,
      printedOrder: currentOrder,
    });
  }

  const winners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  const boundSchoolPositions: MoStCharlesBoundSchoolRow[] = [];
  const blockedRows: MoBlockedNonElectionRow[] = [];

  for (const item of pending) {
    // Hard-block PWSD / water rows under CR-33 / DN-87 owner-only & subdistrict hold
    if (item.kind === 'water') {
      blockedRows.push({
        jurisdiction: item.jurisdiction,
        officeTitle: `${item.jurisdiction} Board of Directors`,
        candidateName: item.name,
        locator: item.locator,
        printedOrder: item.printedOrder,
        termYears: item.termYears,
        blockReason: 'electorate_and_subdistrict_unresolved_owner_hold',
        detail:
          'Public Water Supply District non-election row blocked: electorate and subdistrict unresolved (owner-only hold).',
      });
      rejected.push({
        contestKey: normalizeContestKey(item.jurisdiction),
        officeTitle: `${item.jurisdiction} Board of Directors`,
        reason: 'policy_blocked_on_ballot',
        detail:
          'Water district non-election row blocked pending electorate and subdistrict verification.',
      });
      continue;
    }

    // RSMo § 115.124 withdrawal guard: if initial qualified count exceeded open seats, a later
    // withdrawal cannot qualify the race for non-election cancellation.
    const distKey = normalizeContestKey(item.jurisdiction);
    const initialCount =
      opts.initialQualifiedCountsByDistrict?.[item.jurisdiction] ??
      opts.initialQualifiedCountsByDistrict?.[distKey];
    if (initialCount !== undefined && initialCount > item.magnitude) {
      blockedRows.push({
        jurisdiction: item.jurisdiction,
        officeTitle: `${item.jurisdiction} Board of Education`,
        candidateName: item.name,
        locator: item.locator,
        printedOrder: item.printedOrder,
        termYears: item.termYears,
        blockReason: 'rsmo_115_124_post_withdrawal_ineligible',
        detail: `RSMo 115.124 bars non-election after ${String(initialCount)} initial filers exceeded ${String(item.magnitude)} open seats.`,
      });
      rejected.push({
        contestKey: distKey,
        officeTitle: `${item.jurisdiction} Board of Education`,
        reason: 'contested_exceeds_magnitude',
        detail: `Initial filer count (${String(initialCount)}) exceeded magnitude (${String(item.magnitude)}); later withdrawal cannot trigger RSMo 115.124.`,
      });
      continue;
    }

    const isWentzville = MO_WENTZVILLE_RE.test(item.jurisdiction);
    const targetSlug = isWentzville
      ? 'mo-wentzville-r-iv-school-district-board-of-education'
      : `mo-${distKey.replace(/\s+/gu, '-')}-board-of-education`;
    const unitKey = isWentzville ? 'census:203375' : 'unknown';

    const record = buildWinnerRecord({
      path: 'cancellation_notice',
      state: 'MO',
      county: 'St. Charles County',
      jurisdiction: item.jurisdiction,
      officeTitle: `${item.jurisdiction} Board of Education`,
      seat: null,
      electionDate,
      candidateName: item.name,
      party: null,
      magnitude: item.magnitude,
      termYears: item.termYears,
      districtCategory: 'school',
      statusFlag: 'Non-Election - Filing Stage (Verify Final Notice & Qualification)',
      sourceFormat: 'mo-st-charles-non-election',
      statutoryBasis,
      sourceUrl: opts.sourceUrl,
    });
    if (record !== null) {
      winners.push(record);
      boundSchoolPositions.push({
        ...record,
        targetSlug,
        unitKey,
        locator: item.locator,
        printedOrder: item.printedOrder,
        permanentSeatNumber: null,
        verificationPending: ['final_notice_by_april_1', 'oath_and_seating', 'organizing_meeting'],
      });
    }
  }

  return {
    winners,
    vacancies,
    rejected,
    strippedPiiCount,
    boundSchoolPositions,
    blockedRows,
  };
}

export type MoCallawayOcrPageInput = {
  readonly physicalPage: number;
  readonly logicalReportPage: number;
  readonly side: 'left' | 'right';
  readonly contestTitle: string;
  readonly termYears: number | null;
  readonly magnitude: number | null;
  readonly candidateNames: readonly string[];
};

export type MoCallawayOcrDeduplicatedContest = {
  readonly contestKey: string;
  readonly electionDate: string | null;
  readonly logicalReportPage: number;
  readonly side: 'left' | 'right';
  readonly contestTitle: string;
  readonly termYears: number | null;
  readonly magnitude: number | null;
  readonly candidates: readonly string[];
  readonly duplicatePhysicalPagesSkipped: readonly number[];
  readonly needsVisualReview: boolean;
  /** County subtotal slice only: never establishes multi-county vacancies or winners. */
  readonly countySliceOnly: true;
  readonly promotableToWinner: false;
  readonly createsPermanentExtraBoardSeats: false;
};

const EVENT_HEADING_DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu;

const MO_MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

/**
 * Offline historical OCR deduplication control for Callaway County two-column scans (`CR-96`):
 * - Parses election date ONLY from the clerk event heading/link text (ignoring printer filename
 *   timestamps like `BP-70C31_20250411_152941.pdf` and upload path folders like `/2025/03/`).
 * - Deduplicates repeated physical pages (e.g. 2025 physical pages 1–2 recurring as pages 3–4)
 *   by `(logicalReportPage, side, normalizedContestTitle, termYears)` so repeated names are read once.
 * - Preserves separate full vs partial term contests (e.g. South Callaway FPD 6-year vs 2-year;
 *   Fulton 58 School Board 3-year vs 1-year) without creating extra permanent board seats.
 * - Flags empty OCR blocks as `needsVisualReview: true` (never zero filers) and keeps every row
 *   `countySliceOnly: true`, `promotableToWinner: false`.
 */
export function deduplicateMoCallawayHistoricalOcr(input: {
  readonly eventHeadingText: string;
  readonly filename: string;
  readonly blocks: readonly MoCallawayOcrPageInput[];
}): {
  readonly electionDate: string | null;
  readonly ignoredPrinterTimestamp: boolean;
  readonly contests: readonly MoCallawayOcrDeduplicatedContest[];
  readonly skippedDuplicateBlockCount: number;
  readonly emptyBlocksNeedingVisualReview: number;
} {
  const headingMatch = EVENT_HEADING_DATE_RE.exec(input.eventHeadingText);
  let electionDate: string | null = null;
  if (
    headingMatch?.[1] !== undefined &&
    headingMatch[2] !== undefined &&
    headingMatch[3] !== undefined
  ) {
    const mm = MO_MONTHS[headingMatch[1].toLowerCase()];
    if (mm !== undefined) {
      electionDate = `${headingMatch[3]}-${mm}-${headingMatch[2].padStart(2, '0')}`;
    }
  }
  const ignoredPrinterTimestamp = /\d{8}_\d{6}/u.test(input.filename);

  const byKey = new Map<
    string,
    {
      readonly block: MoCallawayOcrPageInput;
      readonly candidates: string[];
      readonly skippedPages: number[];
    }
  >();

  let skippedDuplicateBlockCount = 0;

  for (const block of input.blocks) {
    const normTitle = normalizeContestKey(block.contestTitle);
    const key = `${String(block.logicalReportPage)}|${block.side}|${normTitle}|${String(block.termYears ?? '')}`;
    const existing = byKey.get(key);
    if (existing !== undefined) {
      skippedDuplicateBlockCount += 1;
      existing.skippedPages.push(block.physicalPage);
      continue;
    }

    const cleanNames: string[] = [];
    const seenNames = new Set<string>();
    for (const rawName of block.candidateNames) {
      const cleaned = cleanCandidateName(rawName);
      if (cleaned === null) continue;
      const lower = cleaned.toLowerCase();
      if (seenNames.has(lower)) continue;
      seenNames.add(lower);
      cleanNames.push(cleaned);
    }

    byKey.set(key, {
      block,
      candidates: cleanNames,
      skippedPages: [],
    });
  }

  const contests: MoCallawayOcrDeduplicatedContest[] = [];
  let emptyBlocksNeedingVisualReview = 0;

  for (const [contestKey, entry] of byKey) {
    const needsVisualReview = entry.candidates.length === 0;
    if (needsVisualReview) emptyBlocksNeedingVisualReview += 1;
    contests.push({
      contestKey,
      electionDate,
      logicalReportPage: entry.block.logicalReportPage,
      side: entry.block.side,
      contestTitle: words(entry.block.contestTitle),
      termYears: entry.block.termYears,
      magnitude: entry.block.magnitude,
      candidates: entry.candidates,
      duplicatePhysicalPagesSkipped: entry.skippedPages,
      needsVisualReview,
      countySliceOnly: true,
      promotableToWinner: false,
      createsPermanentExtraBoardSeats: false,
    });
  }

  return {
    electionDate,
    ignoredPrinterTimestamp,
    contests,
    skippedDuplicateBlockCount,
    emptyBlocksNeedingVisualReview,
  };
}
