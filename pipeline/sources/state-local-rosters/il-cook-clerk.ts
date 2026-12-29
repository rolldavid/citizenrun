// Suburban Cook County Clerk elected-officials JSON feed reader:
//   GET https://www.cookcountyclerkil.gov/api/ElectedOfficial/GetOfficials
//
// Reads suburban Cook County municipal officers (mayors, village presidents, clerks, treasurers,
// alderpersons, council members, village trustees), township officers (supervisors, clerks,
// assessors, highway commissioners, trustees, collectors), park district commissioners, public
// library district trustees, fire protection district trustees, and school district board members
// in a single transient HTTP GET.
//
// Guards enforced strictly:
// 1. Zero-PII transient streaming: streams bytes in memory (never caching the raw JSON) and
//    immediately projects each item to non-contact fields only (Office, Jurisdiction, FirstName,
//    MiddleName, LastName, SuffixName, ElectionId, Term). Addresses, phones, emails, and URLs are
//    never read or stored, and every emitted row passes `cleanRows`.
// 2. Municipal/township library trustee exclusion: skips all `Library Trustee` rows attached to
//    villages or townships (municipal/village library boards are outside our special-district
//    library model) while keeping genuine elected public library districts.
// 3. Exact next-vote and statutory term-end calculation: parses `ElectionId` (`MMDDYY`) and
//    `Term`, computes `nextVoteYear = year(ElectionId) + Term` and the Illinois statutory term-end
//    date (`termEnd`), and drops any row whose term has already ended (`termEnd <= readOn`).
// 4. No fabricated start/elected date: leaves `termStart` null because the JSON does not flag
//    mid-term appointees who inherit the seat's prior `ElectionId`.
// 5. Board officer normalization: treats President, Vice President, Secretary, and Treasurer on
//    park, public library, fire, and school boards as members of the governing board rather than
//    separate single-seat offices.
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['il-cook-clerk-officials'] as const;

export const IL_COOK_CLERK_OFFICIALS_URL =
  'https://www.cookcountyclerkil.gov/api/ElectedOfficial/GetOfficials';

export const IL_COOK_CLERK_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Cook County Clerk — Suburban Elected Officials JSON Feed',
  publisher: 'Cook County Clerk',
  url: IL_COOK_CLERK_OFFICIALS_URL,
  hosts: ['www.cookcountyclerkil.gov'],
  form: 'json',
  cadence: 'daily',
  terms: {
    decision: 'allow',
    url: 'https://www.cookcountyclerkil.gov/',
    sentence:
      'Public official Cook County Clerk election records; non-CAPTCHA public government data allowed for civic collection.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termEnd',
    'termYears',
    'electionMonth',
    'electionYears',
    'selection',
  ],
  notes:
    'Streams the Cook County Clerk elected-officials JSON feed transiently in one GET, dropping all personal contact fields in memory, excluding village/township library trustees and expired terms, and computing exact next-vote years and Illinois statutory term-end dates for suburban Cook municipalities, townships, park districts, public library districts, fire protection districts, and school boards.',
};

const MAX_BYTES = 10_000_000;

export type CookClerkCategory = 'municipal' | 'township' | 'park' | 'library' | 'fire' | 'school';

export type CookClerkParseStats = {
  readonly totalInputRows: number;
  readonly emitted: number;
  readonly byCategory: Readonly<Record<CookClerkCategory, number>>;
  readonly skippedVillageLibraryTrustees: number;
  readonly skippedTownshipLibraryTrustees: number;
  readonly skippedExpiredTerm: number;
  readonly skippedOutOfScope: number;
  readonly skippedInvalidName: number;
  readonly skippedInvalidDateOrTerm: number;
  readonly droppedContact: number;
};

type RawProjectedOfficial = {
  readonly office: string;
  readonly jurisdiction: string;
  readonly firstName: string;
  readonly middleName: string;
  readonly lastName: string;
  readonly suffixName: string;
  readonly electionId: string;
  readonly term: number | null;
};

type ClassifiedCookRow =
  | {
      readonly kind: 'keep';
      readonly category: CookClerkCategory;
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind;
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
      readonly role: string | null;
    }
  | {
      readonly kind: 'skip';
      readonly reason: 'village_library_trustee' | 'township_library_trustee' | 'out_of_scope';
    };

const HONORIFIC_PREFIX = /^(?:Dr\.?|Hon\.?|Honorable|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|position|no\s+candidate|no\s+incumbent|n\/a)\b/iu;

const CHICAGO_EXCLUDED_JURISDICTION =
  /^(?:city\s+of\s+chicago|chicago(?:\s*,\s*.*)?|chicago\s+board\s+of\s+education(?:\s*,.*)?|chicago\s+park\s+district)$/iu;

const NON_LOCAL_JURISDICTION =
  /^(?:u\.?s\.?|state\s+of\s+illinois|cook\s+county|metropolitan\s+water\s+reclamation\s+district)$/iu;

const NON_LOCAL_PATTERN =
  /\b(?:congressional\s+district|senate\s+district|representative\s+district|county\s+board\s+district|board\s+of\s+review|community\s+college\s+district|trustees?\s+of\s+schools|judicial\s+circuit|subcircuit|appellate)\b/iu;

const PARTY_OFFICE_PATTERN = /\bcommitteeperson\b|\bcommitteeman\b|\bcommitteewoman\b/iu;

const VILLAGE_WARD_RE = /^Village\s+of\s+(.+?),\s*Ward\s+(\d+[A-Za-z]?)$/iu;
const CITY_WARD_RE = /^City\s+of\s+(.+?),\s*Ward\s+(\d+[A-Za-z]?)$/iu;
const VILLAGE_RE = /^Village\s+of\s+(.+)$/iu;
const CITY_RE = /^City\s+of\s+(.+)$/iu;
const TOWN_RE = /^Town\s+of\s+(.+)$/iu;
const TOWNSHIP_RE = /^(.+?)\s+Township$/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = Object.freeze({
  jr: 'Jr.',
  'jr.': 'Jr.',
  sr: 'Sr.',
  'sr.': 'Sr.',
  ii: 'II',
  iii: 'III',
  iv: 'IV',
  v: 'V',
  vi: 'VI',
});

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Computes the Nth occurrence (1-indexed) of `weekday` (0=Sun..6=Sat) in `year`/`month` (1..12). */
function nthWeekdayIso(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return toIsoDate(year, month, day);
}

/** Adds `days` calendar days to a `YYYY-MM-DD` date in UTC. */
function addDaysIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Parses a Cook County Clerk 6-digit `ElectionId` (`MMDDYY`) into a validated ISO date and parts.
 * Returns null if missing, malformed, or not a real calendar date.
 */
export function parseCookElectionId(raw: string | null | undefined): {
  readonly iso: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
} | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  const match = /^(\d{2})(\d{2})(\d{2})$/u.exec(trimmed);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const month = Number.parseInt(match[1], 10);
  const day = Number.parseInt(match[2], 10);
  const year = 2000 + Number.parseInt(match[3], 10);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const iso = toIsoDate(year, month, day);
  if (!IsoDateSchema.safeParse(iso).success) return null;
  return { iso, year, month, day };
}

/**
 * Computes the exact Illinois statutory term-end date (`YYYY-MM-DD`) for a suburban Cook County
 * office whose next regular election falls in `nextVoteYear`:
 * - Township Assessor (35 ILCS 200/2-45(a); 60 ILCS 1/50-15(c)): January 1 of `nextVoteYear + 1`.
 * - Township officers (60 ILCS 1/50-15(b), 50-40; 605 ILCS 5/6-116): 3rd Monday of May.
 * - Public Library District trustees (75 ILCS 16/30-10, 30-40(e)): 3rd Monday of May.
 * - Park District commissioners (70 ILCS 1205/2-12; 10 ILCS 5/2A-54) and Fire Protection District
 *   trustees (70 ILCS 705/4a): 1st Monday of May.
 * - School District board members (105 ILCS 5/10-16): 40 days after the consolidated election
 *   (1st Tuesday of April in `nextVoteYear`).
 * - Municipal officers (65 ILCS 5/3.1-10-15): June 30 of `nextVoteYear` (end of statutory window).
 */
export function cookTermEndDate(
  category: CookClerkCategory,
  nextVoteYear: number,
  officeTitle: string,
): string {
  if (category === 'township') {
    if (officeTitle === 'Assessor') {
      return toIsoDate(nextVoteYear + 1, 1, 1);
    }
    return nthWeekdayIso(nextVoteYear, 5, 1, 3);
  }
  if (category === 'library') {
    return nthWeekdayIso(nextVoteYear, 5, 1, 3);
  }
  if (category === 'park' || category === 'fire') {
    return nthWeekdayIso(nextVoteYear, 5, 1, 1);
  }
  if (category === 'school') {
    const firstTuesdayApril = nthWeekdayIso(nextVoteYear, 4, 2, 1);
    return addDaysIso(firstTuesdayApril, 40);
  }
  return toIsoDate(nextVoteYear, 6, 30);
}

function boardOfficerRole(office: string): string | null {
  const lower = office.toLowerCase();
  if (lower === 'president' || lower === 'board president') return 'President';
  if (lower === 'vice president' || lower === 'vice-president') return 'Vice President';
  if (lower === 'secretary') return 'Secretary';
  if (lower === 'treasurer') return 'Treasurer';
  return null;
}

/**
 * Classifies a Cook County Clerk JSON row by jurisdiction kind FIRST so special districts never
 * collide with municipalities and village/township library trustees are explicitly excluded.
 */
export function classifyCookClerkRow(
  rawJurisdiction: string,
  rawOffice: string,
): ClassifiedCookRow {
  const jurisdiction = words(rawJurisdiction);
  const office = words(rawOffice);
  const officeLower = office.toLowerCase();

  if (jurisdiction === '' || office === '') {
    return { kind: 'skip', reason: 'out_of_scope' };
  }
  if (
    PARTY_OFFICE_PATTERN.test(office) ||
    NON_LOCAL_JURISDICTION.test(jurisdiction) ||
    NON_LOCAL_PATTERN.test(jurisdiction) ||
    CHICAGO_EXCLUDED_JURISDICTION.test(jurisdiction)
  ) {
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 1. Genuine Public Library Districts (independent special districts with "Library" in the
  //    jurisdiction name, e.g., "Acorn Public Library District", "Niles-Maine District Library").
  if (/\blibrary\s+district\b|\bdistrict\s+library\b/iu.test(jurisdiction)) {
    const role = boardOfficerRole(office);
    if (officeLower === 'trustee' || role !== null) {
      return {
        kind: 'keep',
        category: 'library',
        unitName: jurisdiction,
        unitKind: 'special_district',
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        seat: null,
        role,
      };
    }
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 2. Park Districts (independent special districts).
  if (/\bpark\s+district\b/iu.test(jurisdiction)) {
    const role = boardOfficerRole(office);
    if (officeLower === 'commissioner' || role !== null) {
      return {
        kind: 'keep',
        category: 'park',
        unitName: jurisdiction,
        unitKind: 'special_district',
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        seat: null,
        role,
      };
    }
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 3. Fire Protection Districts.
  if (/\bfire\s+protection\s+district\b/iu.test(jurisdiction)) {
    const role = boardOfficerRole(office);
    if (officeLower === 'trustee' || role !== null) {
      return {
        kind: 'keep',
        category: 'fire',
        unitName: jurisdiction,
        unitKind: 'special_district',
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        seat: null,
        role,
      };
    }
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 4. School Districts (suburban Cook K-12 boards of education).
  if (/\bschool\s+district\b/iu.test(jurisdiction)) {
    const role = boardOfficerRole(office);
    if (officeLower === 'board member' || officeLower === 'member' || role !== null) {
      return {
        kind: 'keep',
        category: 'school',
        unitName: jurisdiction,
        unitKind: 'school_district',
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        seat: null,
        role,
      };
    }
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 5. Townships.
  const twpMatch = TOWNSHIP_RE.exec(jurisdiction);
  if (twpMatch?.[1] !== undefined) {
    if (officeLower === 'library trustee') {
      return { kind: 'skip', reason: 'township_library_trustee' };
    }
    const unitName = words(twpMatch[1]);
    if (unitName === '') return { kind: 'skip', reason: 'out_of_scope' };
    if (officeLower === 'supervisor') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Supervisor',
        bodyName: 'Township Board',
        seat: null,
        role: null,
      };
    }
    if (officeLower === 'clerk') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Clerk',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    if (officeLower === 'assessor') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Assessor',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    if (officeLower === 'highway commissioner') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Highway Commissioner',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    if (officeLower === 'trustee') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        seat: null,
        role: null,
      };
    }
    if (officeLower === 'collector') {
      return {
        kind: 'keep',
        category: 'township',
        unitName,
        unitKind: 'township',
        officeTitle: 'Collector',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // 6. Municipalities (Villages, Cities, Towns — with optional Ward suffix).
  let muniKind: 'village' | 'city' | 'town' | null = null;
  let muniName = '';
  let seat: string | null = null;

  const villageWard = VILLAGE_WARD_RE.exec(jurisdiction);
  const cityWard = CITY_WARD_RE.exec(jurisdiction);
  const village = VILLAGE_RE.exec(jurisdiction);
  const city = CITY_RE.exec(jurisdiction);
  const town = TOWN_RE.exec(jurisdiction);

  if (villageWard?.[1] !== undefined && villageWard[2] !== undefined) {
    muniKind = 'village';
    muniName = words(villageWard[1]);
    seat = `Ward ${villageWard[2]}`;
  } else if (cityWard?.[1] !== undefined && cityWard[2] !== undefined) {
    muniKind = 'city';
    muniName = words(cityWard[1]);
    seat = `Ward ${cityWard[2]}`;
  } else if (village?.[1] !== undefined) {
    muniKind = 'village';
    muniName = words(village[1]);
  } else if (city?.[1] !== undefined) {
    muniKind = 'city';
    muniName = words(city[1]);
  } else if (town?.[1] !== undefined) {
    muniKind = 'town';
    muniName = words(town[1]);
  }

  if (muniKind === null || muniName === '') {
    return { kind: 'skip', reason: 'out_of_scope' };
  }

  // CRITICAL EXCLUSION: municipal/village Library Trustees stay out (not modeled as special
  // library districts; ~255 rows in suburban Cook villages).
  if (officeLower === 'library trustee') {
    return { kind: 'skip', reason: 'village_library_trustee' };
  }

  if (officeLower === 'mayor' || officeLower === 'president') {
    return {
      kind: 'keep',
      category: 'municipal',
      unitName: muniName,
      unitKind: muniKind,
      officeTitle: muniKind === 'village' ? 'President' : 'Mayor',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (officeLower === 'clerk') {
    return {
      kind: 'keep',
      category: 'municipal',
      unitName: muniName,
      unitKind: muniKind,
      officeTitle: 'Clerk',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (officeLower === 'treasurer') {
    return {
      kind: 'keep',
      category: 'municipal',
      unitName: muniName,
      unitKind: muniKind,
      officeTitle: 'Treasurer',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (officeLower === 'alderperson' || officeLower === 'council member') {
    return {
      kind: 'keep',
      category: 'municipal',
      unitName: muniName,
      unitKind: muniKind,
      officeTitle: officeLower === 'council member' ? 'Council Member' : 'Alderperson',
      bodyName: muniKind === 'village' ? 'Village Board' : 'City Council',
      seat,
      role: null,
    };
  }
  if (officeLower === 'trustee') {
    return {
      kind: 'keep',
      category: 'municipal',
      unitName: muniName,
      unitKind: muniKind,
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
      seat,
      role: null,
    };
  }

  return { kind: 'skip', reason: 'out_of_scope' };
}

function projectRawOfficial(item: unknown): RawProjectedOfficial | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
  const rec = item as Record<string, unknown>;
  const str = (key: string): string => {
    const value = rec[key];
    return typeof value === 'string' ? words(value) : '';
  };
  const rawTerm = rec['Term'];
  let term: number | null = null;
  if (typeof rawTerm === 'number' && Number.isInteger(rawTerm)) {
    term = rawTerm;
  } else if (typeof rawTerm === 'string' && /^\d{1,2}$/u.test(rawTerm.trim())) {
    term = Number.parseInt(rawTerm.trim(), 10);
  }
  return {
    office: str('Office'),
    jurisdiction: str('Jurisdiction'),
    firstName: str('FirstName'),
    middleName: str('MiddleName'),
    lastName: str('LastName'),
    suffixName: str('SuffixName'),
    electionId: str('ElectionId'),
    term,
  };
}

function buildCookHolderName(raw: RawProjectedOfficial) {
  const first = words(raw.firstName.replace(HONORIFIC_PREFIX, ''));
  const middle = words(raw.middleName);
  const last = words(raw.lastName);
  const rawSuffix = words(raw.suffixName);
  const suffix = rawSuffix === '' ? '' : (SUFFIX_CANON[rawSuffix.toLowerCase()] ?? rawSuffix);
  const combined = words([first, middle, last, suffix].filter((p) => p !== '').join(' '));
  if (combined === '' || BLOCKED_NAME.test(combined)) return null;
  const parsed = holderName(combined);
  if (parsed === null || hasUnsafeComma(combined, parsed)) return null;
  return parsed;
}

/**
 * Parses a Cook County Clerk `GetOfficials` JSON payload into validated, contact-free
 * `DirectoryRow` records plus structured parse statistics.
 */
export function parseIlCookClerkOfficialsWithStats(
  rawBody: string,
  options: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly ok: boolean;
  readonly rows: DirectoryRow[];
  readonly unread: string[];
  readonly stats: CookClerkParseStats;
} {
  const emptyCategories: Record<CookClerkCategory, number> = {
    municipal: 0,
    township: 0,
    park: 0,
    library: 0,
    fire: 0,
    school: 0,
  };
  const emptyStats: CookClerkParseStats = {
    totalInputRows: 0,
    emitted: 0,
    byCategory: emptyCategories,
    skippedVillageLibraryTrustees: 0,
    skippedTownshipLibraryTrustees: 0,
    skippedExpiredTerm: 0,
    skippedOutOfScope: 0,
    skippedInvalidName: 0,
    skippedInvalidDateOrTerm: 0,
    droppedContact: 0,
  };

  if (!IsoDateSchema.safeParse(options.readOn).success) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }
  const trimmed = rawBody.trim();
  if (trimmed === '' || trimmed.startsWith('<')) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }
  if (typeof parsedJson !== 'object' || parsedJson === null || Array.isArray(parsedJson)) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }
  const officials = (parsedJson as Record<string, unknown>)['Officials'];
  if (!Array.isArray(officials) || officials.length === 0) {
    return { ok: false, rows: [], unread: [], stats: emptyStats };
  }

  const byCategory: Record<CookClerkCategory, number> = {
    municipal: 0,
    township: 0,
    park: 0,
    library: 0,
    fire: 0,
    school: 0,
  };
  let skippedVillageLibraryTrustees = 0;
  let skippedTownshipLibraryTrustees = 0;
  let skippedExpiredTerm = 0;
  let skippedOutOfScope = 0;
  let skippedInvalidName = 0;
  let skippedInvalidDateOrTerm = 0;

  const rawRows: DirectoryRow[] = [];
  const rowCategories = new WeakMap<DirectoryRow, CookClerkCategory>();
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const item of officials) {
    const projected = projectRawOfficial(item);
    if (projected === null) {
      skippedOutOfScope += 1;
      continue;
    }

    const classified = classifyCookClerkRow(projected.jurisdiction, projected.office);
    if (classified.kind === 'skip') {
      if (classified.reason === 'village_library_trustee') {
        skippedVillageLibraryTrustees += 1;
      } else if (classified.reason === 'township_library_trustee') {
        skippedTownshipLibraryTrustees += 1;
      } else {
        skippedOutOfScope += 1;
      }
      continue;
    }

    const election = parseCookElectionId(projected.electionId);
    const term = projected.term;
    if (election === null || term === null || term < 1 || term > 12) {
      skippedInvalidDateOrTerm += 1;
      unread.push(`${projected.jurisdiction} | ${projected.office} | bad_election_or_term`);
      continue;
    }

    const nextVoteYear = election.year + term;
    const termEnd = cookTermEndDate(classified.category, nextVoteYear, classified.officeTitle);
    if (isTermEndBeyondReaderFloor(termEnd, options.readOn)) {
      skippedExpiredTerm += 1;
      continue;
    }

    const holder = buildCookHolderName(projected);
    if (holder === null) {
      skippedInvalidName += 1;
      unread.push(`${projected.jurisdiction} | ${projected.office} | invalid_name`);
      continue;
    }

    const dedupKey = [
      classified.unitKind,
      classified.unitName.toLowerCase(),
      classified.officeTitle.toLowerCase(),
      (classified.seat ?? '').toLowerCase(),
      holder.full.toLowerCase(),
      termEnd,
    ].join('|');
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const quote = words(
      `${projected.jurisdiction} | ${projected.office} | ${holder.full} | Election ${election.iso} | Term ${String(term)}y | Next vote ${String(nextVoteYear)}`,
    );

    const row = directoryRow({
      directory: IL_COOK_CLERK_OFFICIALS.key,
      unit: {
        state: 'IL',
        name: classified.unitName,
        kind: classified.unitKind,
        county: 'Cook',
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: classified.seat,
      holder,
      role: classified.role,
      termStart: null,
      termEnd,
      termYears: term,
      selection: 'elected',
      electionMonth: election.month,
      electionYears: [nextVoteYear],
      sourceUrl: options.sourceUrl,
      quote,
      readOn: options.readOn,
    });
    rawRows.push(row);
    rowCategories.set(row, classified.category);
  }

  const cleaned = cleanRows(rawRows);
  const rows = [...cleaned.rows].sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  for (const row of rows) {
    const cat = rowCategories.get(row);
    if (cat !== undefined) byCategory[cat] += 1;
  }

  return {
    ok: rows.length > 0,
    rows,
    unread,
    stats: {
      totalInputRows: officials.length,
      emitted: rows.length,
      byCategory,
      skippedVillageLibraryTrustees,
      skippedTownshipLibraryTrustees,
      skippedExpiredTerm,
      skippedOutOfScope,
      skippedInvalidName,
      skippedInvalidDateOrTerm,
      droppedContact: cleaned.droppedContact,
    },
  };
}

/** Parses a Cook County Clerk JSON payload into a standard `DirectoryRead` result. */
export function parseIlCookClerkOfficials(
  rawBody: string,
  options: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = IL_COOK_CLERK_OFFICIALS.key;
  const parsed = parseIlCookClerkOfficialsWithStats(rawBody, options);
  if (!parsed.ok || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: options.sourceUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.stats.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/** Streams and parses the Cook County Clerk suburban elected-officials JSON feed transiently. */
export async function readIlCookClerkOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_COOK_CLERK_OFFICIALS.key;
  const streamed = await streamTransient(ctx, IL_COOK_CLERK_OFFICIALS_URL, 'IL', MAX_BYTES);
  if (streamed.kind !== 'ok') return readFailure(directory, streamed);
  const rawBody = streamed.bytes.toString('utf8');
  return parseIlCookClerkOfficials(rawBody, {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
}
