// Washington sitting local elected officials from the Washington State Public Disclosure
// Commission's Financial Affairs Disclosures dataset (`data.wa.gov`, dataset `ehbc-shxw`, vetted
// Public Domain in `data/sources.yaml` as `wa-pdc-f1`) joined with local election winners and
// candidate name records from the Campaign Finance Summary dataset (`3h9x-7bvm`, `wa-pdc-summary`).
//
// Strict incumbent-only and zero-PII safeguards:
// 1. NEVER requests `candidacies`, `json`, `certification_name`, `certification_email`,
//    `certification_phone`, `certification`, `history`, or any committee/candidate/treasurer
//    address, phone, email, or treasurer contact column on either dataset.
// 2. Drops `address`, `city`, `state`, and `postcode` inside F-1 `offices` and ignores all contact
//    columns in `3h9x-7bvm` at parse; every output row passes `cleanRows` (`looksPersonal`).
// 3. Restricts F-1 rows to the active annual reporting window (checking BOTH `receipt_date` AND
//    `period_end`) and `3h9x-7bvm` winners to active statutory terms (`termStart <= readOn <= termEnd`,
//    covering 4-year local seats and 6-year fire, port, PUD, hospital, water/sewer, park and
//    cemetery boards).
// 4. Deduplicates F-1 by `person_id` keeping ONLY the latest filing, records exit filings with
//    past `end_date` or expired `appointed_until`, and never seats a resigned winner or overrides
//    a newer active F-1 incumbent with an older election winner.
// 5. Normalizes surname-first disclosure names ONLY when proven by the campaign register (joined
//    by exact `person_id`) or an explicit non-suffix comma, and records old-to-new person key
//    transitions so renamed people keep a single identity.
// 6. Normalizes position spellings canonically (`Position 1`, `Pos. 01`, `1`, `Seat 1`, etc.) so
//    the same seat is never emitted twice under two spellings, and resolves single-seat conflicts
//    conservatively.
import { displayPersonName, nameKey, parseName, rosterPersonKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_PDC_SUMMARY_SOURCE_PAGE,
  parseWaPdcSummaryLocalCandidates,
  waPdcSummaryLocalCandidatesUrl,
  waPdcSummaryWinnerStatus,
} from '../states/wa-pdc.ts';
import type { WaPdcSummaryCandidate } from '../states/wa-pdc.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  PersonKeyChange,
} from './types.ts';

export const WA_PDC_F1_DATASET = 'ehbc-shxw';
export const WA_PDC_F1_RESOURCE_URL = `https://data.wa.gov/resource/${WA_PDC_F1_DATASET}.json`;
export const WA_PDC_F1_SOURCE_PAGE = `https://data.wa.gov/d/${WA_PDC_F1_DATASET}`;
export const WA_PDC_PAGE_ROWS = 10_000;

export const WA_PDC_OFFICIALS: DirectorySource = {
  key: 'wa-pdc-officials',
  state: 'WA',
  name: 'Washington PDC Financial Affairs Disclosures & Local Winners (Sitting Local Elected Officials)',
  publisher: 'Washington State Public Disclosure Commission',
  url: WA_PDC_F1_RESOURCE_URL,
  hosts: ['data.wa.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: WA_PDC_F1_SOURCE_PAGE,
    sentence: 'The dataset licence in the portal catalog metadata is Public Domain.',
    readOn: '2026-12-21',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'electionYears',
    'asOf',
  ],
  notes:
    'Sitting local elected officeholders from WA PDC F-1 disclosures joined with in-term local general-election winners from the campaign summary dataset (3h9x-7bvm); candidacies, financial schedules, addresses, phones, emails and treasurer contacts are never requested or retained.',
};

const SELECT_COLUMNS = [
  'id',
  'person_id',
  'name',
  'receipt_date',
  'period_start',
  'period_end',
  'url',
  'offices',
] as const;

const MAX_PAGE_BYTES = 40_000_000;
const MAX_PAGES = 20;
const STATEMENT_HOST = 'my.pdc.wa.gov';

type LocalOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly singleSeat: boolean;
  readonly termYears: number | null;
  /** Minimum statutory term length when exact term varies by district kind or size (4 or 6 years). */
  readonly minTermYears?: number;
  readonly allowedKinds: readonly DirectoryUnitKind[];
};

/**
 * Countywide Washington port districts in counties with population >= 100,000, whose commissioners
 * serve mandatory four-year terms under RCW 53.12.172(1) (King, Pierce, Thurston, Whatcom).
 * Other WA port districts may hold either four- or six-year terms under RCW 53.12.172 / 53.12.175.
 */
const WA_COUNTYWIDE_LARGE_PORTS: ReadonlySet<string> = new Set([
  'port of seattle',
  'port of tacoma',
  'port of olympia',
  'port of bellingham',
]);

const WA_METROPOLITAN_PARK_RE = /\bmetro(?:politan)?\s+parks?\b/iu;
const WA_PARK_AND_RECREATION_RE =
  /\bparks?\s*(?:&|and)\s*rec(?:reation)?\b|\bpark\s+rec\b|\bprd\b/iu;

/**
 * Resolves the statutory term length for a Washington PDC local office and jurisdiction:
 * - Countywide ports with population >= 100,000 (RCW 53.12.172): 4 years; other/unknown ports: null.
 * - Metropolitan park districts (RCW 35.61.050): 6 years; park & recreation districts (RCW 36.69.090):
 *   4 years; unknown park district kind: null.
 * - All other listed offices: the fixed statutory term from `WA_LOCAL_ELECTED_OFFICES`.
 */
export function waPdcTermYears(rawOffice: string, rawJurisdiction: string): number | null {
  const officeKey = words(rawOffice).toUpperCase();
  const spec = WA_LOCAL_ELECTED_OFFICES[officeKey];
  if (spec === undefined) return null;
  const jurisdiction = words(rawJurisdiction)
    .replace(/\s*\*+$/u, '')
    .trim();

  if (officeKey === 'PORT COMMISSIONER') {
    const normalized = jurisdiction.toLowerCase();
    return WA_COUNTYWIDE_LARGE_PORTS.has(normalized) ? 4 : null;
  }

  if (officeKey === 'PARK & RECREATION COMMISSIONER') {
    if (WA_METROPOLITAN_PARK_RE.test(jurisdiction)) return 6;
    if (WA_PARK_AND_RECREATION_RE.test(jurisdiction)) return 4;
    return null;
  }

  return spec.termYears;
}

/**
 * Explicit allowlist of Washington local elected offices in WA PDC F-1 `offices` and `3h9x-7bvm`.
 * Non-elected roles (`PROFESSIONAL STAFF`, `STATE BOARD/COMMISSION MEMBER`, `REGENT/TRUSTEE`,
 * `CHARTER SCHOOL DIRECTOR`, `COLLEGE/UNIVERSITY PRESIDENT`, `COUNTY CHARTER REVIEW COMMISSIONER`,
 * state executive/legislative and judicial entries) are intentionally excluded.
 */
export const WA_LOCAL_ELECTED_OFFICES: Readonly<Record<string, LocalOfficeSpec>> = Object.freeze({
  MAYOR: {
    officeTitle: 'Mayor',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['city', 'town'],
  },
  'CITY COUNCIL MEMBER': {
    officeTitle: 'City Council Member',
    bodyName: 'City Council',
    singleSeat: false,
    termYears: 4,
    allowedKinds: ['city', 'town'],
  },
  'TOWN COUNCIL MEMBER': {
    officeTitle: 'Town Council Member',
    bodyName: 'Town Council',
    singleSeat: false,
    termYears: 4,
    allowedKinds: ['town', 'city'],
  },
  'COUNTY COMMISSIONER': {
    officeTitle: 'County Commissioner',
    bodyName: 'Board of County Commissioners',
    singleSeat: false,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY COUNCIL MEMBER': {
    officeTitle: 'County Council Member',
    bodyName: 'County Council',
    singleSeat: false,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY EXECUTIVE': {
    officeTitle: 'County Executive',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY ASSESSOR': {
    officeTitle: 'County Assessor',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY ASSESSOR-TREASURER': {
    officeTitle: 'County Assessor-Treasurer',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY AUDITOR': {
    officeTitle: 'County Auditor',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY CLERK': {
    officeTitle: 'County Clerk',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY CORONER': {
    officeTitle: 'County Coroner',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY PROSECUTOR': {
    officeTitle: 'County Prosecutor',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY SHERIFF': {
    officeTitle: 'County Sheriff',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'COUNTY TREASURER': {
    officeTitle: 'County Treasurer',
    bodyName: null,
    singleSeat: true,
    termYears: 4,
    allowedKinds: ['county'],
  },
  'SCHOOL DIRECTOR': {
    officeTitle: 'School Director',
    bodyName: 'School Board',
    singleSeat: false,
    termYears: 4,
    allowedKinds: ['school_district'],
  },
  'FIRE COMMISSIONER': {
    officeTitle: 'Fire Commissioner',
    bodyName: 'Board of Fire Commissioners',
    singleSeat: false,
    termYears: 6,
    allowedKinds: ['special_district'],
  },
  'PORT COMMISSIONER': {
    officeTitle: 'Port Commissioner',
    bodyName: 'Port Commission',
    singleSeat: false,
    termYears: null,
    minTermYears: 4,
    allowedKinds: ['special_district'],
  },
  'PUBLIC UTILITY COMMISSIONER': {
    officeTitle: 'Public Utility Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    termYears: 6,
    allowedKinds: ['special_district'],
  },
  'HOSPITAL COMMISSIONER': {
    officeTitle: 'Hospital Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    termYears: 6,
    allowedKinds: ['special_district'],
  },
  'WATER & SEWER COMMISSIONER': {
    officeTitle: 'Water & Sewer Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    termYears: 6,
    allowedKinds: ['special_district'],
  },
  'PARK & RECREATION COMMISSIONER': {
    officeTitle: 'Park & Recreation Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    termYears: null,
    minTermYears: 4,
    allowedKinds: ['special_district'],
  },
  'CEMETERY COMMISSIONER': {
    officeTitle: 'Cemetery Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    termYears: 6,
    allowedKinds: ['special_district'],
  },
  'LIBRARY TRUSTEE': {
    officeTitle: 'Library Trustee',
    bodyName: 'Board of Trustees',
    singleSeat: false,
    termYears: null,
    allowedKinds: ['special_district'],
  },
});

const UrlFieldSchema = z.union([z.string(), z.object({ url: z.string() })]).nullish();

const F1RowSchema = z.object({
  id: z.string().regex(/^\d{1,20}$/u),
  person_id: z.union([z.string(), z.number()]).optional(),
  name: z.string().optional(),
  receipt_date: z.string().optional(),
  period_start: z.string().optional(),
  period_end: z.string().optional(),
  url: UrlFieldSchema,
  offices: z.string().optional(),
});

// Only non-PII office fields are parsed; `address`, `city`, `state`, `postcode` are ignored.
const OfficeEntrySchema = z.object({
  office: z.string().optional(),
  jurisdiction: z.string().optional(),
  position: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  appointed_until: z.string().optional(),
});

/** Valid ISO calendar date (`YYYY-MM-DD`) from a Socrata floating timestamp or date string; null otherwise. */
export function parseIsoDate(value: string | undefined): string | null {
  const text = (value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/u.exec(text);
  if (match === null) return null;
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  if (iso < '1900-01-01' || iso > '2100-12-31') return null;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * The active annual F-1 filing window for `today`. Washington annual F-1 reports are due April 15
 * covering the prior calendar year (RCW 42.17A.700):
 * - On or after April 16 of year Y: require `receipt_date >= Y-01-01` and `period_end >= (Y-1)-12-31`.
 * - Before April 16 of year Y: require `receipt_date >= (Y-1)-01-01` and `period_end >= (Y-2)-12-31`.
 */
export function waPdcFilingWindow(today: string): {
  readonly minReceiptDate: string;
  readonly minPeriodEnd: string;
} {
  const year = Number(today.slice(0, 4));
  const afterDeadline = today.slice(5, 10) >= '04-16';
  const receiptYear = afterDeadline ? year : year - 1;
  const periodYear = afterDeadline ? year - 1 : year - 2;
  return {
    minReceiptDate: `${String(receiptYear)}-01-01`,
    minPeriodEnd: `${String(periodYear)}-12-31`,
  };
}

/** Builds a SoQL page URL for sitting F-1 filings, selecting only non-PII public fields. */
export function waPdcOfficialsUrl(today: string, offset: number): string {
  const { minReceiptDate, minPeriodEnd } = waPdcFilingWindow(today);
  const where = `offices != '[]' AND receipt_date >= '${minReceiptDate}T00:00:00.000' AND period_end >= '${minPeriodEnd}T00:00:00.000'`;
  const params = [
    `$select=${encodeURIComponent(SELECT_COLUMNS.join(','))}`,
    `$where=${encodeURIComponent(where)}`,
    `$order=${encodeURIComponent(':id')}`,
    `$limit=${String(WA_PDC_PAGE_ROWS)}`,
    `$offset=${String(offset)}`,
  ];
  return `${WA_PDC_F1_RESOURCE_URL}?${params.join('&')}`;
}

function statementUrlOf(
  field: z.infer<typeof UrlFieldSchema>,
  fallback = WA_PDC_F1_SOURCE_PAGE,
): string {
  const raw = typeof field === 'string' ? field : field?.url;
  if (raw === undefined) return fallback;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === STATEMENT_HOST
      ? parsed.href
      : fallback;
  } catch {
    return fallback;
  }
}

function titleCasePlace(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/u)
    .map((word, idx) => {
      const upper = word.toUpperCase();
      if (idx > 0 && (upper === 'OF' || upper === 'AND' || upper === 'THE' || upper === 'FOR')) {
        return word;
      }
      if (upper === 'SD' || upper === 'PUD') return upper;
      return word.replace(/(?:^|[-/'])([a-z])/gu, (m) => m.toUpperCase());
    })
    .join(' ');
}

/** Parses a WA PDC `jurisdiction` string into a normalized `(name, kind)` pair, stripping multi-county `*`. */
export function parseWaJurisdiction(
  raw: string,
  allowedKinds: readonly DirectoryUnitKind[],
): { readonly name: string; readonly kind: DirectoryUnitKind } | null {
  const cleaned = words(raw)
    .replace(/\s*\*+$/u, '')
    .trim();
  if (cleaned === '') return null;

  const cityMatch = /^CITY\s+OF\s+(.+)$/iu.exec(cleaned);
  if (cityMatch !== null && allowedKinds.includes('city')) {
    return { name: titleCasePlace(cityMatch[1] ?? ''), kind: 'city' };
  }
  const townMatch = /^TOWN\s+OF\s+(.+)$/iu.exec(cleaned);
  if (townMatch !== null && allowedKinds.includes('town')) {
    return { name: titleCasePlace(townMatch[1] ?? ''), kind: 'town' };
  }
  const countyMatch = /^(.+?)\s+(?:COUNTY|CO\.?)$/iu.exec(cleaned);
  if (countyMatch !== null && allowedKinds.includes('county')) {
    const countyName = words(countyMatch[1] ?? '');
    if (countyName !== '' && !/\b(?:HOSP|FIRE|WATER|SEWER|PORT|PARK|PUD|SD)\b/iu.test(countyName)) {
      return { name: titleCasePlace(countyName), kind: 'county' };
    }
  }
  if (
    allowedKinds.includes('school_district') &&
    /\b(?:SD|SCHOOL\s+DIST|PUBLIC\s+SCHOOLS?|SCHOOLS?)\b/iu.test(cleaned)
  ) {
    return { name: titleCasePlace(cleaned), kind: 'school_district' };
  }
  if (allowedKinds.includes('special_district')) {
    return { name: titleCasePlace(cleaned), kind: 'special_district' };
  }
  return null;
}

const WA_COUNTY_ROW_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'County Assessor': 'Assessor',
  'County Assessor-Treasurer': 'Assessor-Treasurer',
  'County Auditor': 'Auditor',
  'County Clerk': 'Clerk',
  'County Coroner': 'Coroner',
  'County Prosecutor': 'Prosecuting Attorney',
  'County Sheriff': 'Sheriff',
  'County Treasurer': 'Treasurer',
});

/** Maps a Washington PDC county row-officer entry to its canonical county office title. */
export function waPdcRowOfficeTitle(unitName: string, officeTitle: string): string | null {
  const suffix = WA_COUNTY_ROW_TITLES[officeTitle];
  if (suffix === undefined) return null;
  const trimmed = words(unitName);
  if (trimmed === '') return null;
  const county = /\s+County$/iu.test(trimmed) ? trimmed : `${trimmed} County`;
  return `${county} ${suffix}`;
}

const SEAT_KIND_MAP: Readonly<Record<string, string>> = Object.freeze({
  position: 'Position',
  pos: 'Position',
  district: 'District',
  dist: 'District',
  subdistrict: 'District',
  'sub-district': 'District',
  ward: 'Ward',
  seat: 'Seat',
  place: 'Place',
  division: 'Division',
  zone: 'Zone',
  post: 'Post',
});

const COMPOUND_SEAT_PATTERN =
  /\b(Sub-?District|District|Dist\.?|Ward)\s*(?:No\.?\s*|Number\s*|#\s*)?0*([1-9]\d{0,2}[A-Z]?)\s*,?\s*(?:Position|Pos\.?|Seat)\s*(?:No\.?\s*|Number\s*|#\s*)?0*([1-9]\d{0,2}[A-Z]?|[A-Z])\b/iu;
const AT_LARGE_ID_PATTERN =
  /\bat[-\s]?large\b(?:\s+(?:position|pos\.?|seat))?\s*(?:no\.?\s*|#\s*)?(?:0*([1-9]\d{0,2}[A-Z]?)(?!\s*-?\s*year\b)|([A-Z])\b)/iu;
const SEAT_PATTERN =
  /\b(Position|Pos\.?|Sub-?District|District|Dist\.?|Ward|Seat|Place|Division|Zone|Post)\s*(?:No\.?\s*|Number\s*|#\s*)?(\d{1,3}[A-Z]?|[A-Z])\b/iu;
const ROLE_NUMBER_SEAT =
  /^(?:(?:City|Town|County|Fire|Port|Hospital|Water(?:\s*(?:&|and)\s*Sewer)?|Sewer|Park(?:\s*(?:&|and)\s*Recreation)?|Cemetery|School|Public\s+Utility)\s+){0,2}(?:Commissioner|Council\s*Member|Councilmember|Director|Supervisor|Trustee)\s*(?:No\.?\s*|#\s*)?0*([1-9]\d{0,2}[A-Z]?)$/iu;
const BARE_NUMBER_SEAT = /^0*([1-9]\d{0,2})$/u;

function normalizeSeatId(raw: string): string | null {
  const upper = raw.toUpperCase();
  const id = /^\d+[A-Z]?$/u.test(upper) ? upper.replace(/^0+(?=\d)/u, '') : upper;
  return id === '' || id === '0' ? null : id;
}

/** Extracts a concise canonical seat label (`Position 4`, `District 2`, `At Large Position 1`) from a WA PDC `position` string. */
export function parseWaSeat(raw: string | undefined | null): string | null {
  const text = words(raw ?? '');
  if (text === '') return null;
  const compound = COMPOUND_SEAT_PATTERN.exec(text);
  if (compound !== null) {
    const rawGroup = (compound[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const groupLabel = rawGroup === 'ward' ? 'Ward' : 'District';
    const groupId = normalizeSeatId(compound[2] ?? '');
    const posId = normalizeSeatId(compound[3] ?? '');
    if (groupId !== null && posId !== null) {
      return `${groupLabel} ${groupId}, Position ${posId}`;
    }
  }
  const atLargeId = AT_LARGE_ID_PATTERN.exec(text);
  if (atLargeId !== null) {
    const id = normalizeSeatId(atLargeId[1] ?? atLargeId[2] ?? '');
    if (id !== null) return `At Large Position ${id}`;
  }
  if (/\bat[-\s]?large\b/iu.test(text)) return 'At Large';
  const match = SEAT_PATTERN.exec(text);
  if (match !== null) {
    const rawKind = (match[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const normalizedLabel = SEAT_KIND_MAP[rawKind];
    const id = normalizeSeatId(match[2] ?? '');
    if (normalizedLabel !== undefined && id !== null) {
      return `${normalizedLabel} ${id}`;
    }
  }
  const roleNum = ROLE_NUMBER_SEAT.exec(text);
  if (roleNum?.[1] !== undefined) {
    const id = normalizeSeatId(roleNum[1]);
    if (id !== null) return `Position ${id}`;
  }
  const bareNum = BARE_NUMBER_SEAT.exec(text);
  if (bareNum?.[1] !== undefined) {
    const id = normalizeSeatId(bareNum[1]);
    if (id !== null) return `Position ${id}`;
  }
  return null;
}

/**
 * Canonical deduplication key for a parsed WA seat label so equivalent spellings (`Position 1`,
 * `Pos. 01`, `1`, `Seat 1`, `Fire Commissioner 1`) map to one seat while distinct seats
 * (`Position 1` vs `At Large Position 1`, or `District 1, Position 1` vs `District 1, Position 2`)
 * remain separate.
 */
export function canonicalWaSeatKey(seat: string | null | undefined): string {
  const normalized = words(seat ?? '').toLowerCase();
  if (normalized === '') return '';
  const compound = /^(district|ward)\s+([a-z0-9]+),\s*position\s+([a-z0-9]+)$/u.exec(normalized);
  if (compound !== null) {
    return `${compound[1] ?? ''}:${compound[2] ?? ''}|position:${compound[3] ?? ''}`;
  }
  const atLarge = /^at\s+large(?:\s+position\s+([a-z0-9]+))?$/u.exec(normalized);
  if (atLarge !== null) {
    return atLarge[1] === undefined ? 'at-large' : `at-large:${atLarge[1]}`;
  }
  const single = /^(position|seat|place|post|district|ward|division|zone)\s+([a-z0-9]+)$/u.exec(
    normalized,
  );
  if (single !== null) {
    const kind = single[1] ?? '';
    const id = single[2] ?? '';
    const canonicalKind =
      kind === 'seat' || kind === 'place' || kind === 'post' ? 'position' : kind;
    return `${canonicalKind}:${id}`;
  }
  return normalized;
}

// ---------------------------------------------------------------------------------------------
// Proven name-order normalization & person-key joining

const SUFFIX_COMMA = /,\s*(?:JR|SR|II|III|IV|V|VI)\.?\s*$/iu;
const SUFFIX_TOKEN = /^(?:JR|SR|II|III|IV|V|VI)\.?$/iu;

function normWord(token: string): string {
  return token
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

function isAllCapsText(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, '');
  return letters !== '' && letters === letters.toUpperCase();
}

/** Splits off the outermost balanced trailing parenthesized group, if present. */
function splitTrailingParen(raw: string): {
  readonly legal: string;
  readonly paren: string | null;
} {
  const trimmed = words(raw);
  if (!trimmed.endsWith(')')) return { legal: trimmed, paren: null };
  let depth = 0;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const ch = trimmed[i];
    if (ch === ')') depth += 1;
    else if (ch === '(') {
      depth -= 1;
      if (depth === 0) {
        const legal = words(trimmed.slice(0, i));
        const paren = words(trimmed.slice(i + 1, -1));
        if (legal === '' || paren === '') return { legal: trimmed, paren: null };
        return { legal, paren };
      }
    }
  }
  return { legal: trimmed, paren: null };
}

function stripNicknames(text: string): string {
  let out = text;
  let prev = '';
  while (out !== prev) {
    prev = out;
    out = out
      .replace(/\([^()]*\)/gu, ' ')
      .replace(/["“][^"”]*["”]/gu, ' ')
      .replace(/(?<=^|\s)['‘][^'’]*['’](?=\s|$)/gu, ' ');
  }
  return words(out);
}

/**
 * Extracts a multi-word ballot name (`First Last`) from the trailing parenthesized group of a
 * WA PDC `3h9x-7bvm` `filer_name`, stripping nested parenthesized or quoted nicknames.
 * Returns null for single-word nicknames, legacy ALL-CAPS reversed sort keys like `(PAULSEN ERIK)`,
 * or when no trailing ballot name exists.
 */
export function extractBallotName(filerName: string): string | null {
  const { paren } = splitTrailingParen(filerName);
  if (paren === null) return null;
  const cleaned = stripNicknames(paren);
  if (isAllCapsText(cleaned)) return null;
  const tokens = cleaned === '' ? [] : cleaned.split(' ');
  return tokens.length >= 2 ? cleaned : null;
}

function splitCoreAndSuffix(tokens: readonly string[]): {
  readonly core: string[];
  readonly suffixes: string[];
} {
  const core: string[] = [];
  const suffixes: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? '';
    if (SUFFIX_TOKEN.test(token) && tokens.length >= 3) {
      suffixes.push(token);
    } else {
      core.push(token);
    }
  }
  return { core, suffixes };
}

function tokensEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = normWord(a[i] ?? '');
    const right = normWord(b[i] ?? '');
    if (left === '' || left !== right) return false;
  }
  return true;
}

function surnameProofFromRegister(
  core: readonly string[],
  registerName: string,
): { readonly kind: 'reversed'; readonly surnameLen: number } | { readonly kind: 'normal' } | null {
  // Proof 1: trailing parenthesized ballot name `(First [Middle] Last [Suffix])`.
  const ballot = extractBallotName(registerName);
  if (ballot !== null) {
    const ballotCore = splitCoreAndSuffix(ballot.split(' ')).core;
    if (ballotCore.length >= 2) {
      const maxK = Math.min(ballotCore.length - 1, core.length - 1);
      for (let k = maxK; k >= 1; k -= 1) {
        const ballotSurname = ballotCore.slice(-k);
        const leadingMatch = tokensEqual(core.slice(0, k), ballotSurname);
        const trailingMatch = tokensEqual(core.slice(-k), ballotSurname);
        if (leadingMatch && !trailingMatch) {
          return { kind: 'reversed', surnameLen: k };
        }
        if (trailingMatch && !leadingMatch) {
          return { kind: 'normal' };
        }
      }
    }
  }

  // Proof 2: comma-separated `SURNAME, GIVEN` legal name in the register.
  const { legal } = splitTrailingParen(registerName);
  const legalClean = stripNicknames(legal);
  if (legalClean.includes(',') && !SUFFIX_COMMA.test(legalClean)) {
    const parsed = parseName(legalClean, 'last_first');
    const surnameTokens = words(parsed.last ?? '')
      .split(' ')
      .filter(Boolean);
    if (surnameTokens.length >= 1 && surnameTokens.length < core.length) {
      const k = surnameTokens.length;
      const leadingMatch = tokensEqual(core.slice(0, k), surnameTokens);
      const trailingMatch = tokensEqual(core.slice(-k), surnameTokens);
      if (leadingMatch && !trailingMatch) {
        return { kind: 'reversed', surnameLen: k };
      }
      if (trailingMatch && !leadingMatch) {
        return { kind: 'normal' };
      }
    }
  }

  // Proof 3: plain mixed-case `First Last` in the register cross-matching first and second tokens.
  if (!legalClean.includes(',') && !isAllCapsText(legalClean)) {
    const regCore = splitCoreAndSuffix(legalClean.split(' ')).core;
    if (regCore.length >= 2 && core.length >= 2) {
      const regFirst = regCore[0] ?? '';
      const regLast = regCore.at(-1) ?? '';
      if (
        tokensEqual([core[0] ?? ''], [regLast]) &&
        tokensEqual([core[1] ?? ''], [regFirst]) &&
        !tokensEqual([core.at(-1) ?? ''], [regLast]) &&
        normWord(regFirst) !== normWord(regLast)
      ) {
        return { kind: 'reversed', surnameLen: 1 };
      }
    }
  }
  return null;
}

function formatNameCase(name: string): string {
  if (isAllCapsText(name)) return displayPersonName(name);
  return name
    .split(' ')
    .map((token) => {
      const letters = token.replace(/[^\p{L}]/gu, '');
      if (letters.length < 2 || !isAllCapsText(token) || SUFFIX_TOKEN.test(token)) {
        return token;
      }
      return displayPersonName(token);
    })
    .join(' ');
}

function nameKeyOfFirstLast(name: string): string | null {
  const parts = parseName(name, 'first_last');
  return nameKey(parts.first, parts.last);
}

/** Normalized WA PDC person name along with whether order changed and the old/new name keys. */
export type NormalizedWaPdcName = {
  readonly name: string;
  readonly turned: boolean;
  readonly oldNameKey: string | null;
  readonly newNameKey: string | null;
};

/**
 * Normalizes a WA PDC disclosure or campaign-register name into `First [Middle] Last [Suffix]`
 * order. Explicit non-suffix `LAST, FIRST` commas are always reordered; comma-less surname-first
 * names (`PARSHLEY DOROTHY E`) are reordered ONLY when proven by the campaign register (ballot
 * name in parentheses, comma legal name, or bidirectional mixed-case cross-match). Ambiguous or
 * conflicting proofs are never turned.
 */
export function normalizeWaPdcName(
  rawName: string,
  registerNames: readonly string[] = [],
): NormalizedWaPdcName {
  const trimmed = words(rawName);
  if (trimmed === '') {
    return { name: '', turned: false, oldNameKey: null, newNameKey: null };
  }
  const { legal, paren } = splitTrailingParen(trimmed);
  const oldNameKey = nameKeyOfFirstLast(legal);
  const legalNoNick = stripNicknames(legal);
  const cleanedLegal = legalNoNick === '' ? legal : legalNoNick;

  const candidateProofs = paren !== null ? [...registerNames, trimmed] : registerNames;

  // Case 1: explicit comma `LAST, FIRST [MIDDLE] [SUFFIX]` (excluding suffix commas like `, Jr.`).
  // Guard against stray typo commas inside an already First-Last name (e.g. `Paul F, Weber`)
  // when the campaign register ballot name proves the surname is already at the end.
  if (cleanedLegal.includes(',') && !SUFFIX_COMMA.test(cleanedLegal)) {
    const commaStripped = words(cleanedLegal.replace(/,/gu, ' '));
    const strippedCore = splitCoreAndSuffix(commaStripped.split(' ').filter(Boolean)).core;
    const provenAlreadyNormal =
      strippedCore.length >= 2 &&
      candidateProofs.some((regName) => {
        const ballot = extractBallotName(regName);
        if (ballot === null) return false;
        const ballotCore = splitCoreAndSuffix(ballot.split(' ')).core;
        if (ballotCore.length < 2) return false;
        const maxK = Math.min(ballotCore.length - 1, strippedCore.length - 1);
        for (let k = maxK; k >= 1; k -= 1) {
          const ballotSurname = ballotCore.slice(-k);
          if (
            tokensEqual(strippedCore.slice(-k), ballotSurname) &&
            !tokensEqual(strippedCore.slice(0, k), ballotSurname)
          ) {
            return true;
          }
        }
        return false;
      });
    if (provenAlreadyNormal) {
      const formatted = formatNameCase(commaStripped);
      return {
        name: formatted,
        turned: false,
        oldNameKey,
        newNameKey: nameKeyOfFirstLast(formatted),
      };
    }

    const parts = parseName(cleanedLegal, 'last_first');
    if (parts.first !== null && parts.last !== null) {
      const suffixPart = parts.suffix === null ? null : parts.suffix.toUpperCase();
      const reordered = words(
        [parts.first, parts.middle, parts.last, suffixPart].filter(Boolean).join(' '),
      );
      const formatted = formatNameCase(reordered);
      const newNameKey = nameKeyOfFirstLast(formatted);
      return {
        name: formatted,
        turned: true,
        oldNameKey,
        newNameKey,
      };
    }
  }

  // Case 2: comma-less surname-first name proven by campaign register names (or self ballot name).
  const tokens = cleanedLegal.split(' ').filter(Boolean);
  const { core, suffixes } = splitCoreAndSuffix(tokens);

  if (core.length >= 2 && candidateProofs.length > 0 && !cleanedLegal.includes(',')) {
    const reversedLengths = new Set<number>();
    let sawNormal = false;
    for (const regName of candidateProofs) {
      const verdict = surnameProofFromRegister(core, regName);
      if (verdict?.kind === 'reversed') reversedLengths.add(verdict.surnameLen);
      else if (verdict?.kind === 'normal') sawNormal = true;
    }
    if (!sawNormal && reversedLengths.size === 1) {
      const [surnameLen] = reversedLengths;
      if (surnameLen !== undefined && surnameLen >= 1 && surnameLen < core.length) {
        const reordered = [
          ...core.slice(surnameLen),
          ...core.slice(0, surnameLen),
          ...suffixes,
        ].join(' ');
        const formatted = formatNameCase(reordered);
        const newNameKey = nameKeyOfFirstLast(formatted);
        return {
          name: formatted,
          turned: true,
          oldNameKey,
          newNameKey,
        };
      }
    }
  }

  const unchanged = paren !== null ? formatNameCase(cleanedLegal) : trimmed;
  return {
    name: unchanged,
    turned: false,
    oldNameKey,
    newNameKey: nameKeyOfFirstLast(unchanged),
  };
}

/** Recorded name-order key transition for a person whose WA PDC name was turned to First-Last. */
export type WaPdcPersonKeyChange = PersonKeyChange;

/** Joined old-to-new roster person keys for one office slug so renamed people keep a single page. */
export type WaPdcPersonKeyJoin = WaPdcPersonKeyChange & {
  readonly oldPersonKey: string;
  readonly newPersonKey: string;
};

/** Maps WA PDC name-order transitions to their old and new `roster:<officeSlug>:<nameKey>` keys. */
export function joinWaPdcPersonKeys(
  officeSlug: string,
  changes: readonly WaPdcPersonKeyChange[],
): WaPdcPersonKeyJoin[] {
  return changes.map((change) => ({
    ...change,
    oldPersonKey: rosterPersonKey(officeSlug, change.oldNameKey),
    newPersonKey: rosterPersonKey(officeSlug, change.newNameKey),
  }));
}

// ---------------------------------------------------------------------------------------------
// Combined F-1 + 3h9x-7bvm parsing

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type CandidateClaim = {
  readonly personId: string;
  readonly nameKeys: ReadonlySet<string>;
  readonly officeKey: string;
  readonly singleSeatKey: string | null;
  readonly startDate: string | null;
  readonly filingPeriodEnd: string;
  readonly row: DirectoryRow;
};

type LatestFiling = {
  readonly id: string;
  readonly personId: string;
  readonly name: string;
  readonly receiptDate: string;
  readonly periodEnd: string;
  readonly sourceUrl: string;
  readonly officesJson: string;
};

type ResignedEntry = {
  readonly personId: string;
  readonly officeKey: string;
  readonly seatKey: string;
  readonly endedOn: string;
};

type ParsedWinner = {
  readonly id: string;
  readonly personId: string | null;
  readonly filerName: string;
  readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
  readonly spec: LocalOfficeSpec;
  readonly officeKey: string;
  readonly seat: string | null;
  readonly seatKey: string;
  readonly singleSeatKey: string | null;
  readonly electionYear: number;
  readonly electionDate: string | null;
  readonly generalElectionStatus: string;
  readonly termStart: string;
  readonly termEnd: string | null;
  readonly termYears: number | null;
  readonly sourceUrl: string;
  readonly asOf: string | null;
};

function compareFilingsDesc(a: LatestFiling, b: LatestFiling): number {
  return (
    byteOrder(b.periodEnd, a.periodEnd) ||
    byteOrder(b.receiptDate, a.receiptDate) ||
    b.id.length - a.id.length ||
    byteOrder(b.id, a.id)
  );
}

function compareWinnersDesc(a: ParsedWinner, b: ParsedWinner): number {
  return (
    b.electionYear - a.electionYear ||
    byteOrder(b.electionDate ?? '', a.electionDate ?? '') ||
    byteOrder(b.asOf ?? '', a.asOf ?? '') ||
    byteOrder(b.id, a.id)
  );
}

function officeKeyOf(kind: DirectoryUnitKind, unitName: string, officeTitle: string): string {
  return `${kind}|${unitName.toLowerCase()}|${officeTitle.toLowerCase()}`;
}

function singleSeatKeyOf(spec: LocalOfficeSpec, officeKey: string, seatKey: string): string | null {
  return spec.singleSeat || seatKey !== '' ? `${officeKey}|${seatKey}` : null;
}

const EQUIVALENT_DISTRICT_KINDS = ['district', 'ward', 'division', 'zone'] as const;

function equivalentSeatKeys(officeKey: string, seatKey: string): string[] {
  const match = /^position:([a-z0-9]+)$/u.exec(seatKey);
  if (match?.[1] === undefined) return [];
  const id = match[1];
  return EQUIVALENT_DISTRICT_KINDS.map((kind) => `${officeKey}|${kind}:${id}`);
}

function seatsEquivalent(f1SeatKey: string, summarySeatKey: string): boolean {
  if (f1SeatKey === summarySeatKey) return true;
  const f1Match = /^(district|ward|division|zone):([a-z0-9]+)$/u.exec(f1SeatKey);
  const sumMatch = /^position:([a-z0-9]+)$/u.exec(summarySeatKey);
  return f1Match !== null && sumMatch !== null && f1Match[2] === sumMatch[1];
}

function personIdString(value: string | number | undefined): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? words(value) : '';
}

function extractSummaryIndexes(
  summaryCandidates: readonly WaPdcSummaryCandidate[],
  readOn: string,
): {
  readonly registerNamesByPersonId: ReadonlyMap<string, readonly string[]>;
  readonly latestWinnerBySeat: ReadonlyMap<string, ParsedWinner>;
  readonly unseatedWinners: readonly ParsedWinner[];
  readonly winnersByPersonOffice: ReadonlyMap<string, readonly ParsedWinner[]>;
  readonly ambiguousSeatKeys: ReadonlySet<string>;
} {
  const registerNames = new Map<string, string[]>();
  const wonBySeat = new Map<string, ParsedWinner[]>();
  const unseatedByPersonOffice = new Map<string, ParsedWinner>();
  const allActiveWinners: ParsedWinner[] = [];

  for (const candidate of summaryCandidates) {
    if (candidate.personId !== null) {
      const list = registerNames.get(candidate.personId) ?? [];
      list.push(candidate.filerName);
      registerNames.set(candidate.personId, list);
    }
    if (!waPdcSummaryWinnerStatus(candidate.generalElectionStatus, candidate.committeeStatus)) {
      continue;
    }
    const spec = WA_LOCAL_ELECTED_OFFICES[words(candidate.office).toUpperCase()];
    if (spec === undefined) continue;
    const termYears = waPdcTermYears(candidate.office, candidate.jurisdiction);
    const activeWindowYears = termYears ?? spec.minTermYears ?? null;
    if (activeWindowYears === null) continue;
    const unit = parseWaJurisdiction(candidate.jurisdiction, spec.allowedKinds);
    if (unit === null) continue;

    const termStart = `${String(candidate.electionYear + 1)}-01-01`;
    const activeThrough = `${String(candidate.electionYear + activeWindowYears)}-12-31`;
    // Keep winners within their statutory term or the one-year reader floor so stage 9 decides
    // past-term holds when no successor is yet certified.
    if (termStart > readOn || isTermEndBeyondReaderFloor(activeThrough, readOn)) continue;
    const termEnd =
      termYears === null ? null : `${String(candidate.electionYear + termYears)}-12-31`;

    const seat = parseWaSeat(candidate.position);
    const seatKey = canonicalWaSeatKey(seat);
    const officeKey = officeKeyOf(unit.kind, unit.name, spec.officeTitle);
    const singleSeatKey = singleSeatKeyOf(spec, officeKey, seatKey);
    const rawAsOf = candidate.updatedAt ?? candidate.electionDate;
    const asOf = rawAsOf !== null && rawAsOf <= readOn ? rawAsOf : null;

    const winner: ParsedWinner = {
      id: candidate.id,
      personId: candidate.personId,
      filerName: candidate.filerName,
      unit,
      spec,
      officeKey,
      seat,
      seatKey,
      singleSeatKey,
      electionYear: candidate.electionYear,
      electionDate: candidate.electionDate,
      generalElectionStatus: candidate.generalElectionStatus ?? 'Won',
      termStart,
      termEnd,
      termYears,
      sourceUrl: statementUrlOf(candidate.url, WA_PDC_SUMMARY_SOURCE_PAGE),
      asOf,
    };
    allActiveWinners.push(winner);

    if (singleSeatKey !== null) {
      const list = wonBySeat.get(singleSeatKey) ?? [];
      list.push(winner);
      wonBySeat.set(singleSeatKey, list);
    } else {
      const unseatedKey = `${officeKey}|${candidate.personId ?? candidate.filerName.toLowerCase()}`;
      const existing = unseatedByPersonOffice.get(unseatedKey);
      if (existing === undefined || compareWinnersDesc(winner, existing) < 0) {
        unseatedByPersonOffice.set(unseatedKey, winner);
      }
    }
  }

  const latestWinnerBySeat = new Map<string, ParsedWinner>();
  const ambiguousSeatKeys = new Set<string>();
  for (const [seatKey, list] of wonBySeat) {
    const sorted = [...list].sort(compareWinnersDesc);
    const [top, ...rest] = sorted;
    if (top === undefined) continue;
    const sameYearOthers = rest.filter((other) => {
      if (other.electionYear !== top.electionYear) return false;
      if (top.personId !== null && other.personId !== null) {
        return other.personId !== top.personId;
      }
      return (
        normalizeWaPdcName(other.filerName).newNameKey !==
        normalizeWaPdcName(top.filerName).newNameKey
      );
    });
    if (sameYearOthers.length > 0) {
      ambiguousSeatKeys.add(seatKey);
      continue;
    }
    latestWinnerBySeat.set(seatKey, top);
  }

  // A person cannot simultaneously hold two seats on the same board: when one person won two
  // different seats of the same office in different years, keep only their newest election win.
  const newestSeatByPersonOffice = new Map<
    string,
    { readonly seatKey: string; readonly winner: ParsedWinner }
  >();
  for (const [seatKey, winner] of latestWinnerBySeat) {
    if (winner.personId === null) continue;
    const poKey = `${winner.personId}|${winner.officeKey}`;
    const existing = newestSeatByPersonOffice.get(poKey);
    if (existing === undefined) {
      newestSeatByPersonOffice.set(poKey, { seatKey, winner });
    } else if (compareWinnersDesc(winner, existing.winner) < 0) {
      latestWinnerBySeat.delete(existing.seatKey);
      newestSeatByPersonOffice.set(poKey, { seatKey, winner });
    } else {
      latestWinnerBySeat.delete(seatKey);
    }
  }

  const winnersByPersonOffice = new Map<string, ParsedWinner[]>();
  for (const winner of allActiveWinners) {
    if (winner.personId === null) continue;
    const key = `${winner.personId}|${winner.officeKey}`;
    const list = winnersByPersonOffice.get(key) ?? [];
    list.push(winner);
    winnersByPersonOffice.set(key, list);
  }
  for (const list of winnersByPersonOffice.values()) {
    list.sort(compareWinnersDesc);
  }

  return {
    registerNamesByPersonId: registerNames,
    latestWinnerBySeat,
    unseatedWinners: [...unseatedByPersonOffice.values()],
    winnersByPersonOffice,
    ambiguousSeatKeys,
  };
}

/**
 * Parses WA PDC F-1 JSON rows (optionally joined with `3h9x-7bvm` local campaign summary rows)
 * into verified sitting local elected official `DirectoryRow` entries, along with any recorded
 * name-order key changes. Returns `null` when either payload fails schema validation.
 */
export function parseWaPdcOfficials(
  json: unknown,
  source: { readonly readOn: string; readonly summaryRows?: readonly unknown[] },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly droppedConflicts: number;
  readonly keyChanges: readonly WaPdcPersonKeyChange[];
} | null {
  if (!Array.isArray(json)) return null;
  let summaryCandidates: readonly WaPdcSummaryCandidate[] = [];
  if (source.summaryRows !== undefined) {
    const parsedSummary = parseWaPdcSummaryLocalCandidates(source.summaryRows);
    if (parsedSummary === null) return null;
    summaryCandidates = parsedSummary;
  }

  const {
    registerNamesByPersonId,
    latestWinnerBySeat,
    unseatedWinners,
    winnersByPersonOffice,
    ambiguousSeatKeys,
  } = extractSummaryIndexes(summaryCandidates, source.readOn);

  const { minReceiptDate, minPeriodEnd } = waPdcFilingWindow(source.readOn);
  const latestByPerson = new Map<string, LatestFiling>();
  const resignedEntries: ResignedEntry[] = [];
  const unread: string[] = [];

  for (const item of json) {
    const parsed = F1RowSchema.safeParse(item);
    if (!parsed.success) return null;
    const raw = parsed.data;
    const personId = personIdString(raw.person_id);
    const name = words(raw.name ?? '');
    const receiptDate = parseIsoDate(raw.receipt_date);
    const periodEnd = parseIsoDate(raw.period_end);
    const officesJson = raw.offices ?? '';
    if (
      personId === '' ||
      name === '' ||
      receiptDate === null ||
      periodEnd === null ||
      officesJson.trim() === '' ||
      officesJson.trim() === '[]'
    ) {
      continue;
    }
    if (receiptDate > source.readOn) {
      continue;
    }
    // Capture explicit exit dates even on older filings so resigned winners are never re-seated.
    if (receiptDate < minReceiptDate || periodEnd < minPeriodEnd) {
      try {
        const rawOffices: unknown = JSON.parse(officesJson);
        if (Array.isArray(rawOffices)) {
          for (const entry of rawOffices) {
            const parsedEntry = OfficeEntrySchema.safeParse(entry);
            if (!parsedEntry.success) continue;
            const spec =
              WA_LOCAL_ELECTED_OFFICES[words(parsedEntry.data.office ?? '').toUpperCase()];
            if (spec === undefined) continue;
            const unit = parseWaJurisdiction(
              parsedEntry.data.jurisdiction ?? '',
              spec.allowedKinds,
            );
            if (unit === null) continue;
            const endDate = parseIsoDate(parsedEntry.data.end_date);
            if (endDate !== null && endDate < source.readOn) {
              resignedEntries.push({
                personId,
                officeKey: officeKeyOf(unit.kind, unit.name, spec.officeTitle),
                seatKey: canonicalWaSeatKey(parseWaSeat(parsedEntry.data.position)),
                endedOn: endDate,
              });
            }
          }
        }
      } catch {
        // Out-of-window malformed JSON is ignored.
      }
      continue;
    }
    const filing: LatestFiling = {
      id: raw.id,
      personId,
      name,
      receiptDate,
      periodEnd,
      sourceUrl: statementUrlOf(raw.url),
      officesJson,
    };
    const existing = latestByPerson.get(personId);
    if (existing === undefined || compareFilingsDesc(filing, existing) < 0) {
      latestByPerson.set(personId, filing);
    }
  }

  const claims: CandidateClaim[] = [];
  const seenPersonOffice = new Set<string>();
  const activeF1OfficesByPerson = new Map<
    string,
    { readonly periodEnd: string; readonly officeKeys: Set<string> }
  >();
  const keyChangesByPerson = new Map<string, WaPdcPersonKeyChange>();

  for (const filing of latestByPerson.values()) {
    const normalized = normalizeWaPdcName(
      filing.name,
      registerNamesByPersonId.get(filing.personId) ?? [],
    );
    const holder = holderName(normalized.name);
    if (holder === null) {
      unread.push(`unparsed_name:filing:${filing.id}`);
      continue;
    }
    let rawOffices: unknown;
    try {
      rawOffices = JSON.parse(filing.officesJson);
    } catch {
      unread.push(`invalid_offices_json:filing:${filing.id}`);
      continue;
    }
    if (!Array.isArray(rawOffices)) {
      unread.push(`non_array_offices:filing:${filing.id}`);
      continue;
    }

    const activeOffices = new Set<string>();
    const claimNameKeys = new Set<string>();
    if (normalized.oldNameKey !== null) claimNameKeys.add(normalized.oldNameKey);
    if (normalized.newNameKey !== null) claimNameKeys.add(normalized.newNameKey);

    for (const entry of rawOffices) {
      const parsedEntry = OfficeEntrySchema.safeParse(entry);
      if (!parsedEntry.success) continue;
      const officeData = parsedEntry.data;
      const rawOffice = words(officeData.office ?? '').toUpperCase();
      const spec = WA_LOCAL_ELECTED_OFFICES[rawOffice];
      if (spec === undefined) continue;

      const unit = parseWaJurisdiction(officeData.jurisdiction ?? '', spec.allowedKinds);
      const rawSeat = parseWaSeat(officeData.position);
      const rawSeatKey = canonicalWaSeatKey(rawSeat);
      const officeKey = unit === null ? null : officeKeyOf(unit.kind, unit.name, spec.officeTitle);

      // Strict sitting-incumbent date checks — record resignations/exits before skipping.
      const rawEnd = words(officeData.end_date ?? '');
      const endDate = rawEnd === '' ? null : parseIsoDate(rawEnd);
      if (rawEnd !== '' && (endDate === null || endDate < source.readOn)) {
        if (officeKey !== null && endDate !== null) {
          resignedEntries.push({
            personId: filing.personId,
            officeKey,
            seatKey: rawSeatKey,
            endedOn: endDate,
          });
        }
        continue;
      }

      const rawStart = words(officeData.start_date ?? '');
      const startDate = rawStart === '' ? null : parseIsoDate(rawStart);
      if (rawStart !== '' && (startDate === null || startDate > source.readOn)) continue;

      const rawAppointed = words(officeData.appointed_until ?? '');
      const appointedUntil = rawAppointed === '' ? null : parseIsoDate(rawAppointed);
      if (
        appointedUntil !== null &&
        appointedUntil > filing.periodEnd &&
        appointedUntil < source.readOn
      ) {
        if (officeKey !== null) {
          resignedEntries.push({
            personId: filing.personId,
            officeKey,
            seatKey: rawSeatKey,
            endedOn: appointedUntil,
          });
        }
        continue;
      }

      if (unit === null || officeKey === null) continue;
      activeOffices.add(officeKey);

      // Join to matching in-term campaign summary win by exact person_id to enrich election year,
      // canonical position, term length, and term end.
      const personWinners = winnersByPersonOffice.get(`${filing.personId}|${officeKey}`) ?? [];
      const distinctWinnerSeats = new Set(personWinners.map((w) => w.seatKey).filter(Boolean));
      const matchedWinner =
        rawSeatKey !== ''
          ? (personWinners.find((w) => w.seatKey === rawSeatKey) ??
            personWinners.find((w) => seatsEquivalent(rawSeatKey, w.seatKey)) ??
            null)
          : distinctWinnerSeats.size === 1 || personWinners.length === 1
            ? (personWinners[0] ?? null)
            : null;

      const seat = rawSeat ?? matchedWinner?.seat ?? null;
      const seatKey = canonicalWaSeatKey(seat);
      const dedupeKey = `${filing.personId}|${officeKey}|${seatKey}`;
      if (seenPersonOffice.has(dedupeKey)) continue;
      seenPersonOffice.add(dedupeKey);

      if (
        normalized.turned &&
        normalized.oldNameKey !== null &&
        normalized.newNameKey !== null &&
        normalized.oldNameKey !== normalized.newNameKey &&
        !keyChangesByPerson.has(filing.personId)
      ) {
        keyChangesByPerson.set(filing.personId, {
          personId: filing.personId,
          oldName: filing.name,
          newName: holder.full,
          oldNameKey: normalized.oldNameKey,
          newNameKey: normalized.newNameKey,
        });
      }

      const singleSeatKey = singleSeatKeyOf(spec, officeKey, seatKey);
      const termEnd = endDate ?? (matchedWinner !== null ? matchedWinner.termEnd : null);
      const quoteParts = [
        `F-1 #${filing.id}`,
        spec.officeTitle,
        unit.name,
        ...(seat === null ? [] : [seat]),
        holder.full,
        `period_end ${filing.periodEnd}`,
        ...(matchedWinner === null ? [] : [`elected ${String(matchedWinner.electionYear)}`]),
      ];
      const row = directoryRow({
        directory: WA_PDC_OFFICIALS.key,
        unit: { state: 'WA', name: unit.name, kind: unit.kind, county: null },
        officeTitle: spec.officeTitle,
        bodyName: spec.bodyName,
        seat,
        holder,
        termStart: startDate,
        termEnd,
        termYears: matchedWinner !== null ? matchedWinner.termYears : null,
        electionYears: matchedWinner !== null ? [matchedWinner.electionYear] : [],
        sourceUrl: filing.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: source.readOn,
        asOf: filing.receiptDate,
      });
      claims.push({
        personId: filing.personId,
        nameKeys: claimNameKeys,
        officeKey,
        singleSeatKey,
        startDate,
        filingPeriodEnd: filing.periodEnd,
        row,
      });
    }

    activeF1OfficesByPerson.set(filing.personId, {
      periodEnd: filing.periodEnd,
      officeKeys: activeOffices,
    });
  }

  // Resolve F-1 single-seat conflicts conservatively: never emit two different people for one seat.
  const bySingleSeat = new Map<string, CandidateClaim[]>();
  const keptUnseated: CandidateClaim[] = [];
  const keptBySingleSeat = new Map<string, CandidateClaim>();
  const conflictedSingleSeats = new Set<string>();
  let droppedConflicts = 0;

  for (const claim of claims) {
    if (claim.singleSeatKey === null) {
      keptUnseated.push(claim);
      continue;
    }
    const list = bySingleSeat.get(claim.singleSeatKey) ?? [];
    list.push(claim);
    bySingleSeat.set(claim.singleSeatKey, list);
  }

  for (const [seatKey, group] of bySingleSeat) {
    if (group.length === 1) {
      const [only] = group;
      if (only !== undefined) keptBySingleSeat.set(seatKey, only);
      continue;
    }
    // Unambiguous handover: one claimant started strictly after every other claimant's period_end.
    const sorted = [...group].sort((a, b) => byteOrder(b.startDate ?? '', a.startDate ?? ''));
    const [newest, ...others] = sorted;
    if (
      newest !== undefined &&
      newest.startDate !== null &&
      others.every((other) => other.filingPeriodEnd < (newest.startDate ?? ''))
    ) {
      keptBySingleSeat.set(seatKey, newest);
      droppedConflicts += others.length;
    } else {
      conflictedSingleSeats.add(seatKey);
      droppedConflicts += group.length;
    }
  }

  // Helper to check whether a campaign-summary winner resigned or left office per F-1 records.
  const winnerResignedOrLeft = (winner: ParsedWinner): boolean => {
    if (winner.personId === null) return false;
    const electionCutoff = winner.electionDate ?? `${String(winner.electionYear)}-01-01`;
    if (
      resignedEntries.some(
        (exit) =>
          exit.personId === winner.personId &&
          exit.officeKey === winner.officeKey &&
          (exit.seatKey === '' || winner.seatKey === '' || exit.seatKey === winner.seatKey) &&
          exit.endedOn >= electionCutoff,
      )
    ) {
      return true;
    }
    const f1State = activeF1OfficesByPerson.get(winner.personId);
    if (
      f1State !== undefined &&
      f1State.periodEnd >= winner.termStart &&
      !f1State.officeKeys.has(winner.officeKey)
    ) {
      return true;
    }
    return false;
  };

  const buildWinnerRow = (winner: ParsedWinner): DirectoryRow | null => {
    const regNames =
      winner.personId === null ? [] : (registerNamesByPersonId.get(winner.personId) ?? []);
    const normalized = normalizeWaPdcName(winner.filerName, regNames);
    const holder = holderName(normalized.name);
    if (holder === null) {
      unread.push(`unparsed_name:summary:${winner.id}`);
      return null;
    }
    const quoteParts = [
      `PDC ${winner.id}`,
      winner.spec.officeTitle,
      winner.unit.name,
      ...(winner.seat === null ? [] : [winner.seat]),
      holder.full,
      `elected ${String(winner.electionYear)}`,
      winner.generalElectionStatus,
    ];
    return directoryRow({
      directory: WA_PDC_OFFICIALS.key,
      unit: { state: 'WA', name: winner.unit.name, kind: winner.unit.kind, county: null },
      officeTitle: winner.spec.officeTitle,
      bodyName: winner.spec.bodyName,
      seat: winner.seat,
      holder,
      termStart: winner.termStart,
      termEnd: winner.termEnd,
      termYears: winner.termYears,
      electionYears: [winner.electionYear],
      sourceUrl: winner.sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn: source.readOn,
      asOf: winner.asOf,
    });
  };

  // Merge in-term 3h9x-7bvm winners for single-seat and seated multi-seat offices.
  const emittedRows: DirectoryRow[] = [];
  const emittedPersonOffices = new Set<string>();
  const emittedNameOffices = new Set<string>();

  // Index kept F-1 claims by `(personId, officeKey)` so a person already sitting on F-1 is never
  // emitted twice under an alternate seat spelling or a seat-switch handover.
  const f1SeatedByPersonOffice = new Map<
    string,
    { readonly seatKey: string; readonly claim: CandidateClaim }
  >();
  for (const [f1SeatKey, claim] of keptBySingleSeat) {
    f1SeatedByPersonOffice.set(`${claim.personId}|${claim.officeKey}`, {
      seatKey: f1SeatKey,
      claim,
    });
  }
  const f1UnseatedByPersonOffice = new Map<string, CandidateClaim>();
  for (const claim of keptUnseated) {
    f1UnseatedByPersonOffice.set(`${claim.personId}|${claim.officeKey}`, claim);
  }
  const suppressedUnseated = new Set<CandidateClaim>();

  for (const [seatKey, winner] of latestWinnerBySeat) {
    if (ambiguousSeatKeys.has(seatKey) || conflictedSingleSeats.has(seatKey)) continue;
    if (winnerResignedOrLeft(winner)) continue;

    let existingF1Key = seatKey;
    let existingF1 = keptBySingleSeat.get(seatKey);
    if (existingF1 === undefined) {
      for (const altKey of equivalentSeatKeys(winner.officeKey, winner.seatKey)) {
        if (conflictedSingleSeats.has(altKey)) {
          existingF1 = undefined;
          existingF1Key = '';
          break;
        }
        const altClaim = keptBySingleSeat.get(altKey);
        if (altClaim !== undefined) {
          existingF1 = altClaim;
          existingF1Key = altKey;
          break;
        }
      }
      if (existingF1Key === '') continue;
    }

    const winnerNameKey = normalizeWaPdcName(
      winner.filerName,
      winner.personId === null ? [] : (registerNamesByPersonId.get(winner.personId) ?? []),
    ).newNameKey;

    if (existingF1 !== undefined) {
      const samePerson =
        (winner.personId !== null && existingF1.personId === winner.personId) ||
        (winnerNameKey !== null && existingF1.nameKeys.has(winnerNameKey));
      if (samePerson) continue;

      // Replace an older F-1 claim ONLY on an unambiguous handover strictly after F-1 period_end.
      const handover =
        existingF1.filingPeriodEnd < winner.termStart &&
        (existingF1.startDate === null || existingF1.startDate < winner.termStart);
      if (!handover) {
        // Active F-1 incumbent supersedes older election winner (winner likely resigned/replaced).
        continue;
      }
      const winnerRow = buildWinnerRow(winner);
      if (winnerRow !== null) {
        keptBySingleSeat.delete(existingF1Key);
        emittedRows.push(winnerRow);
        if (winner.personId !== null) {
          emittedPersonOffices.add(`${winner.personId}|${winner.officeKey}`);
        }
        if (winnerNameKey !== null) {
          emittedNameOffices.add(`${winnerNameKey}|${winner.officeKey}`);
        }
      }
      continue;
    }

    // Guard against emitting a second row for a person already sitting on this office via F-1
    // (e.g. under a different seat label, an unseated F-1 entry, or a seat change on the board).
    if (winner.personId !== null) {
      const poKey = `${winner.personId}|${winner.officeKey}`;
      const existingSamePersonSeated = f1SeatedByPersonOffice.get(poKey);
      if (existingSamePersonSeated !== undefined) {
        const handover =
          existingSamePersonSeated.claim.filingPeriodEnd < winner.termStart &&
          (existingSamePersonSeated.claim.startDate === null ||
            existingSamePersonSeated.claim.startDate < winner.termStart);
        if (!handover) continue;
        keptBySingleSeat.delete(existingSamePersonSeated.seatKey);
      }
      const existingSamePersonUnseated = f1UnseatedByPersonOffice.get(poKey);
      if (existingSamePersonUnseated !== undefined) {
        suppressedUnseated.add(existingSamePersonUnseated);
      }
    }

    const winnerRow = buildWinnerRow(winner);
    if (winnerRow !== null) {
      emittedRows.push(winnerRow);
      if (winner.personId !== null) {
        emittedPersonOffices.add(`${winner.personId}|${winner.officeKey}`);
      }
      if (winnerNameKey !== null) {
        emittedNameOffices.add(`${winnerNameKey}|${winner.officeKey}`);
      }
    }
  }

  for (const claim of keptBySingleSeat.values()) {
    emittedRows.push(claim.row);
    emittedPersonOffices.add(`${claim.personId}|${claim.officeKey}`);
    for (const nk of claim.nameKeys) emittedNameOffices.add(`${nk}|${claim.officeKey}`);
  }
  for (const claim of keptUnseated) {
    if (suppressedUnseated.has(claim)) continue;
    emittedRows.push(claim.row);
    emittedPersonOffices.add(`${claim.personId}|${claim.officeKey}`);
    for (const nk of claim.nameKeys) emittedNameOffices.add(`${nk}|${claim.officeKey}`);
  }

  // Emit remaining unseated in-term winners only if not already represented on that office.
  for (const winner of unseatedWinners) {
    if (winnerResignedOrLeft(winner)) continue;
    if (
      winner.personId !== null &&
      emittedPersonOffices.has(`${winner.personId}|${winner.officeKey}`)
    ) {
      continue;
    }
    const winnerNameKey = normalizeWaPdcName(
      winner.filerName,
      winner.personId === null ? [] : (registerNamesByPersonId.get(winner.personId) ?? []),
    ).newNameKey;
    if (winnerNameKey !== null && emittedNameOffices.has(`${winnerNameKey}|${winner.officeKey}`)) {
      continue;
    }
    const winnerRow = buildWinnerRow(winner);
    if (winnerRow !== null) {
      emittedRows.push(winnerRow);
      if (winner.personId !== null) {
        emittedPersonOffices.add(`${winner.personId}|${winner.officeKey}`);
      }
      if (winnerNameKey !== null) {
        emittedNameOffices.add(`${winnerNameKey}|${winner.officeKey}`);
      }
    }
  }

  emittedRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const keyChanges = [...keyChangesByPerson.values()].sort((a, b) =>
    byteOrder(a.personId, b.personId),
  );
  return { rows: emittedRows, unread, droppedConflicts, keyChanges };
}

async function fetchJsonPages(
  ctx: RunContext,
  key: string,
  urlForOffset: (offset: number) => string,
): Promise<
  | { readonly kind: 'ok'; readonly rows: readonly unknown[]; readonly documents: number }
  | { readonly kind: 'error'; readonly read: DirectoryRead }
> {
  const allRows: unknown[] = [];
  let documents = 0;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const url = urlForOffset(pageIndex * WA_PDC_PAGE_ROWS);
    const page = await fetchBody(ctx, url, {
      class: 'api',
      maxBytes: MAX_PAGE_BYTES,
      state: 'WA',
    });
    if (page.kind !== 'ok') {
      return { kind: 'error', read: readFailure(key, page) };
    }
    documents += 1;
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(page.bytes).toString('utf8'));
    } catch {
      return { kind: 'error', read: { kind: 'format', directory: key, url: page.finalUrl } };
    }
    if (!Array.isArray(decoded)) {
      return { kind: 'error', read: { kind: 'format', directory: key, url: page.finalUrl } };
    }
    allRows.push(...(decoded as unknown[]));
    if (decoded.length < WA_PDC_PAGE_ROWS) break;
  }
  return { kind: 'ok', rows: allRows, documents };
}

/** Reads Washington PDC F-1 disclosures and local campaign-summary winners through the fetcher. */
export async function readWaPdcOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const key = WA_PDC_OFFICIALS.key;
  const f1 = await fetchJsonPages(ctx, key, (offset) => waPdcOfficialsUrl(ctx.today, offset));
  if (f1.kind !== 'ok') return f1.read;

  const summary = await fetchJsonPages(ctx, key, (offset) =>
    waPdcSummaryLocalCandidatesUrl(ctx.today, offset, WA_PDC_PAGE_ROWS),
  );
  if (summary.kind !== 'ok') return summary.read;

  const parsed = parseWaPdcOfficials(f1.rows, {
    readOn: ctx.today,
    summaryRows: summary.rows,
  });
  if (parsed === null) {
    return { kind: 'format', directory: key, url: WA_PDC_F1_RESOURCE_URL };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: WA_PDC_F1_RESOURCE_URL };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      f1.documents + summary.documents,
      clean.droppedContact,
      parsed.unread.length + parsed.droppedConflicts,
    ),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
    ...(parsed.keyChanges.length > 0 ? { personKeyChanges: parsed.keyChanges } : {}),
  };
}
