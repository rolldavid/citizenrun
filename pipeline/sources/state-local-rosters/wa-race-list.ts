// Washington State List of Scheduled Races (`https://voter.votewa.gov/ScheduledRaces.aspx?y=YEAR`)
// directory and seat-calendar reader covering the 2026-2032 election cycle.
//
// Safeguards enforced at parse and merge:
// 1. Excludes federal races (President, U.S. Senate, U.S. House), Precinct Committee Officers,
//    and Charter Review Commissions.
// 2. Joins districts to Census units by `(lead_county, kind, district_number/name)` using
//    `data/wa-list-district-to-census.csv` with kind-first matching so a city ("City of Port
//    Townsend") can never join a port ("Port of Port Townsend") and numbered districts never
//    collide across counties.
// 3. Enforces statutory handover / term-start dates: winners of November 2026 (or any race whose
//    term has not yet begun on `readOn`) are never emitted as sitting holders before their first
//    day of term (January 1 for county/city/PUD/special districts under RCW 29A.60.280; second
//    Monday in January for legislature, state/superior/district courts, and Seattle Municipal
//    Court under RCW 2.08.070, RCW 3.34.070, RCW 35.20.150, Wash. Const. art. II sec. 5).
// 4. Never assumes a 4-year cycle for port districts: WA ports serve 6-year or 4-year terms as
//    printed in the `Term` column, and next election dates come directly from the scheduled year.
// 5. Distinguishes "Short & Full" (appointee signal; `DirectoryRow.selection` is only set to
//    `'appointed'` when corroborated by a county list, never from the state list alone),
//    "Unexpired" (early vote that never shifts the regular election cycle), "Vacant" (preserved
//    as a structured vacancy answer), and blank (unknown).
// 6. Deduplicates case-variant duplicate district spellings and repeated multi-year rows while
//    retaining all regular scheduled election years, and reconciles against WA PDC disclosure
//    rows seat-by-seat by later first day (`since` / `termStart`) rather than whole-board scrape
//    date.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { middleConflict, parseName, suffixConflict } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import {
  VOTEWA_SCHEDULED_RACES,
  VOTEWA_SCHEDULED_RACES_YEARS,
  scheduledYearUrl,
} from '../../collect/recipes/named/aspnet.ts';
import { indexRawFilings, snapshotsOfDay } from '../../filings/raw-snapshot.ts';
import { aspnetExport } from '../../lib/fetch/recipes/aspnet-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { samePersonName } from '../../stages/derive/moved-seats.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import { byteOrder } from './judicial-helpers-batch2.ts';
import { compatibleGivenName } from './party-table.ts';
import { cleanRows, countsOf, directoryRow, holderName, words } from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['wa-scheduled-races'] as const;

export const WA_RACE_LIST_URL = 'https://voter.votewa.gov/ScheduledRaces.aspx';
export const WA_RACE_LIST_YEARS = VOTEWA_SCHEDULED_RACES_YEARS;

export const WA_RACE_LIST: DirectorySource = {
  key: 'wa-scheduled-races',
  state: 'WA',
  name: 'Washington State List of Scheduled Races (VoteWA 2026-2032)',
  publisher: 'Washington Secretary of State',
  url: WA_RACE_LIST_URL,
  hosts: ['voter.votewa.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.wa.gov/web-sites-privacy-policy',
    sentence: 'Public records of the Washington Secretary of State available under RCW 42.56.070.',
    readOn: '2026-12-25',
  },
  fields: [
    'officeTitle',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'electionYears',
    'asOf',
  ],
  notes:
    'Multi-year VoteWA scheduled-race CSV exports (2026-2032) joined via data/wa-list-district-to-census.csv by lead county, unit kind, and district number. Withholds incoming winners before statutory term start, respects printed 6-year and 4-year port terms, preserves Vacant answers, requires county-list corroboration before marking appointed, and reconciles seat-by-seat against disclosure rows.',
};

const IsoDateSchema = z.iso.date();

export type WaDistrictJoinKind =
  | 'air'
  | 'cemetery'
  | 'city'
  | 'drain'
  | 'fire'
  | 'hospital'
  | 'other'
  | 'park'
  | 'port'
  | 'pud'
  | 'school'
  | 'water';

export type WaDistrictJoinRow = {
  readonly leadCounty: string;
  readonly printedDistrict: string;
  readonly kind: WaDistrictJoinKind;
  readonly joinMethod: string;
  readonly censusUnitKey: string | null;
  readonly censusName: string | null;
  readonly namedSeats: number | null;
};

export type WaDistrictJoinIndex = {
  readonly byExact: ReadonlyMap<string, WaDistrictJoinRow>;
  readonly byCountyKindNumber: ReadonlyMap<string, WaDistrictJoinRow>;
  readonly byCountyKindNorm: ReadonlyMap<string, WaDistrictJoinRow>;
  readonly totalRows: number;
  readonly joinedRows: number;
};

export type WaTermKind = 'regular' | 'unexpired' | 'short_and_full';

export type ParsedWaTerm = {
  readonly termYears: number | null;
  readonly kind: WaTermKind;
  readonly partisan: boolean | null;
};

export type WaScheduledRaceRow = {
  readonly scheduledYear: number;
  readonly district: string;
  readonly leadCounty: string;
  readonly county: string;
  readonly office: string;
  readonly seat: string | null;
  readonly termRaw: string;
  readonly term: ParsedWaTerm;
  readonly incumbentRaw: string;
  readonly isVacant: boolean;
  readonly isShortAndFull: boolean;
  readonly filingFeeRaw: string | null;
  readonly kind: WaDistrictJoinKind | 'county' | 'court' | 'legislature' | 'statewide';
  readonly censusUnitKey: string | null;
  readonly censusName: string | null;
  readonly nextElectionDate: string;
  readonly lastElectionYear: number | null;
  readonly termStartDate: string | null;
  readonly termEndDate: string | null;
  readonly holderWithheldBeforeTermStart: boolean;
  readonly holder: HolderName | null;
};

export type WaSeatCalendarEntry = {
  readonly seatKey: string;
  readonly censusUnitKey: string | null;
  readonly censusName: string | null;
  readonly leadCounty: string;
  readonly district: string;
  readonly kind: WaScheduledRaceRow['kind'];
  readonly office: string;
  readonly seat: string | null;
  readonly termYears: number | null;
  readonly regularYears: readonly number[];
  readonly nextElectionDate: string;
  readonly termStartDate: string | null;
  readonly termEndDate: string | null;
  readonly holder: HolderName | null;
  readonly holderWithheldBeforeTermStart: boolean;
  readonly vacant: boolean;
  readonly shortAndFullAppointeeSignal: boolean;
  readonly hasUnexpiredVote: boolean;
};

export type WaSeatDisclosureCandidate = {
  readonly seatKey: string;
  readonly seatLabel: string | null;
  readonly holderName: string;
  readonly firstDay: string | null;
  readonly source: 'race_list' | 'disclosure';
  /** True when the scheduled race is a Short & Full or Unexpired term (appointee seat). */
  readonly shortOrUnexpired?: boolean | undefined;
  /** Optional ISO date cutoff for the prior seated vote when evaluating short/unexpired races. */
  readonly lastVoteCutoff?: string | undefined;
};

export type WaSeatReconciliationOutcome = {
  readonly seatKey: string;
  readonly seatLabel: string | null;
  readonly status: 'agreed' | 'race_list_wins' | 'disclosure_wins' | 'needs_site_check';
  readonly winner: WaSeatDisclosureCandidate | null;
  readonly runnerUp: WaSeatDisclosureCandidate | null;
};

const FEDERAL_RE =
  /\b(?:president|vice\s+president|u\.?s\.?\s+senat|united\s+states\s+senat|u\.?s\.?\s+rep|united\s+states\s+rep|congressional\s+district)\b/iu;

const SKIP_OFFICE_RE = /\b(?:precinct\s+committee\s+officer|charter\s+review|freeholder)\b/iu;

const COURT_RE =
  /\b(?:supreme\s+court|court\s+of\s+appeals|superior\s+court|district\s+court|municipal\s+court|municipal\s+judge)\b/iu;

const LEGISLATURE_RE = /\b(?:state\s+senator|state\s+representative|legislative\s+district)\b/iu;

const STATEWIDE_OFFICES_RE =
  /\b(?:governor|lieutenant\s+governor|secretary\s+of\s+state|state\s+treasurer|state\s+auditor|attorney\s+general|commissioner\s+of\s+public\s+lands|superintendent\s+of\s+public\s+instruction|insurance\s+commissioner)\b/iu;

const SEATTLE_MUNICIPAL_COURT_RE =
  /\bseattle\b.*\bmunicipal\s+(?:court|judge)\b|\bmunicipal\s+court\b.*\bseattle\b/iu;

const VACANT_RE = /^vacant(?:\s+seat|\s+position)?$/iu;

const VALID_JOIN_KINDS: ReadonlySet<string> = new Set([
  'air',
  'cemetery',
  'city',
  'drain',
  'fire',
  'hospital',
  'other',
  'park',
  'port',
  'pud',
  'school',
  'water',
]);

let cachedJoinIndex: Promise<WaDistrictJoinIndex> | null = null;

/** Computes the Washington general election date (first Tuesday after first Monday in November). */
export function waGeneralElectionDate(year: number): string {
  const nov1Day = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  // First Monday is day 1 if Nov 1 is Mon (1), else 1 + ((8 - nov1Day) % 7).
  const firstMonday = nov1Day === 1 ? 1 : 1 + ((8 - nov1Day) % 7);
  const tuesday = firstMonday + 1;
  return `${String(year)}-11-${String(tuesday).padStart(2, '0')}`;
}

/** Computes the second Monday in January of `year` (RCW 2.08.070, 3.34.070, 35.20.150, Const. art. II §5). */
export function waSecondMondayInJanuary(year: number): string {
  const jan1Day = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const firstMonday = jan1Day === 1 ? 1 : 1 + ((8 - jan1Day) % 7);
  const secondMonday = firstMonday + 7;
  return `${String(year)}-01-${String(secondMonday).padStart(2, '0')}`;
}

/**
 * Computes the statutory first day of term for a Washington office elected in November of
 * `electionYear`.
 */
export function waStatutoryTermStart(
  electionYear: number,
  category: 'county_or_district' | 'legislature_or_court',
): string {
  return category === 'legislature_or_court'
    ? waSecondMondayInJanuary(electionYear + 1)
    : `${String(electionYear + 1)}-01-01`;
}

/**
 * Classifies a VoteWA district string into its strict unit kind, checking explicit city/town
 * prefixes FIRST so `"City of Port Townsend"` is classified as `'city'` and NEVER as `'port'`.
 */
export function classifyWaDistrictKind(
  district: string,
  leadCounty: string,
  office: string,
): WaScheduledRaceRow['kind'] {
  const d = words(district);
  const o = words(office);
  const lowD = d.toLowerCase();
  const lowO = o.toLowerCase();
  const lowLead = words(leadCounty).toLowerCase();

  if (COURT_RE.test(d) || COURT_RE.test(o)) return 'court';
  if (LEGISLATURE_RE.test(d) || LEGISLATURE_RE.test(o)) return 'legislature';
  if (lowLead === 'state' && STATEWIDE_OFFICES_RE.test(o)) return 'statewide';

  // Kind-first guard: explicit City / Town prefix ALWAYS wins over embedded words like "Port".
  if (
    /^(?:city|town)\s+of\b/iu.test(d) ||
    /\b(?:city|town)\s+(?:council|mayor|treasurer)\b/iu.test(o)
  ) {
    return 'city';
  }
  if (/^port\s+of\b|\bport\s+district\b/iu.test(d)) return 'port';
  if (
    /\bschool\s+dist/iu.test(d) ||
    (/\b(?:school\s+)?director\b/iu.test(lowO) && /\bschool\b/iu.test(lowD))
  ) {
    return 'school';
  }
  if (/\bpublic\s+utility\s+dist|\bp\.?u\.?d\.?\b/iu.test(d)) return 'pud';
  if (/\bhospital\s+dist|\bpublic\s+hospital\b/iu.test(d)) return 'hospital';
  if (/\bfire\b|\brfa\b|\bfpd\b/iu.test(d)) return 'fire';
  if (/\bcemetery\b/iu.test(d)) return 'cemetery';
  if (/\b(?:water|sewer|wastewater|utility)\b/iu.test(d)) return 'water';
  if (/\b(?:park|recreation|metropolitan\s+park)\b/iu.test(d)) return 'park';
  if (/\b(?:diking|drainage|flood|irrigation|reclamation)\b/iu.test(d)) return 'drain';
  if (/\bairport\b/iu.test(d)) return 'air';
  if (
    lowD === lowLead ||
    lowD === `${lowLead} county` ||
    /\bcounty\s+(?:commissioner|council|executive|assessor|auditor|clerk|coroner|prosecuting|sheriff|treasurer|director\s+of\s+elections)\b/iu.test(
      o,
    )
  ) {
    return 'county';
  }
  return 'other';
}

function normalizeCountyName(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .trim();
}

function normalizeDistrictKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,#]/g, ' ')
    .replace(/\bno\b/g, ' ')
    .replace(/\bdist\b/g, 'district')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDistrictNumber(raw: string): string | null {
  const m = /(?:district|dist\.?|no\.?|#|-)\s*0*([0-9]+[a-z]?)\b/iu.exec(raw);
  if (m?.[1] !== undefined) return m[1].toLowerCase();
  const tail = /\b0*([0-9]+[a-z]?)$/iu.exec(words(raw));
  return tail?.[1]?.toLowerCase() ?? null;
}

/** Parses `data/wa-list-district-to-census.csv` into county+kind-scoped lookup tables. */
export function parseWaDistrictJoinCsv(csvText: string): WaDistrictJoinIndex {
  const rawRows = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    bom: true,
  }) as readonly Record<string, string>[];

  const byExact = new Map<string, WaDistrictJoinRow>();
  const byCountyKindNumber = new Map<string, WaDistrictJoinRow>();
  const countyKindNumberConflicts = new Set<string>();
  const byCountyKindNorm = new Map<string, WaDistrictJoinRow>();
  let totalRows = 0;
  let joinedRows = 0;

  for (const r of rawRows) {
    const leadCounty = words(r['lead_county'] ?? '');
    const printedDistrict = words(r['printed_district'] ?? '');
    const kindRaw = words(r['kind'] ?? '').toLowerCase();
    if (leadCounty === '' || printedDistrict === '' || !VALID_JOIN_KINDS.has(kindRaw)) continue;

    const kind = kindRaw as WaDistrictJoinKind;
    const joinMethod = words(r['join'] ?? 'none');
    const censusNum = words(r['census_unit'] ?? '');
    const censusUnitKey = /^\d+$/.test(censusNum) ? `census:${censusNum}` : null;
    const censusName = words(r['census_name'] ?? '') || null;
    const seatsRaw = words(r['named_seats'] ?? '');
    const namedSeats = /^\d+$/.test(seatsRaw) ? Number(seatsRaw) : null;

    const row: WaDistrictJoinRow = {
      leadCounty,
      printedDistrict,
      kind,
      joinMethod,
      censusUnitKey,
      censusName,
      namedSeats,
    };
    totalRows += 1;
    if (censusUnitKey !== null) joinedRows += 1;

    const countyKey = normalizeCountyName(leadCounty);
    const exactKey = `${countyKey}|${kind}|${printedDistrict.toLowerCase()}`;
    byExact.set(exactKey, row);

    const normKey = `${countyKey}|${kind}|${normalizeDistrictKey(printedDistrict)}`;
    if (!byCountyKindNorm.has(normKey)) {
      byCountyKindNorm.set(normKey, row);
    }

    const num = extractDistrictNumber(printedDistrict);
    if (num !== null && censusUnitKey !== null) {
      const ckn = `${countyKey}|${kind}|${num}`;
      if (
        byCountyKindNumber.has(ckn) &&
        byCountyKindNumber.get(ckn)?.censusUnitKey !== censusUnitKey
      ) {
        countyKindNumberConflicts.add(ckn);
      } else {
        byCountyKindNumber.set(ckn, row);
      }
    }
  }

  for (const conflictKey of countyKindNumberConflicts) {
    byCountyKindNumber.delete(conflictKey);
  }

  return { byExact, byCountyKindNumber, byCountyKindNorm, totalRows, joinedRows };
}

/** Loads `data/wa-list-district-to-census.csv` once per process. */
export function loadWaDistrictJoinIndex(root: string = repoRoot()): Promise<WaDistrictJoinIndex> {
  if (root === repoRoot() && cachedJoinIndex !== null) {
    return cachedJoinIndex;
  }
  const filePath = join(root, 'data', 'wa-list-district-to-census.csv');
  const promise = readFile(filePath, 'utf8').then((text) => parseWaDistrictJoinCsv(text));
  if (root === repoRoot()) {
    cachedJoinIndex = promise;
  }
  return promise;
}

/**
 * Joins a VoteWA `(leadCounty, printedDistrict, kind)` triple against the Census join index.
 * Strictly respects unit `kind` and `leadCounty` so cities never join ports and numbered districts
 * never cross county lines.
 */
export function lookupWaDistrictCensus(
  index: WaDistrictJoinIndex,
  leadCounty: string,
  printedDistrict: string,
  kind: WaScheduledRaceRow['kind'],
): WaDistrictJoinRow | null {
  if (!VALID_JOIN_KINDS.has(kind)) return null;
  const countyKey = normalizeCountyName(leadCounty);
  const exact = index.byExact.get(`${countyKey}|${kind}|${words(printedDistrict).toLowerCase()}`);
  if (exact !== undefined) return exact;

  const norm = index.byCountyKindNorm.get(
    `${countyKey}|${kind}|${normalizeDistrictKey(printedDistrict)}`,
  );
  if (norm !== undefined) return norm;

  // Number fallback ONLY within the exact same county and kind (and only when unambiguous).
  const num = extractDistrictNumber(printedDistrict);
  if (num !== null) {
    const byNum = index.byCountyKindNumber.get(`${countyKey}|${kind}|${num}`);
    if (byNum !== undefined) return byNum;
  }
  return null;
}

/** Parses VoteWA's `Term` column (e.g. `"6-year Regular term, Nonpartisan"`, `"4-year Short & Full term, Nonpartisan"`). */
export function parseWaTermField(raw: string): ParsedWaTerm {
  const text = words(raw);
  const yearsMatch = /\b(\d+)\s*-?\s*year\b/iu.exec(text);
  const termYears = yearsMatch?.[1] !== undefined ? Number(yearsMatch[1]) : null;
  const kind: WaTermKind = /\bshort\s*(?:&|and)\s*full\b/iu.test(text)
    ? 'short_and_full'
    : /\bunexpired\b/iu.test(text)
      ? 'unexpired'
      : 'regular';
  const partisan = /\bnon-?partisan\b/iu.test(text)
    ? false
    : /\bpartisan\b/iu.test(text)
      ? true
      : null;
  return { termYears, kind, partisan };
}

const ENTITY_DISTRICT_PREFIX_RE =
  /^(?:(?:county|public|rural|regional|metropolitan|fire(?:\s+protection)?|hospital|cemetery|park(?:\s*(?:&|and)\s*recreation)?|port|public\s+utility|utility|water(?:\s*(?:&|and)\s*sewer)?|sewer|school|irrigation|drainage|diking|flood|airport|library|pool)\s+)+dist(?:rict)?\.?\s*(?:no\s*\.?|#)?\s*0*[0-9]+[a-z]?\b[\s,;:-]*/iu;

/**
 * Normalizes a VoteWA seat/position label from the `Office` column.
 *
 * Strips leading entity-district numbers (e.g. `"Hospital District 1 Commissioner Pos. #2"`,
 * `"Fire District No. 1 Commissioner No. 3"`) so an entity's district number is never mistaken
 * for a seat label, and recognizes `Position`/`Pos.`/`Seat`/`Dept.`, `Ward`, `At-Large`,
 * `#N`/`No. N`, explicit subdistricts (`Commissioner District N`, `Director Dist. N`,
 * `Council Residency District N`, `Subdivision N`), and numbered role suffixes (`Council 4`,
 * `Commissioner (2)`).
 */
export function extractWaSeatLabel(office: string): string | null {
  const clean = words(office);
  const stripped = clean.replace(ENTITY_DISTRICT_PREFIX_RE, '').trim() || clean;

  // 1. At-Large seats (including numbered forms like "Director At-Large No. 1",
  //    "SCHOOL DIRECTOR #04 At Large", "At Large- AL#1", "School Director AL5").
  if (/\bat[\s-]+large\b|\bal#?\s*0*[0-9]+\b|\b[0-9]+\s+al\b/iu.test(stripped)) {
    const numMatch =
      /(?:(?:\bpos(?:i?tion|\.)?|\bseat|\bno\s*\.?|\bnumber|\bal#?)\s*|#)\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
        stripped,
      );
    if (numMatch?.[1] !== undefined) {
      return `At-Large ${numMatch[1].toUpperCase()}`;
    }
    const afterAtLarge = /\bat[\s-]+large[\s,;-]*(?:\(?0*([0-9]+[a-z]?)\)?|\(?([a-z])\)?)\b/iu.exec(
      stripped,
    );
    if (afterAtLarge !== null) {
      const token = afterAtLarge[1] ?? afterAtLarge[2];
      if (token !== undefined) return `At-Large ${token.toUpperCase()}`;
    }
    const trailingAl = /\b0*([0-9]+)\s+al\b/iu.exec(stripped);
    if (trailingAl?.[1] !== undefined) {
      return `At-Large ${trailingAl[1].toUpperCase()}`;
    }
    return 'At-Large';
  }

  // 2. Explicit Position / Pos. / Seat / Dept. / Department (handles "Pos (2)", "Postion 1"),
  //    preserving a preceding Ward or Subdistrict qualifier so multi-ward/district positions
  //    such as "Council Ward 1 Position 1" and "Council Ward 2 Position 1" stay distinct.
  const pos =
    /\b(?:pos(?:i?tion|\.)?|seat|dept\.?|department)\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
      stripped,
    );
  if (pos?.[1] !== undefined) {
    const beforePos = stripped.slice(0, pos.index);
    const wardPrefix = /\bward\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
      beforePos,
    );
    if (wardPrefix?.[1] !== undefined) {
      return `Ward ${wardPrefix[1]} Position ${pos[1]}`;
    }
    const distPrefix =
      /\b(?:(?:residency|commissioner|director|council|sub-?)\s+)?dist(?:rict)?\.?\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
        beforePos,
      );
    if (distPrefix?.[1] !== undefined) {
      return `District ${distPrefix[1]} Position ${pos[1]}`;
    }
    return `Position ${pos[1]}`;
  }

  // 3. Explicit Ward.
  const ward = /\bward\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(stripped);
  if (ward?.[1] !== undefined) {
    return `Ward ${ward[1]}`;
  }

  // 4. Explicit Subdistrict / Commissioner District / Director District / Residency District / Subdivision.
  const subDist =
    /\b(?:(?:county\s+)?commissioner|director|council(?:\s*member|member|man|woman|person)?|sub)[\s,;:-]+(?:(?:residency\s+)?dist(?:rict)?\.?|subdivision)\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
      stripped,
    );
  if (subDist?.[1] !== undefined) {
    return `District ${subDist[1]}`;
  }
  const explicitSub =
    /\b(?:sub-?dist(?:rict)?\.?|subdivision|residency\s+dist(?:rict)?\.?)\s*(?:no\s*\.?|number|#)?\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(
      stripped,
    );
  if (explicitSub?.[1] !== undefined) {
    return `District ${explicitSub[1]}`;
  }

  // 5. Explicit Number ("Council #4", "Commissioner No. 3", "Columbia County Commissioner No .2").
  const numOnly = /(?:(?:\bno\s*\.?|\bnumber)\s*|#)\s*\(?0*([0-9]+[a-z]?)\)?\b/iu.exec(stripped);
  if (numOnly?.[1] !== undefined) {
    return `Position ${numOnly[1]}`;
  }

  // 6. Parenthesized or trailing bare number after a role word ("Council (4)", "Commissioner 3",
  //    "PUD Comm (1)", "Judge - District Court 1", "Cemetery Commissioner 2 (San Juan)").
  const roleNum =
    /\b(?:council(?:\s*member|member|man|woman|person)?|comm(?:issioner|\.)?|director|trustee|supervisor|judge|district\s+court)\s*\(?0*([0-9]+[a-z]?)\)?(?:\s*\([^)]+\))?$/iu.exec(
      stripped,
    );
  if (roleNum?.[1] !== undefined) {
    return `Position ${roleNum[1]}`;
  }

  return null;
}

function termStartCategoryFor(
  kind: WaScheduledRaceRow['kind'],
  district: string,
  office: string,
): 'county_or_district' | 'legislature_or_court' {
  if (kind === 'legislature' || kind === 'court' || kind === 'statewide') {
    return 'legislature_or_court';
  }
  if (SEATTLE_MUNICIPAL_COURT_RE.test(`${district} ${office}`)) {
    return 'legislature_or_court';
  }
  return 'county_or_district';
}

function toDirectoryUnitKind(kind: WaScheduledRaceRow['kind']): DirectoryUnitKind | null {
  switch (kind) {
    case 'county':
      return 'county';
    case 'city':
      return 'city';
    case 'school':
      return 'school_district';
    case 'air':
    case 'cemetery':
    case 'drain':
    case 'fire':
    case 'hospital':
    case 'other':
    case 'park':
    case 'port':
    case 'pud':
    case 'water':
      return 'special_district';
    case 'court':
    case 'legislature':
    case 'statewide':
      return null;
  }
}

/**
 * Parses one year's VoteWA ScheduledRaces CSV export into structured rows, applying:
 * - federal, PCO, and charter-review exclusions;
 * - county+kind-scoped Census joining via `joinIndex`;
 * - printed term lengths (never assuming 4 years for port districts);
 * - statutory term-start handover guards (never showing a November 2026 winner before its first
 *   day of term on `readOn`);
 * - explicit `Vacant` preservation vs blank unknown.
 */
export function parseWaRaceListCsv(
  csvText: string,
  options: {
    readonly scheduledYear: number;
    readonly readOn: string;
    readonly joinIndex?: WaDistrictJoinIndex | undefined;
  },
): readonly WaScheduledRaceRow[] {
  if (!IsoDateSchema.safeParse(options.readOn).success) {
    throw new RangeError('readOn must be an ISO date (YYYY-MM-DD)');
  }
  const rawRows = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    bom: true,
  }) as readonly Record<string, string>[];

  const rows: WaScheduledRaceRow[] = [];
  const rowIndexByKey = new Map<string, number>();

  for (const raw of rawRows) {
    const district = words(raw['District'] ?? '');
    const leadCounty = words(raw['Lead County'] ?? '');
    const county = words(raw['County'] ?? leadCounty);
    const office = words(raw['Office'] ?? '');
    const termRaw = words(raw['Term'] ?? '');
    const incumbentRaw = words(raw['Incumbent'] ?? '');
    const filingFeeRaw = words(raw['Filing Fee'] ?? '') || null;

    if (district === '' || office === '') continue;
    const combined = `${district} ${office}`;
    if (FEDERAL_RE.test(combined) || SKIP_OFFICE_RE.test(combined)) continue;

    const kind = classifyWaDistrictKind(district, leadCounty, office);
    const seat = extractWaSeatLabel(office);
    const term = parseWaTermField(termRaw);

    // Deduplicate case-variant duplicate districts within the same year (King, Cowlitz, Thurston),
    // while keeping distinct regular term lengths on unnumbered At-Large seats (e.g. Ritzville
    // 2-year vs 4-year At-Large) separate. Never let an Unexpired row create a duplicate seat key.
    const unnumberedAtLargeTermPart =
      seat === 'At-Large' && term.kind === 'regular' && term.termYears !== null
        ? `${String(term.termYears)}yr`
        : '';
    const dedupeKey = [
      normalizeCountyName(leadCounty),
      kind,
      normalizeDistrictKey(district),
      office.toLowerCase(),
      (seat ?? '').toLowerCase(),
      unnumberedAtLargeTermPart,
    ].join('|');
    const existingIdx = rowIndexByKey.get(dedupeKey);
    if (existingIdx !== undefined) {
      // Kahlotus duplicate guard: if the earlier duplicate row had a blank incumbent and the
      // later duplicate row carries a named incumbent, keep the named row rather than the blank
      // (and never turn the duplicate blank row into a vacancy).
      const prev = rows[existingIdx];
      if (
        prev !== undefined &&
        prev.incumbentRaw === '' &&
        !prev.isVacant &&
        incumbentRaw !== '' &&
        !VACANT_RE.test(incumbentRaw)
      ) {
        const replacement = holderName(incumbentRaw);
        rows[existingIdx] = {
          ...prev,
          incumbentRaw,
          holder: prev.holderWithheldBeforeTermStart ? null : replacement,
        };
      }
      continue;
    }

    const joined =
      options.joinIndex !== undefined
        ? lookupWaDistrictCensus(options.joinIndex, leadCounty, district, kind)
        : null;

    const nextElectionDate = waGeneralElectionDate(options.scheduledYear);
    const startCategory = termStartCategoryFor(kind, district, office);

    // Compute the last general election year for this seat by comparing the election date
    // against `readOn` (never by calendar year alone, so Jan 1 of an election year does not
    // treat a November election as already voted).
    let lastElectionYear: number | null = null;
    if (nextElectionDate <= options.readOn) {
      // A race already voted in November: its Incumbent column holds that election's winner.
      lastElectionYear = options.scheduledYear;
    } else if (term.kind === 'regular' && term.termYears !== null) {
      let candidate = options.scheduledYear - term.termYears;
      while (waGeneralElectionDate(candidate) > options.readOn) {
        candidate -= term.termYears;
      }
      lastElectionYear = candidate;
    }

    const termStartDate =
      lastElectionYear !== null ? waStatutoryTermStart(lastElectionYear, startCategory) : null;
    const termEndDate = `${String(options.scheduledYear)}-12-31`;

    const isVacant = VACANT_RE.test(incumbentRaw);
    const isShortAndFull = term.kind === 'short_and_full';

    // Strict handover guard: NEVER show an incoming winner (e.g. November 2026 winner) before the
    // statutory first day of the new term (`termStartDate`).
    const holderWithheldBeforeTermStart = termStartDate !== null && options.readOn < termStartDate;

    let holder: HolderName | null = null;
    if (!isVacant && incumbentRaw !== '' && !holderWithheldBeforeTermStart) {
      holder = holderName(incumbentRaw);
    }

    rowIndexByKey.set(dedupeKey, rows.length);
    rows.push({
      scheduledYear: options.scheduledYear,
      district,
      leadCounty,
      county,
      office,
      seat,
      termRaw,
      term,
      incumbentRaw,
      isVacant,
      isShortAndFull,
      filingFeeRaw,
      kind,
      censusUnitKey: joined?.censusUnitKey ?? null,
      censusName: joined?.censusName ?? null,
      nextElectionDate,
      lastElectionYear,
      termStartDate,
      termEndDate,
      holderWithheldBeforeTermStart,
      holder,
    });
  }

  return rows;
}

function normalizeOfficeKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[–—\u2011]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

function canonicalSeatKey(row: WaScheduledRaceRow): string {
  const unitPart =
    row.censusUnitKey ??
    `${normalizeCountyName(row.leadCounty)}|${row.kind}|${normalizeDistrictKey(row.district)}`;
  const atLargeRegularTerm =
    row.seat === 'At-Large' && row.term.kind === 'regular' && row.term.termYears !== null
      ? `|${String(row.term.termYears)}yr`
      : '';
  return `${unitPart}|${row.kind}|${normalizeOfficeKey(row.office)}${atLargeRegularTerm}`;
}

/**
 * Merges multi-year VoteWA exports (2026-2032) into one deduplicated seat calendar and directory
 * row set:
 * - accumulates all regular election years per seat (never letting an `Unexpired` row corrupt the
 *   regular cycle);
 * - keeps the nearest upcoming scheduled election date (`>= readOn`);
 * - enforces handover withholding for winners whose term has not started on `readOn`;
 * - sets `DirectoryRow.selection = 'appointed'` ONLY when a `"Short & Full"` seat is corroborated
 *   in `corroboratedAppointees` (never from the state list alone);
 * - sets `DirectoryRow.asOf` to the seat's last election date rather than the scrape date so weekly
 *   scrapes cannot overwrite newer appointees from disclosure filings.
 */
export function buildWaRaceListOutput(
  exportsByYear: readonly { readonly year: number; readonly csvText: string }[],
  options: {
    readonly readOn: string;
    readonly sourceUrl?: string | undefined;
    readonly joinIndex?: WaDistrictJoinIndex | undefined;
    /** Optional set of `seatKey` values corroborated as appointed by an official county list. */
    readonly corroboratedAppointees?: ReadonlySet<string> | undefined;
  },
): {
  readonly seats: readonly WaSeatCalendarEntry[];
  readonly rows: readonly DirectoryRow[];
} {
  const sourceUrl = options.sourceUrl ?? WA_RACE_LIST_URL;
  const allParsed: WaScheduledRaceRow[] = [];
  const sortedExports = [...exportsByYear].sort((a, b) => a.year - b.year);
  for (const exp of sortedExports) {
    allParsed.push(
      ...parseWaRaceListCsv(exp.csvText, {
        scheduledYear: exp.year,
        readOn: options.readOn,
        joinIndex: options.joinIndex,
      }),
    );
  }

  const bySeat = new Map<string, WaScheduledRaceRow[]>();
  for (const row of allParsed) {
    const key = canonicalSeatKey(row);
    const list = bySeat.get(key) ?? [];
    list.push(row);
    bySeat.set(key, list);
  }

  const seats: WaSeatCalendarEntry[] = [];
  const directoryRows: DirectoryRow[] = [];

  for (const [seatKey, group] of bySeat) {
    group.sort((a, b) => a.scheduledYear - b.scheduledYear);
    const first = group[0];
    if (first === undefined) continue;

    // Regular cycle years only (Unexpired votes never shift the regular cycle).
    const regularYears = [
      ...new Set(group.filter((r) => r.term.kind === 'regular').map((r) => r.scheduledYear)),
    ].sort((a, b) => a - b);

    // Choose the representative row for next election date (nearest election on/after readOn, else latest).
    const upcoming = group.filter((r) => r.nextElectionDate >= options.readOn);
    const primary = upcoming[0] ?? group[group.length - 1] ?? first;

    // Choose holder row: if ANY row for this seat represents a term not yet started on `readOn`
    // (e.g. a 2026/2030 Nov 2026 winner before Jan 1 or Jan 11 2027), withhold the incoming winner.
    const withheld = group.some((r) => r.holderWithheldBeforeTermStart);
    const vacant = group.some((r) => r.isVacant);
    const shortAndFull = group.some((r) => r.isShortAndFull);
    const hasUnexpiredVote = group.some((r) => r.term.kind === 'unexpired');
    const holderSource = withheld ? null : (group.find((r) => r.holder !== null) ?? null);
    const holder = holderSource?.holder ?? null;

    // Term length: prefer a regular row's printed term years; never guess 4 years for ports.
    const termYears =
      group.find((r) => r.term.kind === 'regular' && r.term.termYears !== null)?.term.termYears ??
      primary.term.termYears;

    const termStartDate =
      holderSource?.termStartDate ??
      group.find((r) => r.termStartDate !== null)?.termStartDate ??
      null;
    const termEndDate =
      group.find((r) => r.term.kind === 'regular' && r.nextElectionDate >= options.readOn)
        ?.termEndDate ?? primary.termEndDate;

    const lastElectionYear =
      holderSource?.lastElectionYear ??
      group.find((r) => r.lastElectionYear !== null)?.lastElectionYear ??
      null;

    seats.push({
      seatKey,
      censusUnitKey: primary.censusUnitKey,
      censusName: primary.censusName,
      leadCounty: primary.leadCounty,
      district: primary.district,
      kind: primary.kind,
      office: primary.office,
      seat: primary.seat,
      termYears,
      regularYears,
      nextElectionDate: primary.nextElectionDate,
      termStartDate,
      termEndDate,
      holder,
      holderWithheldBeforeTermStart: withheld,
      vacant,
      shortAndFullAppointeeSignal: shortAndFull,
      hasUnexpiredVote,
    });

    // Selection: NEVER mark 'appointed' from the state list alone; require county-list corroboration.
    const selection =
      shortAndFull && options.corroboratedAppointees?.has(seatKey) === true ? 'appointed' : null;

    const unitKind = toDirectoryUnitKind(primary.kind);
    const unitName =
      primary.kind === 'court' || primary.kind === 'legislature' || primary.kind === 'statewide'
        ? 'Washington'
        : primary.kind === 'county'
          ? `${primary.leadCounty} County`
          : (primary.censusName ?? primary.district);

    const asOf = lastElectionYear !== null ? waGeneralElectionDate(lastElectionYear) : null;

    const quoteParts = [
      primary.district,
      primary.office,
      primary.termRaw,
      vacant ? 'Vacant' : (holder?.full ?? (withheld ? 'pending term start' : '')),
    ].filter((part) => part !== '');

    directoryRows.push(
      directoryRow({
        directory: WA_RACE_LIST.key,
        unit: {
          state: 'WA',
          name: unitName,
          kind: unitKind,
          county:
            primary.leadCounty !== '' && primary.leadCounty.toLowerCase() !== 'state'
              ? primary.leadCounty
              : null,
        },
        officeTitle: primary.office,
        seat: primary.seat,
        holder,
        selection,
        termStart: withheld ? null : termStartDate,
        termEnd: termEndDate,
        termYears,
        electionMonth: 11,
        electionYears: regularYears.length > 0 ? regularYears : [primary.scheduledYear],
        sourceUrl: scheduledYearUrl(sourceUrl, primary.scheduledYear),
        quote: quoteParts.join(' | '),
        readOn: options.readOn,
        asOf,
      }),
    );
  }

  seats.sort((a, b) => byteOrder(a.seatKey, b.seatKey));
  directoryRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? ''),
  );

  return { seats, rows: directoryRows };
}

function normalizedNameKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sameReconciledPerson(a: string, b: string): boolean {
  if (normalizedNameKey(a) === normalizedNameKey(b)) return true;
  const pa = parseName(a);
  const pb = parseName(b);
  if (samePersonName(pa, pb)) return true;
  return (
    compatibleGivenName(pa, pb) &&
    !suffixConflict(pa.suffix, pb.suffix) &&
    !middleConflict(pa.middle, pb.middle)
  );
}

/**
 * Reconciles Washington state race list seats against Washington PDC disclosure seats
 * **seat by seat** (never whole-board newest scrape date):
 * - When both name the same person on a seat (including standard nickname/formal-name pairs and
 *   two-part surnames via `sameReconciledPerson`) -> `agreed`.
 * - When they name different people on the same seat -> the person with the strictly later first
 *   day (`firstDay` / `since` / `termStart`) wins THAT seat (`disclosure_wins` preserves an
 *   appointee whose start date is after the last election; `race_list_wins` seats a winner elected
 *   after the disclosure holder's start date).
 * - When the race list row is for a short or unexpired term (which has no prior election first
 *   day because the current occupant was appointed to fill a vacancy) and the disclosure holder
 *   began at or before the last seated vote -> `race_list_wins`.
 * - When dates are equal or missing on a disputed seat -> `needs_site_check` (never silently
 *   overwriting a sitting appointee with a weekly scrape timestamp).
 */
export function reconcileWaBoardSeats(
  raceSeats: readonly WaSeatDisclosureCandidate[],
  disclosureSeats: readonly WaSeatDisclosureCandidate[],
  options?: { readonly readOn?: string | undefined },
): readonly WaSeatReconciliationOutcome[] {
  const bySeat = new Map<
    string,
    {
      race?: WaSeatDisclosureCandidate | undefined;
      disclosure?: WaSeatDisclosureCandidate | undefined;
    }
  >();

  for (const seat of raceSeats) {
    const slot = bySeat.get(seat.seatKey) ?? {};
    slot.race = seat;
    bySeat.set(seat.seatKey, slot);
  }
  for (const seat of disclosureSeats) {
    const slot = bySeat.get(seat.seatKey) ?? {};
    slot.disclosure = seat;
    bySeat.set(seat.seatKey, slot);
  }

  const outcomes: WaSeatReconciliationOutcome[] = [];
  for (const [seatKey, pair] of bySeat) {
    const { race, disclosure } = pair;
    if (race !== undefined && disclosure === undefined) {
      outcomes.push({
        seatKey,
        seatLabel: race.seatLabel,
        status: 'race_list_wins',
        winner: race,
        runnerUp: null,
      });
      continue;
    }
    if (disclosure !== undefined && race === undefined) {
      outcomes.push({
        seatKey,
        seatLabel: disclosure.seatLabel,
        status: 'disclosure_wins',
        winner: disclosure,
        runnerUp: null,
      });
      continue;
    }
    if (race === undefined || disclosure === undefined) continue;

    if (sameReconciledPerson(race.holderName, disclosure.holderName)) {
      outcomes.push({
        seatKey,
        seatLabel: race.seatLabel ?? disclosure.seatLabel,
        status: 'agreed',
        winner:
          disclosure.firstDay !== null &&
          (race.firstDay === null || disclosure.firstDay >= race.firstDay)
            ? disclosure
            : race,
        runnerUp: null,
      });
      continue;
    }

    if (race.firstDay !== null && disclosure.firstDay !== null) {
      if (disclosure.firstDay > race.firstDay) {
        outcomes.push({
          seatKey,
          seatLabel: disclosure.seatLabel ?? race.seatLabel,
          status: 'disclosure_wins',
          winner: disclosure,
          runnerUp: race,
        });
        continue;
      }
      if (race.firstDay > disclosure.firstDay) {
        outcomes.push({
          seatKey,
          seatLabel: race.seatLabel ?? disclosure.seatLabel,
          status: 'race_list_wins',
          winner: race,
          runnerUp: disclosure,
        });
        continue;
      }
    }

    if (race.shortOrUnexpired === true && race.firstDay === null && disclosure.firstDay !== null) {
      const cutoff =
        race.lastVoteCutoff ??
        (options?.readOn !== undefined ? `${options.readOn.slice(0, 4)}-01-01` : null);
      if (cutoff !== null && disclosure.firstDay <= cutoff) {
        outcomes.push({
          seatKey,
          seatLabel: race.seatLabel ?? disclosure.seatLabel,
          status: 'race_list_wins',
          winner: race,
          runnerUp: disclosure,
        });
        continue;
      }
    }

    outcomes.push({
      seatKey,
      seatLabel: race.seatLabel ?? disclosure.seatLabel,
      status: 'needs_site_check',
      winner: null,
      runnerUp: null,
    });
  }

  outcomes.sort((a, b) => byteOrder(a.seatKey, b.seatKey));
  return outcomes;
}

const YEAR_PART_RE = /-(\d{4})\.csv$/u;

const SUPERIOR_POSITION_NUM_RE = /\bposition\s*0*(\d+)\b/iu;

function canonicalWaSuperiorDistrictKey(district: string, county: string): string | null {
  const cleaned = words(district)
    .replace(/\s+superior\s+court$/iu, '')
    .replace(/\s+county$/iu, '')
    .trim();
  const raw =
    cleaned !== ''
      ? cleaned
      : words(county)
          .replace(/\s+county$/iu, '')
          .trim();
  if (raw === '') return null;
  const low = raw.toLowerCase();
  if (low.includes('benton') || low.includes('franklin')) return 'Benton and Franklin';
  if (low.includes('ferry') || low.includes('pend oreille') || low.includes('stevens')) {
    return 'Ferry, Pend Oreille and Stevens';
  }
  if (low.includes('asotin') || low.includes('columbia') || low.includes('garfield')) {
    return 'Asotin, Columbia and Garfield';
  }
  if (low.includes('klickitat') || low.includes('skamania')) return 'Klickitat and Skamania';
  if (low.includes('pacific') || low.includes('wahkiakum')) return 'Pacific and Wahkiakum';
  // Title-case each word cleanly (handles uppercase variants like "WHITMAN").
  return raw
    .split(/\s+/u)
    .map((part) =>
      part.length > 0 ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : '',
    )
    .join(' ');
}

/**
 * Extracts sitting Washington Superior Court judge position numbers from VoteWA scheduled-race
 * exports (`districtName -> judgeFullLower -> positionNumber`), respecting the statutory term
 * start guard on `readOn` and preferring the most recent active term when multiple years name a
 * seat.
 */
export function extractWaSuperiorCourtPositions(
  exportsByYear: readonly { readonly year: number; readonly csvText: string }[],
  readOn: string,
): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const byDistrict = new Map<
    string,
    Map<string, { readonly position: number; readonly termStart: string }>
  >();

  const sortedExports = [...exportsByYear].sort((a, b) => a.year - b.year);
  for (const exp of sortedExports) {
    const parsed = parseWaRaceListCsv(exp.csvText, {
      scheduledYear: exp.year,
      readOn,
    });
    for (const row of parsed) {
      if (row.kind !== 'court' || row.holder === null || row.seat === null) continue;
      if (!/\bsuperior\s+court\b/iu.test(`${row.district} ${row.office}`)) continue;
      const posMatch = SUPERIOR_POSITION_NUM_RE.exec(row.seat);
      if (posMatch?.[1] === undefined) continue;
      const position = Number(posMatch[1]);
      if (!Number.isInteger(position) || position < 1) continue;
      const districtKey = canonicalWaSuperiorDistrictKey(row.district, row.county);
      if (districtKey === null) continue;

      const judgeKey = row.holder.full.toLowerCase();
      const termStart = row.termStartDate ?? '';
      let map = byDistrict.get(districtKey);
      if (map === undefined) {
        map = new Map();
        byDistrict.set(districtKey, map);
      }
      const existing = map.get(judgeKey);
      if (existing === undefined || termStart >= existing.termStart) {
        map.set(judgeKey, { position, termStart });
      }
    }
  }

  const result = new Map<string, ReadonlyMap<string, number>>();
  for (const [districtKey, entries] of byDistrict) {
    const positions = new Map<string, number>();
    for (const [judgeKey, entry] of entries) {
      positions.set(judgeKey, entry.position);
    }
    if (positions.size > 0) {
      result.set(districtKey, positions);
    }
  }
  return result;
}

/**
 * Loads Superior Court judge position numbers from the newest stored `wa-scheduled-races`
 * snapshots in `ctx.bucket`. Returns an empty map when no snapshots are stored yet.
 */
export async function loadWaSuperiorCourtPositions(
  ctx: RunContext,
): Promise<ReadonlyMap<string, ReadonlyMap<string, number>>> {
  const exportsByYear = await readStoredExports(ctx);
  if (exportsByYear.length === 0) return new Map();
  return extractWaSuperiorCourtPositions(exportsByYear, ctx.today);
}

/** Loads the newest stored per-year VoteWA ScheduledRaces CSVs from the pipeline bucket. */
async function readStoredExports(
  ctx: RunContext,
): Promise<readonly { readonly year: number; readonly csvText: string }[]> {
  const index = await indexRawFilings(ctx.bucket, 'WA', WA_RACE_LIST.key);
  const days = [...index.keys()].sort();
  if (days.length === 0) return [];
  const latestDay = days[days.length - 1];
  if (latestDay === undefined) return [];
  const snapshots = await snapshotsOfDay(ctx.bucket, index, latestDay);
  const byYear = new Map<number, string>();
  for (const snap of snapshots) {
    const match = YEAR_PART_RE.exec(snap.bodyKey);
    const year = match?.[1] !== undefined ? Number(match[1]) : Number(latestDay.slice(0, 4));
    const bytes = await ctx.bucket.getBytes(snap.bodyKey);
    if (bytes === null) continue;
    byYear.set(year, Buffer.from(bytes).toString('utf8'));
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, csvText]) => ({ year, csvText }));
}

/**
 * Reads Washington's scheduled races for 2026-2032 from stored `raw/filings` snapshots when
 * available, falling back to live ASP.NET postback exports (`?y=2026..2032`) via `aspnetExport`.
 */
export async function readWaRaceList(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_RACE_LIST.key;
  const refused: string[] = [];
  const failed: string[] = [];

  let exportsByYear = await readStoredExports(ctx);
  if (exportsByYear.length === 0) {
    const fetched: { readonly year: number; readonly csvText: string }[] = [];
    const target = VOTEWA_SCHEDULED_RACES.target;
    if (target === null) {
      return { kind: 'fetch_error', directory, url: WA_RACE_LIST_URL };
    }
    for (const year of WA_RACE_LIST_YEARS) {
      const pageUrl = scheduledYearUrl(WA_RACE_LIST_URL, year);
      const rawKey = `raw/filings/WA/${ctx.today}/${directory}/live-${String(year)}.csv`;
      const result = await aspnetExport(ctx.fetcher, {
        pageUrl,
        target,
        variant: 'grid',
        sink: { rawKey },
        state: 'WA',
        purpose: `directory:${directory}:${String(year)}`,
        log: ctx.log,
      });
      if (result.kind === 'challenge' || result.kind === 'disallowed') {
        refused.push(pageUrl);
        continue;
      }
      if (result.kind !== 'ok') {
        failed.push(pageUrl);
        continue;
      }
      const bytes = await ctx.bucket.getBytes(result.cacheKey);
      if (bytes !== null) {
        fetched.push({ year, csvText: Buffer.from(bytes).toString('utf8') });
      }
    }
    exportsByYear = fetched;
  }

  if (exportsByYear.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: WA_RACE_LIST_URL, status: 403 }
      : { kind: 'fetch_error', directory, url: WA_RACE_LIST_URL };
  }

  const joinIndex = await loadWaDistrictJoinIndex();
  const built = buildWaRaceListOutput(exportsByYear, {
    readOn: ctx.today,
    sourceUrl: WA_RACE_LIST_URL,
    joinIndex,
  });
  const clean = cleanRows(built.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, exportsByYear.length, clean.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
