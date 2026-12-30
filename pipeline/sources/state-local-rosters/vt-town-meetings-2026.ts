// Vermont Secretary of State town meeting election results reader
// (`static.electionresults.vermont.gov/elections/elections.json` + `<electionGuid>-t.json`).
//
// Reads official Vermont spring town meeting elections (starting with March 3, 2026) and keeps
// ONLY candidates carrying an explicit `isWinner: true` flag with positive votes (`vc > 0`).
// Towns whose result file omits winner marks (for example Washington and Vergennes) are skipped
// cleanly without inferring winners from raw vote totals.
//
// Places selectboard, town clerk, town treasurer, lister, auditor, town moderator, and school
// director winners with the exact term length printed in the contest title and a computed
// `termEnd` date aligned to Vermont's annual Town Meeting Day (first Tuesday in March,
// 17 V.S.A. § 2640) so short one-year terms never linger past the next town meeting.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['vt-sos-town-meetings'] as const;

export const VT_TOWN_MEETINGS_INDEX_URL =
  'https://static.electionresults.vermont.gov/elections/elections.json';
export const VT_TOWN_MEETINGS_BASE_URL = 'https://static.electionresults.vermont.gov/elections/';

export const VT_TOWN_MEETINGS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'VT',
  name: 'Vermont Secretary of State Town Meeting Election Results Feed',
  publisher: 'Vermont Secretary of State',
  url: VT_TOWN_MEETINGS_INDEX_URL,
  hosts: ['static.electionresults.vermont.gov'],
  form: 'json',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://www.vermont.gov/policies',
    sentence:
      'Public municipal election results feed published by the Vermont Secretary of State; state portal policies place no restriction on reuse of public election records.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'asOf',
  ],
  notes:
    'Reads Vermont spring town meeting results from the open JSON feed, keeping only candidates with an explicit isWinner mark and positive votes, and computing termEnd from each contest title printed term length.',
};

const INDEX_MAX_BYTES = 5_000_000;
const TOWN_FILE_MAX_BYTES = 5_000_000;

const VT_CITIES: ReadonlySet<string> = new Set([
  'barre',
  'burlington',
  'essex junction',
  'montpelier',
  'newport',
  'rutland',
  'st. albans',
  'south burlington',
  'vergennes',
  'winooski',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const NON_PERSON_CANDIDATE_RE =
  /^(?:other\s+write-?ins?|write-?ins?|blank|blanks|over\s*votes?|under\s*votes?|none|no\s+candidate|scattered|spoiled|void|abstain|yes|no)$/iu;

const SMALL_WORDS: ReadonlySet<string> = new Set([
  'of',
  'and',
  'the',
  'for',
  'in',
  'to',
  'at',
  'on',
  'by',
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'van',
  'von',
  'la',
  'le',
  'las',
  'los',
]);

const SUFFIX_MAP: Readonly<Record<string, string>> = Object.freeze({
  jr: 'Jr.',
  'jr.': 'Jr.',
  sr: 'Sr.',
  'sr.': 'Sr.',
  ii: 'II',
  iii: 'III',
  iv: 'IV',
  v: 'V',
});

const ElectionIndexItemSchema = z.object({
  electionGuid: z.string(),
  electionName: z.string().nullish(),
  electionDate: z.string().nullish(),
  electionCategoryCode: z.string().nullish(),
  electionTypeCode: z.string().nullish(),
  isStateWideElection: z.boolean().nullish(),
  isGeneralElection: z.boolean().nullish(),
  electionYear: z.number().int().nullish(),
  town: z.string().nullish(),
});

const CandidateRowSchema = z.object({
  cid: z.number().optional(),
  cn: z.string().nullish(),
  vc: z.number().nullish(),
  isWriteIn: z.boolean().nullish(),
  isWinner: z.boolean().nullish(),
  pn: z.string().nullish(),
});

const ContestSectionSchema = z.object({
  tn: z.string().nullish(),
  vf: z.number().int().nullish(),
  rc: z.array(CandidateRowSchema).nullish(),
  wc: z.array(CandidateRowSchema).nullish(),
});

const ContestSchema = z.object({
  tid: z.number().int().nullish(),
  tn: z.string().nullish(),
  oid: z.number().int().nullish(),
  on: z.string().nullish(),
  vf: z.number().int().nullish(),
  otc: z.string().nullish(),
  bq: z.unknown().nullish(),
  cs: z.array(ContestSectionSchema).nullish(),
});

const TownResultsPayloadSchema = z.object({
  d: z.array(
    z.object({
      o: z.array(ContestSchema).nullish(),
    }),
  ),
});

export type VtTownElectionEntry = {
  readonly electionGuid: string;
  readonly electionName: string;
  readonly electionDate: string;
  readonly town: string;
  readonly url: string;
};

export type VtClassifiedOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
};

function titleCaseToken(token: string, index: number, total: number): string {
  const lower = token.toLowerCase();
  if (index === total - 1 && SUFFIX_MAP[lower] !== undefined) {
    return SUFFIX_MAP[lower];
  }
  if (/^"[^"]+"$/u.test(token)) {
    const inner = token.slice(1, -1);
    return `"${titleCaseToken(inner, 0, 1)}"`;
  }
  if (/^\([^)]+\)$/u.test(token)) {
    const inner = token.slice(1, -1);
    return `(${titleCaseToken(inner, 0, 1)})`;
  }
  if (/^[a-z]\.?$/iu.test(token)) {
    return `${token.slice(0, 1).toUpperCase()}.`;
  }
  if (index > 0 && SMALL_WORDS.has(lower)) {
    return lower;
  }
  if (token.includes('-')) {
    return token
      .split('-')
      .map((part, i, arr) => titleCaseToken(part, i === 0 ? index : 0, arr.length))
      .join('-');
  }
  if (/^(?:o'|d'|l')[a-z]/iu.test(token)) {
    return `${token.slice(0, 1).toUpperCase()}'${token.slice(2, 3).toUpperCase()}${token.slice(3).toLowerCase()}`;
  }
  if (/^mc[a-z]{2,}/iu.test(token)) {
    return `Mc${token.slice(2, 3).toUpperCase()}${token.slice(3).toLowerCase()}`;
  }
  return `${token.slice(0, 1).toUpperCase()}${token.slice(1).toLowerCase()}`;
}

/** Converts an uppercase Vermont ballot candidate name into normalized Title Case. */
export function formatVtCandidateName(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+,\s+/gu, ', ');
  if (cleaned === '' || NON_PERSON_CANDIDATE_RE.test(cleaned)) return null;
  const parts = cleaned.split(' ').filter((p) => p !== '');
  if (parts.length < 2) return null;
  const formatted = parts.map((part, idx) => titleCaseToken(part, idx, parts.length));
  const last = formatted[formatted.length - 1] ?? '';
  const prev = formatted[formatted.length - 2] ?? '';
  if (formatted.length >= 3 && /^(?:Jr\.|Sr\.|II|III|IV|V)$/u.test(last) && !prev.endsWith(',')) {
    formatted[formatted.length - 2] = `${prev},`;
  }
  return formatted.join(' ');
}

function titleCasePlace(raw: string): string {
  const cleaned = words(raw)
    .replace(/^SAINT\s+/iu, 'ST. ')
    .replace(/^MT\s+/iu, 'MT. ');
  const tokens = cleaned.split(' ').filter((t) => t !== '');
  return tokens
    .map((tok, i) => {
      if (/^#\d+$/u.test(tok) || /^\d+$/u.test(tok)) return tok;
      if (/^st\.$/iu.test(tok)) return 'St.';
      if (/^mt\.$/iu.test(tok)) return 'Mt.';
      return titleCaseToken(tok, i, tokens.length);
    })
    .join(' ');
}

/** Normalizes a Vermont town or city name from the results feed into Census-style name + kind. */
export function normalizeVtTownUnit(rawTown: string): {
  readonly name: string;
  readonly baseName: string;
  readonly kind: 'city' | 'township';
} | null {
  let base = titleCasePlace(rawTown);
  if (base === '') return null;

  let explicitCity = false;
  let explicitTown = false;
  if (/\s+City$/iu.test(base)) {
    explicitCity = true;
    base = words(base.replace(/\s+City$/iu, ''));
  } else if (/\s+Town$/iu.test(base)) {
    explicitTown = true;
    base = words(base.replace(/\s+Town$/iu, ''));
  }
  if (base === '') return null;

  const isCity = explicitCity || (!explicitTown && VT_CITIES.has(base.toLowerCase()));
  return isCity
    ? { name: `${base} city`, baseName: base, kind: 'city' }
    : { name: `${base} town`, baseName: base, kind: 'township' };
}

/**
 * Computes Vermont's annual Town Meeting Day (first Tuesday in March, 17 V.S.A. § 2640) for `year`.
 */
export function firstTuesdayOfMarch(year: number): number {
  const march1Weekday = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const offset = (2 - march1Weekday + 7) % 7;
  return 1 + offset;
}

/**
 * Computes the exact `termEnd` (`YYYY-MM-DD`) for a Vermont town meeting winner elected on
 * `electionDate` for `termYears` years.
 *
 * Aligns each term end to Vermont's annual Town Meeting Day (first Tuesday in March,
 * 17 V.S.A. § 2640) so short one-year terms expire at the next town meeting rather than lingering:
 * - 1-year term from 2026-03-03 -> `2027-03-02`
 * - 2-year term from 2026-03-03 -> `2028-03-06` (day before 2028-03-07 Town Meeting)
 * - 3-year term from 2026-03-03 -> `2029-03-05` (day before 2029-03-06 Town Meeting)
 */
export function vtTownMeetingTermEnd(electionDate: string, termYears: number): string | null {
  if (!ISO_DATE_RE.test(electionDate)) return null;
  if (!Number.isInteger(termYears) || termYears < 1 || termYears > 10) return null;
  const electionYear = Number(electionDate.slice(0, 4));
  if (!Number.isInteger(electionYear) || electionYear < 2000 || electionYear > 2100) return null;

  const endYear = electionYear + termYears;
  const townMeetingDay = firstTuesdayOfMarch(endYear);
  const endDay = townMeetingDay === 2 ? 2 : townMeetingDay - 1;
  return `${String(endYear)}-03-${String(endDay).padStart(2, '0')}`;
}

const WORD_NUMBERS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
});

function parseSmallTermNumber(token: string | undefined): number | null {
  if (token === undefined) return null;
  const lower = token.trim().toLowerCase();
  const num = WORD_NUMBERS[lower] ?? Number(lower);
  return Number.isInteger(num) && num >= 1 && num <= 10 ? num : null;
}

/**
 * Extracts the exact term length in years printed in a Vermont town meeting contest title.
 * Handles unexpired/remainder phrasings (for example `AUDITOR - SEAT 2 (1 YEAR REMAINS) - 3 YEARS`
 * or `SELECT BOARD 1 YEAR OF A 2 YEAR TERM - 2 YEARS`) conservatively so unexpired terms never
 * receive the longer base-term end date.
 */
export function parseVtContestTermYears(contestTitle: string): number | null {
  const text = words(contestTitle);
  if (text === '') return null;

  const trailingMatch = /-\s*(\d+)\s*YEARS?\s*$/iu.exec(text);
  const trailingYears = parseSmallTermNumber(trailingMatch?.[1]);

  const remainderPatterns: readonly RegExp[] = [
    /\b(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?\s*(?:\/|\s|-)?\s*(?:years?|yrs?\.?)\s+(?:remains?|remaining)\b/iu,
    /\b(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?\s*(?:\/|\s|-)?\s*(?:years?|yrs?\.?)\s+of\s+(?:an?\s+)?(?:unexpired\s+)?(?:one|two|three|four|five|six|\d+)[-\s]*(?:year|yr)s?\b/iu,
    /\b(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?\s*(?:\/|\s|-)?\s*(?:years?|yrs?\.?)\s+unexpired\b/iu,
    /\bremainder\s+of\s+[^-]{0,40}-\s*(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?\s*(?:years?|yrs?\.?)/iu,
  ];
  for (const pattern of remainderPatterns) {
    const match = pattern.exec(text);
    const remYears = parseSmallTermNumber(match?.[1]);
    if (remYears !== null) {
      return trailingYears !== null ? Math.min(remYears, trailingYears) : remYears;
    }
  }

  if (trailingYears !== null) return trailingYears;

  const inlineMatch = /\b(\d+)\s*(?:-\s*|\/\s*)?(?:years?|yrs?\.?)\b/iu.exec(text);
  return parseSmallTermNumber(inlineMatch?.[1]);
}

const EXCLUDED_JURISDICTION_CONTEST_RE =
  /\b(?:village|fire\s+district|water\s+(?:district|commissioner)|sewer|prudential|industrial\s+development|corporation|library\s+trustee|cemetery|planning\s+commission|zoning|conservation|delinquent\s+tax|collector\s+of|constable|grand\s+juror|town\s+agent|road\s+commissioner|tree\s+warden|trustee\s+of\s+public\s+funds|inspector|ward\s+clerk|alderman|aldermen)\b/iu;

const NON_TOWN_ROW_QUALIFIER_RE =
  /\b(?:school|union|unified|district|ward|village|fire|water|sewer|mauhs|svrts|wsesd|assistant|deputy)\b/iu;

function extractSeatLabel(title: string): string | null {
  const seatMatch = /\b(?:seat|position)\s*#?\s*(\d+)\b/iu.exec(title);
  if (seatMatch?.[1] !== undefined) return `Seat ${seatMatch[1]}`;
  const hashMatch = /#\s*(\d+)\b/u.exec(title);
  if (hashMatch?.[1] !== undefined && !/\bdistrict\s*#\s*\d+/iu.test(title)) {
    return `Seat ${hashMatch[1]}`;
  }
  return null;
}

function extractNamedSchoolDistrict(contestTitle: string, townBase: string): string {
  const cleaned = words(contestTitle)
    .replace(/\s*-\s*\d+\s*YEARS?\s*$/iu, '')
    .replace(/\b(?:1|2|3|4|5)\s*(?:yr|year)s?\b.*$/iu, '')
    .trim();

  const fullDistrictMatch =
    /^([A-Z0-9][A-Za-z0-9'.&#\s-]{2,80}?\b(?:UNIFIED\s+UNION|MODIFIED\s+UNIFIED\s+UNION|UNIFIED|UNION)?\s*SCHOOL\s+DISTRICT(?:\s*#?\s*\d+)?)\b/iu.exec(
      cleaned,
    );
  if (fullDistrictMatch?.[1] !== undefined) {
    const candidate = titleCasePlace(fullDistrictMatch[1]);
    if (!/^(?:Town\s+)?School\s+District$/iu.test(candidate)) {
      return candidate;
    }
  }

  const unifiedPrefixMatch =
    /^([A-Z][A-Za-z'.&\s-]{2,60}?\b(?:UNIFIED\s+UNION|UNIFIED))\s+(?:SCHOOL\s+)?DIRECTOR\b/iu.exec(
      cleaned,
    );
  if (unifiedPrefixMatch?.[1] !== undefined) {
    return `${titleCasePlace(unifiedPrefixMatch[1])} School District`;
  }

  const townNamedMatch = /^([A-Z][A-Za-z'.&\s-]{2,40}?)\s+SCHOOL\s+(?:DIRECTOR|BOARD)\b/iu.exec(
    cleaned,
  );
  if (
    townNamedMatch?.[1] !== undefined &&
    !/^(?:TOWN|UNIFIED|UNION|BOARD\s+OF)$/iu.test(townNamedMatch[1].trim())
  ) {
    return `${titleCasePlace(townNamedMatch[1])} School District`;
  }

  return `${townBase} School District`;
}

/**
 * Classifies a Vermont town meeting contest title into one (or two, for combined Town
 * Clerk/Treasurer) canonical target offices: Selectboard, Town Clerk, Town Treasurer, Lister,
 * Town Auditor, Town Moderator, or School Director.
 */
export function classifyVtTownContest(
  contestTitle: string,
  townRaw: string,
): readonly VtClassifiedOffice[] {
  const title = words(contestTitle);
  if (title === '') return [];
  const unit = normalizeVtTownUnit(townRaw);
  if (unit === null) return [];

  // Selectboard (including combined "SELECT PERSON & TRUSTEE OF PUBLIC FUNDS" where Selectboard is the primary board)
  if (
    /\b(?:select\s*board|select\s*(?:person|persons|man|woman|men))\b/iu.test(title) &&
    !/\b(?:village|fire\s+district|water\s+district|school)\b/iu.test(title)
  ) {
    return [
      {
        officeTitle: 'Selectboard',
        bodyName: 'Selectboard',
        seat: extractSeatLabel(title),
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // School Director / School Board / Board of School Commissioners
  if (
    /\b(?:school\s+(?:director|directors|board|commissioner|commissioners)|board\s+of\s+school\s+(?:directors|commissioners)|unified\s+union\s+(?:school\s+(?:district\s+)?)?(?:director|board\s+of\s+directors)|school\s+district\s+(?:(?:#?\d+\s*-\s*)?director|board\s+of\s+directors))\b/iu.test(
      title,
    ) &&
    !/\b(?:clerk|treasurer|moderator|industrial|water|sewer|fire)\b/iu.test(title)
  ) {
    const districtName = extractNamedSchoolDistrict(title, unit.baseName);
    return [
      {
        officeTitle: 'School Director',
        bodyName: 'Board of School Directors',
        seat: extractSeatLabel(title),
        unitName: districtName,
        unitKind: 'school_district',
      },
    ];
  }

  // Exclude non-target local offices, villages, and special districts before matching row officers.
  if (EXCLUDED_JURISDICTION_CONTEST_RE.test(title)) return [];

  // Combined Town Clerk / Treasurer
  if (
    /\bclerk\s*(?:\/|&|and)\s*treasurer\b/iu.test(title) &&
    !NON_TOWN_ROW_QUALIFIER_RE.test(title)
  ) {
    const prefix = unit.kind === 'city' ? 'City' : 'Town';
    return [
      {
        officeTitle: `${prefix} Clerk`,
        bodyName: null,
        seat: null,
        unitName: unit.name,
        unitKind: unit.kind,
      },
      {
        officeTitle: `${prefix} Treasurer`,
        bodyName: null,
        seat: null,
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // Town Clerk
  if (/\b(?:town\s+)?clerk\b/iu.test(title) && !NON_TOWN_ROW_QUALIFIER_RE.test(title)) {
    return [
      {
        officeTitle: unit.kind === 'city' ? 'City Clerk' : 'Town Clerk',
        bodyName: null,
        seat: null,
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // Town Treasurer
  if (/\b(?:town\s+)?treasurer\b/iu.test(title) && !NON_TOWN_ROW_QUALIFIER_RE.test(title)) {
    return [
      {
        officeTitle: unit.kind === 'city' ? 'City Treasurer' : 'Town Treasurer',
        bodyName: null,
        seat: null,
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // Lister
  if (/\blisters?\b/iu.test(title) && !NON_TOWN_ROW_QUALIFIER_RE.test(title)) {
    return [
      {
        officeTitle: 'Lister',
        bodyName: null,
        seat: extractSeatLabel(title),
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // Auditor
  if (/\bauditors?\b/iu.test(title) && !NON_TOWN_ROW_QUALIFIER_RE.test(title)) {
    return [
      {
        officeTitle: 'Town Auditor',
        bodyName: null,
        seat: extractSeatLabel(title),
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  // Town Moderator
  if (/\bmoderator\b/iu.test(title) && !NON_TOWN_ROW_QUALIFIER_RE.test(title)) {
    return [
      {
        officeTitle: 'Town Moderator',
        bodyName: null,
        seat: null,
        unitName: unit.name,
        unitKind: unit.kind,
      },
    ];
  }

  return [];
}

/**
 * Filters Vermont's `elections.json` index to spring local town meetings (March–June, starting
 * 2026) on or before `readOn`.
 */
export function parseVtTownMeetingsIndex(
  payload: unknown,
  readOn: string,
): readonly VtTownElectionEntry[] | null {
  if (!Array.isArray(payload)) return null;
  if (!ISO_DATE_RE.test(readOn)) return null;

  const entries: VtTownElectionEntry[] = [];
  const seenGuids = new Set<string>();

  for (const item of payload) {
    const parsed = ElectionIndexItemSchema.safeParse(item);
    if (!parsed.success) continue;
    const row = parsed.data;
    const guid = row.electionGuid.trim().toLowerCase();
    if (!UUID_RE.test(guid) || seenGuids.has(guid)) continue;
    if (row.isStateWideElection === true || row.isGeneralElection === true) continue;
    if ((row.electionTypeCode ?? '').toUpperCase() === 'PGS') continue;

    const town = words(row.town ?? '');
    if (town === '') continue;

    const dateIso = (row.electionDate ?? '').trim().slice(0, 10);
    if (!ISO_DATE_RE.test(dateIso)) continue;
    const year = Number(dateIso.slice(0, 4));
    const monthDay = dateIso.slice(5);
    if (year < 2026 || monthDay < '03-01' || monthDay > '06-30') continue;
    if (dateIso > readOn) continue;

    seenGuids.add(guid);
    entries.push({
      electionGuid: guid,
      electionName: words(row.electionName ?? 'Town Meeting'),
      electionDate: dateIso,
      town,
      url: `${VT_TOWN_MEETINGS_BASE_URL}${guid}-t.json`,
    });
  }

  entries.sort(
    (a, b) =>
      a.electionDate.localeCompare(b.electionDate) ||
      a.town.localeCompare(b.town) ||
      a.electionGuid.localeCompare(b.electionGuid),
  );
  return entries;
}

export type ParseVtTownResultsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly skippedNoWinnerMarks: boolean;
};

/**
 * Parses one Vermont `<electionGuid>-t.json` town meeting result file into `DirectoryRow` records.
 * Keeps ONLY candidates with `isWinner: true` and positive votes (`vc > 0`), skips files without
 * any winner marks cleanly, and drops any term whose computed `termEnd` precedes `readOn`.
 */
export function parseVtTownMeetingResults(
  payload: unknown,
  opts: {
    readonly town: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParseVtTownResultsResult | null {
  const parsed = TownResultsPayloadSchema.safeParse(payload);
  if (!parsed.success) return null;

  const contests = parsed.data.d.flatMap((section) => section.o ?? []);
  const candidateContests = contests.filter(
    (contest) => contest.bq === null || contest.bq === undefined,
  );
  if (candidateContests.length === 0) {
    return { rows: [], droppedContact: 0, unread: 0, skippedNoWinnerMarks: false };
  }

  let anyWinnerMarkInFile = false;
  for (const contest of candidateContests) {
    for (const cs of contest.cs ?? []) {
      for (const cand of [...(cs.rc ?? []), ...(cs.wc ?? [])]) {
        if (cand.isWinner === true) {
          anyWinnerMarkInFile = true;
          break;
        }
      }
      if (anyWinnerMarkInFile) break;
    }
    if (anyWinnerMarkInFile) break;
  }

  if (!anyWinnerMarkInFile) {
    return { rows: [], droppedContact: 0, unread: 0, skippedNoWinnerMarks: true };
  }

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  for (const contest of candidateContests) {
    const contestTitle = words(contest.on ?? '');
    if (contestTitle === '') continue;

    const townName = words(contest.tn ?? '') || opts.town;
    const classified = classifyVtTownContest(contestTitle, townName);
    if (classified.length === 0) continue;

    const termYears = parseVtContestTermYears(contestTitle);
    if (termYears === null) {
      unread += 1;
      continue;
    }
    const termEnd = vtTownMeetingTermEnd(opts.electionDate, termYears);
    if (termEnd === null || termEnd < opts.readOn) {
      continue;
    }

    const candidates = (contest.cs ?? []).flatMap((cs) => [...(cs.rc ?? []), ...(cs.wc ?? [])]);
    const winners = candidates.filter(
      (cand) => cand.isWinner === true && typeof cand.vc === 'number' && cand.vc > 0,
    );
    if (winners.length === 0) continue;

    for (const winner of winners) {
      const formatted = formatVtCandidateName(winner.cn ?? '');
      if (formatted === null) {
        unread += 1;
        continue;
      }
      const holder = holderName(formatted);
      if (holder === null || holder.first === null || holder.last === null) {
        unread += 1;
        continue;
      }

      for (const office of classified) {
        const dedupKey = [
          office.unitKind,
          office.unitName.toLowerCase(),
          office.officeTitle.toLowerCase(),
          (office.seat ?? '').toLowerCase(),
          holder.full.toLowerCase(),
          termEnd,
        ].join('|');
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const quote = `${townName} (${opts.electionDate}) … ${contestTitle} … ${holder.full} (${String(winner.vc)} votes, winner)`;
        rawRows.push(
          directoryRow({
            directory: VT_TOWN_MEETINGS.key,
            unit: {
              state: 'VT',
              name: office.unitName,
              kind: office.unitKind,
              county: null,
            },
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            seat: office.seat,
            holder,
            termStart: opts.electionDate,
            termEnd,
            termYears,
            selection: 'elected',
            electionMonth: 3,
            sourceUrl: opts.sourceUrl,
            quote,
            readOn: opts.readOn,
            asOf: opts.electionDate,
          }),
        );
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    skippedNoWinnerMarks: false,
  };
}

/** Reads Vermont spring town meeting election results from the Secretary of State JSON feed. */
export async function readVtTownMeetings(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_TOWN_MEETINGS.key;
  const indexFetched = await fetchBody(ctx, VT_TOWN_MEETINGS_INDEX_URL, {
    class: 'adapter',
    maxBytes: INDEX_MAX_BYTES,
    state: 'VT',
  });
  if (indexFetched.kind !== 'ok') return readFailure(directory, indexFetched);

  let indexPayload: unknown;
  try {
    indexPayload = JSON.parse(Buffer.from(indexFetched.bytes).toString('utf8'));
  } catch {
    return { kind: 'format', directory, url: VT_TOWN_MEETINGS_INDEX_URL };
  }

  const elections = parseVtTownMeetingsIndex(indexPayload, ctx.today);
  if (elections === null) {
    return { kind: 'format', directory, url: VT_TOWN_MEETINGS_INDEX_URL };
  }

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const globalDedup = new Set<string>();
  let documents = 1;
  let droppedContact = 0;
  let unread = 0;

  for (const election of elections) {
    const fetched = await fetchBody(ctx, election.url, {
      class: 'adapter',
      maxBytes: TOWN_FILE_MAX_BYTES,
      state: 'VT',
    });
    if (fetched.kind !== 'ok') {
      if (fetched.kind === 'deferred') {
        if (rows.length === 0) return { kind: 'deferred', directory };
        break;
      }
      if (fetched.kind === 'refused') refused.push(election.url);
      else failed.push(election.url);
      continue;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(fetched.bytes).toString('utf8'));
    } catch {
      failed.push(election.url);
      continue;
    }

    const parsed = parseVtTownMeetingResults(payload, {
      town: election.town,
      electionDate: election.electionDate,
      sourceUrl: election.url,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(election.url);
      continue;
    }

    documents += 1;
    droppedContact += parsed.droppedContact;
    unread += parsed.unread;

    for (const row of parsed.rows) {
      const key = [
        row.unit.kind ?? '',
        row.unit.name.toLowerCase(),
        (row.officeTitle ?? '').toLowerCase(),
        (row.seat ?? '').toLowerCase(),
        (row.holder?.full ?? '').toLowerCase(),
        row.termEnd ?? '',
      ].join('|');
      if (globalDedup.has(key)) continue;
      globalDedup.add(key);
      rows.push(row);
    }
  }

  rows.sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.seat ?? '').localeCompare(b.seat ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
