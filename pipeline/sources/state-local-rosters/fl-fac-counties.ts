// Florida sitting elected county commissioners, county mayors/chairs, and county constitutional
// officers (sheriffs, clerks of circuit court, property appraisers, tax collectors, supervisors
// of elections) across all 67 Florida counties from the Florida Association of Counties public
// election results page (`www.fl-counties.com/wp-json/wp/v2/pages/11862`).
//
// Scope & safety guards:
// - Streams the WordPress REST JSON strictly in memory (`transientStream: true`) and unescapes
//   `content.rendered` to extract `window.FAC26=`.
// - Keeps candidates explicitly marked `elected` or `seatNotUp` (with fallback to explicit
//   `Won in General` text when neither boolean flag is set), holding contested recounts or
//   ambiguous seats in `unread`.
// - Respects statutory term transitions: standard county commissions start on the second Tuesday
//   after the general election (`2026-11-17`, Fla. Stat. § 100.041(2)(a)), Volusia County
//   transitions in January (`2027-01-05`), and county constitutional officers serve until
//   `2029-01-02` (Fla. Stat. § 100.041(4)).
// - Maps Duval County consolidated city-county officers to the Jacksonville consolidated unit.
// - Strips all contact PII and enforces per-county single-seat and commission seat caps without
//   dropping valid offices in the same county.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, normalizeCasing } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['fl-fac-counties'] as const;

export const FL_FAC_COUNTIES_API_URL = 'https://www.fl-counties.com/wp-json/wp/v2/pages/11862';
export const FL_FAC_COUNTIES_PAGE_URL = 'https://www.fl-counties.com/fac-election-results/';

export const FL_FAC_COUNTIES: DirectorySource = {
  key: 'fl-fac-counties',
  state: 'FL',
  name: 'Florida Association of Counties Elected County Officials & Election Roster',
  publisher: 'Florida Association of Counties',
  url: FL_FAC_COUNTIES_API_URL,
  hosts: ['www.fl-counties.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termEnd', 'selection', 'asOf'],
  notes:
    'Streams the Florida Association of Counties WordPress page JSON (window.FAC26) in memory (transientStream), retaining sitting elected and seatNotUp county commissioners, mayors/chairs, sheriffs, clerks, property appraisers, tax collectors, and supervisors of elections across all 67 counties while stripping all contact details and enforcing per-county seat caps.',
};

const MAX_JSON_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const FL_COMMISSION_START_2026 = '2026-11-17';
const FL_VOLUSIA_START_2027 = '2027-01-05';
const FL_CONSTITUTIONAL_TERM_END = '2029-01-02';
const FL_COMMISSION_2024_TERM_END = '2028-11-21';
const FL_COMMISSION_2026_TERM_END = '2030-11-19';
const FL_VOLUSIA_2026_TERM_END = '2031-01-07';
const FL_DUVAL_CONSOLIDATED_TERM_END = '2027-06-30';
const FL_ORANGE_MAYOR_2026_TERM_END = '2030-12-03';
const FL_SPECIAL_OR_UNEXPIRED_RE = /\b(?:special|unexpired|remainder|vacancy|short\s+term)\b/iu;

/** Per-county Board of County Commissioners / County Council seat caps (excluding County Mayor/Chair). */
export const FL_COUNTY_COMMISSION_CAPS: Readonly<Record<string, number>> = Object.freeze({
  broward: 9,
  duval: 19,
  hillsborough: 7,
  leon: 7,
  manatee: 7,
  'miami-dade': 13,
  orange: 8,
  'palm beach': 7,
  pinellas: 7,
  volusia: 6,
});

const DEFAULT_COMMISSION_CAP = 5;

/** All 67 official Florida county names (normalized lowercase key -> canonical display name). */
const FL_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  alachua: 'Alachua',
  baker: 'Baker',
  bay: 'Bay',
  bradford: 'Bradford',
  brevard: 'Brevard',
  broward: 'Broward',
  calhoun: 'Calhoun',
  charlotte: 'Charlotte',
  citrus: 'Citrus',
  clay: 'Clay',
  collier: 'Collier',
  columbia: 'Columbia',
  desoto: 'DeSoto',
  'de soto': 'DeSoto',
  dixie: 'Dixie',
  duval: 'Duval',
  escambia: 'Escambia',
  flagler: 'Flagler',
  franklin: 'Franklin',
  gadsden: 'Gadsden',
  gilchrist: 'Gilchrist',
  glades: 'Glades',
  gulf: 'Gulf',
  hamilton: 'Hamilton',
  hardee: 'Hardee',
  hendry: 'Hendry',
  hernando: 'Hernando',
  highlands: 'Highlands',
  hillsborough: 'Hillsborough',
  holmes: 'Holmes',
  'indian river': 'Indian River',
  jackson: 'Jackson',
  jefferson: 'Jefferson',
  lafayette: 'Lafayette',
  lake: 'Lake',
  lee: 'Lee',
  leon: 'Leon',
  levy: 'Levy',
  liberty: 'Liberty',
  madison: 'Madison',
  manatee: 'Manatee',
  marion: 'Marion',
  martin: 'Martin',
  'miami-dade': 'Miami-Dade',
  'miami dade': 'Miami-Dade',
  monroe: 'Monroe',
  nassau: 'Nassau',
  okaloosa: 'Okaloosa',
  okeechobee: 'Okeechobee',
  orange: 'Orange',
  osceola: 'Osceola',
  'palm beach': 'Palm Beach',
  pasco: 'Pasco',
  pinellas: 'Pinellas',
  polk: 'Polk',
  putnam: 'Putnam',
  'santa rosa': 'Santa Rosa',
  sarasota: 'Sarasota',
  seminole: 'Seminole',
  'st. johns': 'St. Johns',
  'st johns': 'St. Johns',
  'saint johns': 'St. Johns',
  'st. lucie': 'St. Lucie',
  'st lucie': 'St. Lucie',
  'saint lucie': 'St. Lucie',
  sumter: 'Sumter',
  suwannee: 'Suwannee',
  taylor: 'Taylor',
  union: 'Union',
  volusia: 'Volusia',
  wakulla: 'Wakulla',
  walton: 'Walton',
  washington: 'Washington',
});

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|tbd|tba|none|open|recount|runoff|pending|commissioner|sheriff|clerk|appraiser|collector|supervisor|county)\b/iu;

const RECOUNT_STATUS_RE = /\b(?:recount|runoff|tied|pending|undecided|uncertain)\b/iu;
const WON_TEXT_RE = /\b(?:won\s+in\s+general|elected|unopposed|re-?elected|seat\s+not\s+up)\b/iu;

const WpPageSchema = z.object({
  modified: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  content: z.object({
    rendered: z.string(),
  }),
});

/** Unescapes common HTML entities WordPress injects inside `content.rendered`. */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replaceAll('\u201c', '"')
    .replaceAll('\u201d', '"')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'");
}

function decodeEntitiesDeep(value: unknown): unknown {
  if (typeof value === 'string') return decodeHtmlEntities(value);
  if (Array.isArray(value)) return value.map((item) => decodeEntitiesDeep(item));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[decodeHtmlEntities(k)] = decodeEntitiesDeep(v);
    }
    return out;
  }
  return value;
}

function scanBalancedJson(source: string): unknown {
  const marker = /window\.FAC26\s*=\s*/u.exec(source);
  if (marker === null) return null;

  const startSearch = marker.index + marker[0].length;
  let openIdx = -1;
  let openChar = '';
  for (let i = startSearch; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{' || ch === '[') {
      openIdx = i;
      openChar = ch;
      break;
    }
    if (ch !== undefined && !/\s/u.test(ch)) return null;
  }
  if (openIdx < 0) return null;

  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        const snippet = source.slice(openIdx, i + 1);
        try {
          return JSON.parse(snippet) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Extracts and parses the JSON object assigned to `window.FAC26=` inside the rendered WordPress
 * page HTML. Scans and parses raw JSON first so HTML entities inside string values never break
 * quoting, then decodes entities inside parsed values; falls back to outer entity decoding when
 * WordPress encoded the structural quotes themselves.
 */
export function extractFac26Payload(renderedHtml: string): unknown {
  const rawParsed = scanBalancedJson(renderedHtml);
  if (rawParsed !== null) {
    return decodeEntitiesDeep(rawParsed);
  }
  const decodedParsed = scanBalancedJson(decodeHtmlEntities(renderedHtml));
  return decodedParsed === null ? null : decodeEntitiesDeep(decodedParsed);
}

type CanonicalOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly family: 'commission' | 'single';
};

function classifyFacOffice(rawOffice: string): CanonicalOffice | null {
  const text = words(rawOffice);
  if (text === '') return null;
  if (/\bsheriff\b/iu.test(text)) {
    return { officeTitle: 'Sheriff', bodyName: null, family: 'single' };
  }
  if (/\bclerk\b/iu.test(text)) {
    return { officeTitle: 'Clerk of the Circuit Court', bodyName: null, family: 'single' };
  }
  if (/\bproperty\s+appraiser\b/iu.test(text)) {
    return { officeTitle: 'Property Appraiser', bodyName: null, family: 'single' };
  }
  if (/\btax\s+collector\b/iu.test(text)) {
    return { officeTitle: 'Tax Collector', bodyName: null, family: 'single' };
  }
  if (/\bsupervisor\s+of\s+elections\b/iu.test(text)) {
    return { officeTitle: 'Supervisor of Elections', bodyName: null, family: 'single' };
  }
  if (/\b(?:county\s+)?mayor\b/iu.test(text)) {
    return { officeTitle: 'County Mayor', bodyName: null, family: 'single' };
  }
  if (/\bcounty\s+chair(?:man|woman|person)?\b/iu.test(text)) {
    return { officeTitle: 'County Chair', bodyName: null, family: 'single' };
  }
  if (/\bcounty\s+council\b|\bcouncil\s*member\b|\bcity\s+council\b/iu.test(text)) {
    return { officeTitle: 'County Council', bodyName: 'County Council', family: 'commission' };
  }
  if (
    /\bcommission(?:er)?\b|\bboard\s+of\s+county\b|\bdistrict\s+\d+\b|\bat[- ]large\b/iu.test(text)
  ) {
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      family: 'commission',
    };
  }
  return null;
}

function normalizeFlCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim()
    .toLowerCase();
  return FL_COUNTIES[cleaned] ?? null;
}

function normalizeParty(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = words(raw);
  if (cleaned === '' || /^(?:n\/a|none|unknown|-)$/iu.test(cleaned)) return null;
  if (/^(?:r|rep|republican)$/iu.test(cleaned)) return 'Republican';
  if (/^(?:d|dem|democratic|democrat)$/iu.test(cleaned)) return 'Democratic';
  if (/^(?:npa|no\s+party(?:\s+affiliation)?|ind|independent)$/iu.test(cleaned)) {
    return 'No Party Affiliation';
  }
  if (/^(?:np|nonpartisan|non-partisan)$/iu.test(cleaned)) return 'Nonpartisan';
  return cleaned;
}

function normalizeSeatLabel(rawSeat: unknown, rawOffice: string): string | null {
  if (typeof rawSeat === 'number' && Number.isInteger(rawSeat) && rawSeat > 0) {
    return `District ${String(rawSeat)}`;
  }
  if (typeof rawSeat === 'string' && words(rawSeat) !== '') {
    const cleaned = words(rawSeat);
    if (/^\d+[A-Za-z]?$/u.test(cleaned)) return `District ${cleaned}`;
    return cleaned;
  }
  const distMatch =
    /\b(District\s+\d+[A-Za-z]?|Dist\.?\s*\d+|At[- ]Large(?:\s+(?:Group|Seat)?\s*[A-Za-z0-9]+)?|Group\s+\d+|Seat\s+\d+)\b/iu.exec(
      rawOffice,
    );
  if (distMatch?.[1] !== undefined) {
    return words(distMatch[1]).replace(/^Dist\.?\s+/iu, 'District ');
  }
  return null;
}

type NormalizedCandidate = {
  readonly name: string;
  readonly party: string | null;
  readonly elected: boolean;
  readonly seatNotUp: boolean;
  readonly newMember: boolean;
  readonly statusText: string;
};

type NormalizedRace = {
  readonly officeRaw: string;
  readonly seatRaw: unknown;
  readonly up: boolean | null;
  readonly seatNotUp: boolean;
  readonly statusText: string;
  readonly candidates: readonly NormalizedCandidate[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? words(value) : '';
}

function normalizeCandidate(raw: unknown, raceSeatNotUp: boolean): NormalizedCandidate | null {
  const rec = asRecord(raw);
  if (rec === null) return null;
  const name =
    asString(rec['name']) ||
    asString(rec['candidate']) ||
    asString(rec['holder']) ||
    asString(rec['fullName']) ||
    words(`${asString(rec['firstName'])} ${asString(rec['lastName'])}`);
  if (name === '') return null;

  const statusText = [asString(rec['status']), asString(rec['result']), asString(rec['outcome'])]
    .filter((s) => s !== '')
    .join(' ');

  return {
    name,
    party: normalizeParty(rec['party'] ?? rec['politicalParty']),
    elected: rec['elected'] === true || rec['winner'] === true,
    seatNotUp: rec['seatNotUp'] === true || raceSeatNotUp,
    newMember: rec['newMember'] === true,
    statusText,
  };
}

function extractCountyRaces(countyObj: Record<string, unknown>): NormalizedRace[] {
  const races: NormalizedRace[] = [];
  const listKeys = [
    'races',
    'offices',
    'seats',
    'commissioners',
    'constitutionalOfficers',
    'officials',
  ];

  for (const listKey of listKeys) {
    const rawList = countyObj[listKey];
    if (!Array.isArray(rawList)) continue;
    for (const item of rawList) {
      const rec = asRecord(item);
      if (rec === null) continue;
      const officeRaw =
        asString(rec['office']) ||
        asString(rec['officeTitle']) ||
        asString(rec['title']) ||
        asString(rec['officeName']) ||
        (listKey === 'commissioners' ? 'County Commissioner' : '');
      const seatRaw = rec['seat'] ?? rec['district'] ?? rec['group'] ?? null;
      const up = typeof rec['up'] === 'boolean' ? rec['up'] : null;
      const seatNotUp = rec['seatNotUp'] === true || up === false;
      const statusText = [asString(rec['status']), asString(rec['result']), asString(rec['notes'])]
        .filter((s) => s !== '')
        .join(' ');

      const candidates: NormalizedCandidate[] = [];
      const rawCandidates = Array.isArray(rec['candidates'])
        ? rec['candidates']
        : Array.isArray(rec['cands'])
          ? rec['cands']
          : null;
      if (rawCandidates !== null) {
        for (const c of rawCandidates) {
          const parsed = normalizeCandidate(c, seatNotUp);
          if (parsed !== null) candidates.push(parsed);
        }
      } else {
        const single = normalizeCandidate(rec, seatNotUp);
        if (single !== null) candidates.push(single);
      }

      if (officeRaw !== '' && candidates.length > 0) {
        races.push({ officeRaw, seatRaw, up, seatNotUp, statusText, candidates });
      }
    }
  }
  return races;
}

function isOddCommissionDistrict(seat: string | null): boolean {
  if (seat === null) return false;
  const match = /\bDistrict\s+(\d+)\b/iu.exec(seat);
  if (!match?.[1]) return false;
  const num = Number.parseInt(match[1], 10);
  return Number.isInteger(num) && num % 2 === 1;
}

/**
 * Resolves the statutory or charter term-end date per county and office rather than applying
 * one fixed constant across Florida's differing county cycles. Returns `null` for special or
 * unexpired-term elections whose remaining term cannot be inferred safely from a standard cycle.
 */
export function resolveFlFacTermEnd(input: {
  readonly county: string;
  readonly officeTitle: string;
  readonly family: 'commission' | 'single';
  readonly seat: string | null;
  readonly isNewlyElected2026: boolean;
  readonly raceText: string;
}): string | null {
  if (FL_SPECIAL_OR_UNEXPIRED_RE.test(input.raceText)) {
    return null;
  }

  // Consolidated Jacksonville/Duval County officers serve four-year terms ending June 30, 2027.
  if (input.county === 'Duval') {
    return FL_DUVAL_CONSOLIDATED_TERM_END;
  }

  if (input.officeTitle === 'County Mayor') {
    if (input.county === 'Miami-Dade') {
      return input.isNewlyElected2026 ? null : FL_COMMISSION_2024_TERM_END;
    }
    if (input.county === 'Orange') {
      return input.isNewlyElected2026 ? FL_ORANGE_MAYOR_2026_TERM_END : null;
    }
    return input.isNewlyElected2026 ? FL_COMMISSION_2026_TERM_END : FL_COMMISSION_2024_TERM_END;
  }

  if (input.officeTitle === 'County Chair') {
    if (input.county === 'Volusia') {
      return input.isNewlyElected2026 ? FL_VOLUSIA_2026_TERM_END : FL_CONSTITUTIONAL_TERM_END;
    }
    return input.isNewlyElected2026 ? FL_COMMISSION_2026_TERM_END : FL_COMMISSION_2024_TERM_END;
  }

  if (input.family === 'commission') {
    // Under Fla. Stat. § 100.041(2)(a), odd-numbered county commission districts are elected in
    // presidential years (2024/2028); an odd-numbered district elected in 2026 is a special or
    // unexpired-term election, so leave termEnd empty rather than asserting a 2030 end date.
    if (input.isNewlyElected2026 && isOddCommissionDistrict(input.seat)) {
      return null;
    }
    if (input.county === 'Volusia') {
      return input.isNewlyElected2026 ? FL_VOLUSIA_2026_TERM_END : FL_CONSTITUTIONAL_TERM_END;
    }
    return input.isNewlyElected2026 ? FL_COMMISSION_2026_TERM_END : FL_COMMISSION_2024_TERM_END;
  }

  // Constitutional officers elected in 2024 serve until January 2, 2029 (Fla. Stat. § 100.041(4));
  // any 2026 constitutional-officer race is an unexpired-term special election.
  return input.isNewlyElected2026 ? null : FL_CONSTITUTIONAL_TERM_END;
}

function extractCountiesList(
  payload: unknown,
): { readonly countyName: string; readonly obj: Record<string, unknown> }[] {
  const out: { countyName: string; obj: Record<string, unknown> }[] = [];
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const rec = asRecord(item);
      if (rec === null) continue;
      const rawName =
        asString(rec['county']) || asString(rec['name']) || asString(rec['countyName']);
      if (rawName !== '') out.push({ countyName: rawName, obj: rec });
    }
    return out;
  }

  const root = asRecord(payload);
  if (root === null) return out;

  if (Array.isArray(root['counties'])) {
    return extractCountiesList(root['counties']);
  }

  const countiesMap = asRecord(root['counties']) ?? root;
  for (const [key, val] of Object.entries(countiesMap)) {
    const rec = asRecord(val);
    if (rec === null) continue;
    const rawName = asString(rec['county']) || asString(rec['name']) || key;
    out.push({ countyName: rawName, obj: rec });
  }
  return out;
}

/**
 * Parses the decoded `window.FAC26` object into Florida county commissioner, county mayor/chair,
 * and constitutional officer `DirectoryRow` entries with transition guards, Duval consolidated
 * mapping, per-county seat caps, and zero contact PII.
 */
export function parseFlFacCounties(
  payload: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf?: string | null },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const countyEntries = extractCountiesList(payload);
  if (countyEntries.length === 0) return null;

  const unread: string[] = [];
  const rows: DirectoryRow[] = [];

  for (const { countyName: rawCounty, obj } of countyEntries) {
    const county = normalizeFlCounty(rawCounty);
    if (county === null) {
      unread.push(`unknown_county:${rawCounty}`);
      continue;
    }

    const races = extractCountyRaces(obj);
    if (races.length === 0) continue;

    const unit =
      county === 'Duval'
        ? { state: 'FL', name: 'Jacksonville', kind: 'city' as const, county: 'Duval' }
        : { state: 'FL', name: `${county} County`, kind: 'county' as const, county: null };

    const commissionRows: DirectoryRow[] = [];
    const singleOfficeBuckets = new Map<string, DirectoryRow[]>();
    const seenCountyKeys = new Set<string>();

    for (const race of races) {
      const classified = classifyFacOffice(race.officeRaw);
      if (classified === null) continue;

      if (RECOUNT_STATUS_RE.test(race.statusText)) {
        unread.push(`${county} County | recount_held | ${race.officeRaw}`);
        continue;
      }

      const flaggedWinners = race.candidates.filter((c) => c.elected || c.seatNotUp);
      const winners =
        flaggedWinners.length > 0
          ? flaggedWinners
          : race.candidates.filter(
              (c) => WON_TEXT_RE.test(c.statusText) && !RECOUNT_STATUS_RE.test(c.statusText),
            );

      if (winners.length !== 1) {
        unread.push(
          `${county} County | ambiguous_seat:${race.officeRaw}:${String(winners.length)}`,
        );
        continue;
      }

      const winner = winners[0];
      if (winner === undefined) continue;

      // Enforce transition dates for newly elected 2026 winners.
      const isNewlyElected2026 = winner.elected && !winner.seatNotUp;
      if (isNewlyElected2026 && classified.family === 'commission') {
        const startDay = county === 'Volusia' ? FL_VOLUSIA_START_2027 : FL_COMMISSION_START_2026;
        if (source.readOn < startDay) {
          unread.push(`${county} County | pending_term_start:${race.officeRaw}:${startDay}`);
          continue;
        }
      }
      if (
        isNewlyElected2026 &&
        county === 'Volusia' &&
        (classified.officeTitle === 'County Chair' || classified.officeTitle === 'County Mayor') &&
        source.readOn < FL_VOLUSIA_START_2027
      ) {
        unread.push(
          `${county} County | pending_term_start:${race.officeRaw}:${FL_VOLUSIA_START_2027}`,
        );
        continue;
      }

      const cleanedName = words(winner.name);
      if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
        unread.push(`${county} County | ${race.officeRaw} | ${cleanedName}`);
        continue;
      }
      const holder = holderName(normalizeCasing(cleanedName));
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder) ||
        !nameKey(holder.first, holder.last)
      ) {
        unread.push(`${county} County | ${race.officeRaw} | ${cleanedName}`);
        continue;
      }

      const seat =
        classified.family === 'commission'
          ? normalizeSeatLabel(race.seatRaw, race.officeRaw)
          : null;

      const dedupeKey = `${classified.officeTitle}|${seat ?? ''}|${nameKey(holder.first, holder.last) ?? ''}`;
      if (seenCountyKeys.has(dedupeKey)) continue;
      seenCountyKeys.add(dedupeKey);

      const termEnd = resolveFlFacTermEnd({
        county,
        officeTitle: classified.officeTitle,
        family: classified.family,
        seat,
        isNewlyElected2026,
        raceText: `${race.officeRaw} ${race.statusText} ${winner.statusText}`,
      });

      const row = directoryRow({
        directory: FL_FAC_COUNTIES.key,
        unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat,
        holder,
        party: winner.party,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${county} County | ${classified.officeTitle}${seat ? ` | ${seat}` : ''} | ${holder.full}${winner.party ? ` (${winner.party})` : ''}`,
        ),
        asOf: source.asOf ?? null,
        readOn: source.readOn,
      });

      if (classified.family === 'commission') {
        commissionRows.push(row);
      } else {
        const key = classified.officeTitle.toLowerCase();
        const bucket = singleOfficeBuckets.get(key);
        if (bucket === undefined) singleOfficeBuckets.set(key, [row]);
        else bucket.push(row);
      }
    }

    // Enforce 1-seat cap per constitutional office / county mayor / chair independently.
    for (const [officeKey, group] of singleOfficeBuckets.entries()) {
      if (group.length > 1) {
        unread.push(
          `${county} County | oversubscribed_single_office:${officeKey}:${String(group.length)}`,
        );
        continue;
      }
      const only = group[0];
      if (only !== undefined) rows.push(only);
    }

    // Enforce per-county commission seat cap independently of constitutional officers.
    const cap = FL_COUNTY_COMMISSION_CAPS[county.toLowerCase()] ?? DEFAULT_COMMISSION_CAP;
    if (commissionRows.length > cap) {
      unread.push(
        `${county} County | commission_cap_exceeded:${String(commissionRows.length)}/${String(cap)}`,
      );
    } else {
      rows.push(...commissionRows);
    }
  }

  if (rows.length === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.officeTitle ?? '').toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${(b.officeTitle ?? '').toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return { rows, unread };
}

/** Parses the raw WordPress REST JSON payload from `pages/11862` into county official rows. */
export function parseFlFacWpPageJson(
  rawJson: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  let json: unknown;
  try {
    json = JSON.parse(rawJson) as unknown;
  } catch {
    return null;
  }
  const wp = WpPageSchema.safeParse(json);
  if (!wp.success) return null;
  const payload = extractFac26Payload(wp.data.content.rendered);
  if (payload === null) return null;
  const rawDate = wp.data.modified ?? wp.data.date ?? null;
  const asOf = rawDate && /^\d{4}-\d{2}-\d{2}/u.test(rawDate) ? rawDate.slice(0, 10) : null;
  return parseFlFacCounties(payload, { ...source, asOf });
}

async function streamFacJson(
  ctx: RunContext,
  url: string,
): Promise<{ readonly text: string; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'FL',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_JSON_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { text: new TextDecoder('utf-8').decode(merged), finalUrl: result.finalUrl };
}

/**
 * Streams the Florida Association of Counties `pages/11862` JSON in memory (`transientStream`)
 * and emits sitting elected county commissioners and constitutional officers across all 67 counties.
 */
export async function readFlFacCounties(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_FAC_COUNTIES.key;
  const fetched = await streamFacJson(ctx, FL_FAC_COUNTIES_API_URL);
  if (!('text' in fetched)) return readFailure(directory, fetched);

  const parsed = parseFlFacWpPageJson(fetched.text, {
    sourceUrl: FL_FAC_COUNTIES_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: fetched.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
