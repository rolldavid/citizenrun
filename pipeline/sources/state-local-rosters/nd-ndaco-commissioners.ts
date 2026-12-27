// North Dakota sitting elected county officials across all 53 counties from the North Dakota
// Association of Counties (NDACo) County Officials Directory (`www.ndaco.org`).
//
// Reads the unfiltered Current directory in one HTTP request (with percent-encoded query brackets),
// capturing both County Commissioners (N.D.C.C. ch. 11-11; Chair, Vice Chair, Commissioner) and
// elected county row officers, including combined posts such as Auditor/Treasurer and
// Recorder/Clerk of District Court (N.D.C.C. § 11-10-02). Non-elected county staff, vacant rows,
// and all street addresses, PO boxes, phone numbers, and email addresses are dropped at parse
// (D-084).
//
// Because the NDACo directory publishes no edition date and lags after elections, rows whose
// statutory handover date has arrived (Dec 7 for commissioners under N.D.C.C. § 11-10-05.1; Jan 1
// for sheriff, state's attorney, recorder, and clerk of district court under N.D.C.C. § 11-10-05;
// Apr 1 for auditor under N.D.C.C. § 11-13-01; May 1 for treasurer under N.D.C.C. § 11-14-02) are
// held unless verified against certified November 2026 winners so stale association listings never
// overwrite newly seated officials.
import { parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import type { ContestTally } from '../state-results/types.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['nd-ndaco-commissioners'] as const;

/** Unfiltered NDACo Current County Officials Directory URL (all 53 counties in one request). */
export const ND_NDACO_OFFICIALS_URL =
  'https://www.ndaco.org/?id=682&form_id=31&view_id=15&12%5Bcomparator%5D=like-contains&12%5Bvalue%5D=&16%5Bcomparator%5D=LIKE&16%5Bvalue%5D=Current&action=Update+Parameters';

export const ND_NDACO_COMMISSIONERS_URL = ND_NDACO_OFFICIALS_URL;

/** First Monday in December following the Nov 3, 2026 general election (N.D.C.C. § 11-10-05.1). */
export const ND_COMMISSIONER_2026_HANDOVER = '2026-12-07';
/** January 1 following the Nov 3, 2026 general election (N.D.C.C. § 11-10-05). */
export const ND_COUNTY_JAN_2026_HANDOVER = '2027-01-01';
/** April 1 following the Nov 3, 2026 general election (N.D.C.C. § 11-13-01). */
export const ND_AUDITOR_2026_HANDOVER = '2027-04-01';
/** May 1 following the Nov 3, 2026 general election (N.D.C.C. § 11-14-02). */
export const ND_TREASURER_2026_HANDOVER = '2027-05-01';

export const ND_NDACO_COMMISSIONERS: DirectorySource = {
  key: 'nd-ndaco-commissioners',
  state: 'ND',
  name: 'North Dakota Association of Counties County Officials Directory',
  publisher: 'North Dakota Association of Counties (NDACo)',
  url: ND_NDACO_OFFICIALS_URL,
  hosts: ['www.ndaco.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ndaco.org/disclaimer/',
    sentence:
      'The NDACo disclaimer states no restriction on automated reading or reuse of published public official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-request unfiltered NDACo Current County Officials Directory covering County Commissioners and elected county row officers (including combined posts) across all 53 North Dakota counties. Street addresses, PO boxes, phones, and emails are dropped at parse; post-handover rows are held unless verified against certified November 2026 winners.',
};

export type NdCountyOfficeFamily =
  | 'commissioner'
  | 'sheriff'
  | 'states_attorney'
  | 'recorder'
  | 'auditor'
  | 'treasurer'
  | 'clerk_of_district_court';

export type NdExpectedWinner = {
  readonly county: string;
  readonly officeTitle: string;
  readonly winnerName: string;
  readonly electionDate?: string;
  readonly handoverDate?: string | null;
};

export type NdCountyMissingWinner = {
  readonly county: string;
  readonly family: NdCountyOfficeFamily;
  readonly officeTitle: string;
  readonly winnerName: string;
  readonly handoverDate: string;
};

export type NdCountyFamilyCheck = {
  readonly county: string;
  readonly family: NdCountyOfficeFamily;
  readonly testedWinners: number;
  readonly matchedWinners: number;
  readonly missingWinners: readonly NdCountyMissingWinner[];
  readonly stale: boolean;
};

export type NdCountyFreshnessReport = {
  readonly readOn: string;
  readonly totalTestedWinners: number;
  readonly totalMatchedWinners: number;
  readonly totalMissingWinners: number;
  readonly staleKeys: readonly string[];
  readonly missingWinners: readonly NdCountyMissingWinner[];
  readonly byCountyFamily: Readonly<Record<string, NdCountyFamilyCheck>>;
};

export type ParseNdNdacoOptions = {
  readonly winners?: readonly NdExpectedWinner[];
  readonly allowUnverifiedPostHandover?: boolean;
};

export type ParsedNdNdacoDirectory = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly heldPostHandover: number;
  readonly freshness: NdCountyFreshnessReport | null;
};

const MAX_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|tbd|pending|unknown|none|n\/a|interim|acting|commissioner|county)\b/iu;
const NON_ELECTED_POSITION_RE =
  /\b(?:deputy|assistant|chief|associate|interim|acting|temporary|pro\s+tem|tax|emergency|road|highway|veteran|water|coroner|superintendent|director|administrator|coordinator|manager|secretary|court\s+recorder|magistrate|judge|planner|engineer|extension|health|social|human|weed|park|gis|it)\b/iu;

type CombinableRole = 'Auditor' | 'Treasurer' | 'Recorder' | 'Clerk of District Court';

const COMBINABLE_ORDER: readonly CombinableRole[] = [
  'Auditor',
  'Treasurer',
  'Recorder',
  'Clerk of District Court',
];

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountyKey(county: string): string {
  const cleaned = words(county)
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .trim();
  return cleaned === '' ? '' : `${cleaned} county`;
}

function displayCountyName(county: string): string {
  const cleaned = words(county)
    .replace(/\s+county$/iu, '')
    .trim();
  return cleaned === '' ? '' : `${cleaned} County`;
}

function firstMondayInDecember(year: number): string {
  const firstDow = new Date(Date.UTC(year, 11, 1)).getUTCDay();
  const day = 1 + ((1 - firstDow + 7) % 7);
  return `${String(year).padStart(4, '0')}-12-${String(day).padStart(2, '0')}`;
}

function normalizeCombinablePart(rawPart: string): CombinableRole | null {
  const cleaned = words(rawPart)
    .toLowerCase()
    .replace(/^county\s+/u, '')
    .replace(/[’‘]/gu, "'");
  if (cleaned === 'auditor') return 'Auditor';
  if (cleaned === 'treasurer') return 'Treasurer';
  if (cleaned === 'recorder' || cleaned === 'register of deeds') return 'Recorder';
  if (cleaned === 'clerk of district court' || cleaned === 'clerk of the district court') {
    return 'Clerk of District Court';
  }
  return null;
}

/**
 * Classifies one NDACo directory position label into a canonical elected North Dakota county
 * office, or returns null for non-elected staff and out-of-scope positions.
 */
export function classifyNdNdacoPosition(rawPosition: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const cleaned = words(rawPosition).replace(/[’‘]/gu, "'");
  if (cleaned === '' || NON_ELECTED_POSITION_RE.test(cleaned)) return null;

  const lower = cleaned.toLowerCase();
  if (lower === 'commission chair' || lower === 'county commission chair') {
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: 'Chair',
    };
  }
  if (lower === 'commission vice chair' || lower === 'county commission vice chair') {
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: 'Vice Chair',
    };
  }
  if (lower === 'commissioner' || lower === 'county commissioner') {
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: null,
    };
  }
  if (lower === 'sheriff' || lower === 'county sheriff') {
    return { officeTitle: 'Sheriff', bodyName: null, role: null };
  }
  if (
    lower === "state's attorney" ||
    lower === 'states attorney' ||
    lower === "county state's attorney" ||
    lower === 'county states attorney'
  ) {
    return { officeTitle: "State's Attorney", bodyName: null, role: null };
  }

  const singleCombinable = normalizeCombinablePart(cleaned);
  if (singleCombinable !== null) {
    return { officeTitle: singleCombinable, bodyName: null, role: null };
  }

  // Combined county offices (e.g. Auditor/Treasurer, Recorder/Clerk of District Court,
  // Treasurer-Recorder-Clerk of District Court).
  const stripped = cleaned.replace(/^county\s+/iu, '');
  const parts = stripped.split(/\s*(?:\/|&|-|\band\b)\s*/iu).filter((part) => part.trim() !== '');
  if (parts.length < 2) return null;
  const roles = new Set<CombinableRole>();
  for (const part of parts) {
    const normalized = normalizeCombinablePart(part);
    if (normalized === null) return null;
    roles.add(normalized);
  }
  if (roles.size < 2) return null;
  const ordered = COMBINABLE_ORDER.filter((role) => roles.has(role));
  return { officeTitle: ordered.join('/'), bodyName: null, role: null };
}

/** Maps a canonical or raw North Dakota county office title to its constituent office families. */
export function ndCountyOfficeFamilies(
  officeTitle: string | null,
): readonly NdCountyOfficeFamily[] {
  if (officeTitle === null) return [];
  const lower = words(officeTitle).toLowerCase().replace(/[’‘]/gu, "'");
  if (lower === '' || NON_ELECTED_POSITION_RE.test(lower)) return [];

  const families: NdCountyOfficeFamily[] = [];
  if (/\bcommission(?:er|ers)?\b/u.test(lower)) families.push('commissioner');
  if (/\bsheriff\b/u.test(lower)) families.push('sheriff');
  if (/\bstate'?s\s+attorney\b/u.test(lower)) families.push('states_attorney');
  if (/\bauditor\b/u.test(lower)) families.push('auditor');
  if (/\btreasurer\b/u.test(lower)) families.push('treasurer');
  if (/\b(?:recorder|register\s+of\s+deeds)\b/u.test(lower)) families.push('recorder');
  if (/\bclerk\s+of\s+(?:the\s+)?district\s+court\b/u.test(lower)) {
    families.push('clerk_of_district_court');
  }
  return families;
}

/** Statutory handover date for one North Dakota county office family following `electionYear`. */
export function ndCountyFamilyHandoverDate(
  family: NdCountyOfficeFamily,
  electionYear = 2026,
): string {
  switch (family) {
    case 'commissioner':
      return electionYear === 2026
        ? ND_COMMISSIONER_2026_HANDOVER
        : firstMondayInDecember(electionYear);
    case 'sheriff':
    case 'states_attorney':
    case 'recorder':
    case 'clerk_of_district_court':
      return `${String(electionYear + 1).padStart(4, '0')}-01-01`;
    case 'auditor':
      return `${String(electionYear + 1).padStart(4, '0')}-04-01`;
    case 'treasurer':
      return `${String(electionYear + 1).padStart(4, '0')}-05-01`;
  }
}

/**
 * Earliest statutory handover date for a North Dakota county office title (including combined
 * titles) following `electionYear`; null if the title is not an elected ND county office.
 */
export function ndCountyOfficeHandoverDate(
  officeTitle: string | null,
  electionYear = 2026,
): string | null {
  const families = ndCountyOfficeFamilies(officeTitle);
  if (families.length === 0) return null;
  let earliest: string | null = null;
  for (const family of families) {
    const date = ndCountyFamilyHandoverDate(family, electionYear);
    if (earliest === null || date < earliest) earliest = date;
  }
  return earliest;
}

type NameProfile = {
  readonly firstInitial: string;
  readonly surnameTokens: readonly string[];
  readonly suffix: string | null;
};

const SURNAME_PARTICLES: ReadonlySet<string> = new Set([
  'da',
  'de',
  'del',
  'della',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'mac',
  'mc',
  'st',
  'ter',
  'ten',
  'van',
  'von',
]);

function stripDiacritics(raw: string): string {
  return raw.normalize('NFD').replace(/\p{M}/gu, '');
}

function alphaOnly(raw: string): string {
  return stripDiacritics(raw)
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
}

function surnameTokensFrom(rawSurname: string): string[] {
  const pieces = stripDiacritics(rawSurname)
    .toLowerCase()
    .split(/[\s-]+/u)
    .map((p) => p.replace(/[^a-z]/gu, ''))
    .filter((p) => p.length > 0);
  if (pieces.length === 0) return [];
  const joined = pieces.join('');
  const out = new Set<string>([joined]);
  for (const piece of pieces) {
    if (piece.length >= 2 && !SURNAME_PARTICLES.has(piece)) out.add(piece);
  }
  return [...out];
}

function profileFromName(rawName: string): NameProfile | null {
  const parsed = parseName(words(rawName), 'auto');
  if (parsed.last === null) return null;
  const surnameTokens = surnameTokensFrom(parsed.last);
  if (surnameTokens.length === 0) return null;
  const firstAlpha = alphaOnly(parsed.first ?? '');
  return {
    firstInitial: firstAlpha.slice(0, 1),
    surnameTokens,
    suffix: parsed.suffix,
  };
}

function profileFromHolder(holder: HolderName): NameProfile | null {
  if (holder.last === null) return profileFromName(holder.full);
  const surnameTokens = surnameTokensFrom(holder.last);
  if (surnameTokens.length === 0) return null;
  const firstAlpha = alphaOnly(holder.first ?? '');
  return {
    firstInitial: firstAlpha.slice(0, 1),
    surnameTokens,
    suffix: holder.suffix,
  };
}

function levenshteinAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function nameProfilesMatch(winner: NameProfile, holder: NameProfile): boolean {
  // Refuse to conflate father and son when both carry differing generational suffixes.
  if (winner.suffix !== null && holder.suffix !== null && winner.suffix !== holder.suffix) {
    return false;
  }
  if (
    winner.firstInitial !== '' &&
    holder.firstInitial !== '' &&
    winner.firstInitial !== holder.firstInitial
  ) {
    return false;
  }
  for (const w of winner.surnameTokens) {
    for (const h of holder.surnameTokens) {
      if (w === h) return true;
      if (w.length >= 5 && h.length >= 5 && levenshteinAtMostOne(w, h)) return true;
    }
  }
  return false;
}

function countyFamilyKey(countyKey: string, family: NdCountyOfficeFamily): string {
  return `${countyKey}|${family}`;
}

/**
 * Extracts certified November county winners (commissioners and county row officers, including
 * combined posts) from parsed `nd-enr-results` tallies for directory freshness verification.
 */
export function ndWinnersFromEnrTallies(
  tallies: readonly ContestTally[],
  electionDate = '2026-11-03',
): NdExpectedWinner[] {
  const electionYear = Number(electionDate.slice(0, 4));
  const out: NdExpectedWinner[] = [];
  const seen = new Set<string>();

  for (const tally of tallies) {
    if (tally.jurisdictionText === null) continue;
    const families = ndCountyOfficeFamilies(tally.contestName);
    if (families.length === 0) continue;
    const county = displayCountyName(tally.jurisdictionText);
    if (county === '') continue;

    const nonWriteIns = tally.candidates.filter((candidate) => !candidate.writeIn);
    if (nonWriteIns.length === 0) continue;

    const explicitWinners = nonWriteIns.filter((candidate) => candidate.isWinner === true);
    let winners: readonly (typeof nonWriteIns)[number][] = explicitWinners;
    if (winners.length === 0 && tally.magnitude === 1) {
      const sorted = [...nonWriteIns].sort(
        (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
      );
      const top = sorted[0];
      const second = sorted[1];
      if (
        top !== undefined &&
        top.votes > 0 &&
        top.votes > tally.writeInTotal &&
        (second === undefined || top.votes > second.votes)
      ) {
        winners = [top];
      }
    }

    const handoverDate = ndCountyOfficeHandoverDate(
      tally.contestName,
      Number.isInteger(electionYear) ? electionYear : 2026,
    );
    for (const winner of winners) {
      const name = words(winner.name);
      if (name === '') continue;
      const dedupeKey = `${normalizeCountyKey(county)}|${families.join(',')}|${name.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        county,
        officeTitle: tally.contestName,
        winnerName: name,
        electionDate,
        handoverDate,
      });
    }
  }

  out.sort((a, b) =>
    byteOrder(
      `${normalizeCountyKey(a.county)}|${a.officeTitle}|${a.winnerName}`,
      `${normalizeCountyKey(b.county)}|${b.officeTitle}|${b.winnerName}`,
    ),
  );
  return out;
}

/**
 * Compares North Dakota county directory rows against certified November winners whose statutory
 * handover date has arrived on or before `readOn`. Any `(county, officeFamily)` missing at least
 * one post-handover winner is flagged stale so certified election winners are never overwritten.
 */
export function evaluateNdCountyDirectoryFreshness(input: {
  readonly rows: readonly DirectoryRow[];
  readonly winners: readonly NdExpectedWinner[];
  readonly readOn: string;
}): NdCountyFreshnessReport {
  const holdersByCountyFamily = new Map<string, NameProfile[]>();
  for (const row of input.rows) {
    if (row.holder === null) continue;
    const countyKey = normalizeCountyKey(row.unit.name);
    if (countyKey === '') continue;
    const profile = profileFromHolder(row.holder);
    if (profile === null) continue;
    for (const family of ndCountyOfficeFamilies(row.officeTitle)) {
      const key = countyFamilyKey(countyKey, family);
      const list = holdersByCountyFamily.get(key) ?? [];
      list.push(profile);
      holdersByCountyFamily.set(key, list);
    }
  }

  const byKey = new Map<
    string,
    {
      county: string;
      family: NdCountyOfficeFamily;
      testedWinners: number;
      matchedWinners: number;
      missingWinners: NdCountyMissingWinner[];
    }
  >();

  let totalTestedWinners = 0;
  let totalMatchedWinners = 0;
  const allMissing: NdCountyMissingWinner[] = [];

  for (const winner of input.winners) {
    const countyKey = normalizeCountyKey(winner.county);
    if (countyKey === '') continue;
    const families = ndCountyOfficeFamilies(winner.officeTitle);
    if (families.length === 0) continue;
    const electionYear =
      winner.electionDate !== undefined && /^\d{4}-/u.test(winner.electionDate)
        ? Number(winner.electionDate.slice(0, 4))
        : 2026;
    const handoverDate =
      winner.handoverDate ?? ndCountyOfficeHandoverDate(winner.officeTitle, electionYear);
    if (handoverDate === null || input.readOn < handoverDate) continue;

    const profile = profileFromName(winner.winnerName);
    if (profile === null) continue;

    // A combined-office winner matches if present under any of its constituent families.
    const matched = families.some((family) => {
      const holders = holdersByCountyFamily.get(countyFamilyKey(countyKey, family)) ?? [];
      return holders.some((holder) => nameProfilesMatch(profile, holder));
    });

    totalTestedWinners += 1;
    if (matched) totalMatchedWinners += 1;
    const countyDisplay = displayCountyName(winner.county);

    for (const family of families) {
      const key = countyFamilyKey(countyKey, family);
      const entry = byKey.get(key) ?? {
        county: countyDisplay,
        family,
        testedWinners: 0,
        matchedWinners: 0,
        missingWinners: [],
      };
      entry.testedWinners += 1;
      if (matched) {
        entry.matchedWinners += 1;
      } else {
        entry.missingWinners.push({
          county: countyDisplay,
          family,
          officeTitle: winner.officeTitle,
          winnerName: winner.winnerName,
          handoverDate,
        });
      }
      byKey.set(key, entry);
    }

    if (!matched) {
      const primaryFamily = families[0];
      if (primaryFamily !== undefined) {
        allMissing.push({
          county: countyDisplay,
          family: primaryFamily,
          officeTitle: winner.officeTitle,
          winnerName: winner.winnerName,
          handoverDate,
        });
      }
    }
  }

  const byCountyFamily: Record<string, NdCountyFamilyCheck> = {};
  const staleKeys: string[] = [];
  for (const [key, entry] of [...byKey.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const stale = entry.missingWinners.length > 0;
    if (stale) staleKeys.push(key);
    byCountyFamily[key] = { ...entry, stale };
  }

  return {
    readOn: input.readOn,
    totalTestedWinners,
    totalMatchedWinners,
    totalMissingWinners: allMissing.length,
    staleKeys,
    missingWinners: allMissing,
    byCountyFamily,
  };
}

/**
 * Filters undated North Dakota county directory rows across statutory 2026 turnover dates.
 * Pre-handover rows pass through unchanged; post-handover rows are held unless verified fresh
 * against certified November 2026 winners (or explicitly allowed via `allowUnverifiedPostHandover`).
 */
export function filterNdCountyRowsForTurnover(
  rows: readonly DirectoryRow[],
  opts: {
    readonly readOn: string;
    readonly winners?: readonly NdExpectedWinner[];
    readonly allowUnverifiedPostHandover?: boolean;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly heldPostHandover: number;
  readonly freshness: NdCountyFreshnessReport | null;
} {
  const freshness =
    opts.winners !== undefined
      ? evaluateNdCountyDirectoryFreshness({
          rows,
          winners: opts.winners,
          readOn: opts.readOn,
        })
      : null;

  const kept: DirectoryRow[] = [];
  let heldPostHandover = 0;

  for (const row of rows) {
    const families = ndCountyOfficeFamilies(row.officeTitle);
    const handoverDate = ndCountyOfficeHandoverDate(row.officeTitle);
    if (handoverDate === null || opts.readOn < handoverDate) {
      kept.push(row);
      continue;
    }

    if (freshness !== null) {
      const countyKey = normalizeCountyKey(row.unit.name);
      const checks = families
        .map((family) => freshness.byCountyFamily[countyFamilyKey(countyKey, family)])
        .filter((check): check is NdCountyFamilyCheck => check !== undefined);
      if (checks.length > 0) {
        if (checks.some((check) => check.stale)) {
          heldPostHandover += 1;
          continue;
        }
        kept.push(row);
        continue;
      }
    }

    if (opts.allowUnverifiedPostHandover === true) {
      kept.push(row);
    } else {
      heldPostHandover += 1;
    }
  }

  return { rows: kept, heldPostHandover, freshness };
}

/**
 * Parses the NDACo Current County Officials Directory HTML into `DirectoryRow` entries for
 * sitting elected County Commissioners and county row officers (single and combined posts).
 * Holds stale post-handover rows unless verified against certified November 2026 winners.
 * Returns null if `readOn` is invalid or no county official blocks are found.
 */
export function parseNdNdacoCommissionersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  opts: ParseNdNdacoOptions = {},
): ParsedNdNdacoDirectory | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let countiesSeen = 0;

  // Each county section has an <h3 data="show_county">Adams County</h3> followed by a sibling
  // <div class="deptinfo"> containing one <div class="eblock"> per sitting official.
  for (const headingEl of $('h3[data="show_county"]').toArray()) {
    const countyName = words($(headingEl).text());
    if (!COUNTY_HEADING_RE.test(countyName)) continue;
    countiesSeen++;

    const container = $(headingEl).next('.deptinfo');
    if (container.length === 0) continue;

    for (const blockEl of container.find('.eblock').toArray()) {
      const block = $(blockEl);
      const position = words(block.attr('data-position') ?? block.find('.position').first().text());
      const classified = classifyNdNdacoPosition(position);
      if (classified === null) continue;

      const rawName = words(block.find('.cpname').first().text().replace(/""+/gu, ' '));
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        if (rawName !== '') unread.push(`${countyName} | ${position} | ${rawName}`);
        continue;
      }

      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${countyName} | ${position} | ${rawName}`);
        continue;
      }

      const dedupeKey = `${countyName.toLowerCase()}|${classified.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rawRows.push(
        directoryRow({
          directory: ND_NDACO_COMMISSIONERS.key,
          unit: { state: 'ND', name: countyName, kind: 'county', county: null },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          holder,
          role: classified.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${countyName} | ${position} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (countiesSeen === 0 || rawRows.length === 0) return null;
  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.officeTitle ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.officeTitle ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );

  const filtered = filterNdCountyRowsForTurnover(rawRows, {
    readOn: source.readOn,
    ...(opts.winners !== undefined ? { winners: opts.winners } : {}),
    ...(opts.allowUnverifiedPostHandover !== undefined
      ? { allowUnverifiedPostHandover: opts.allowUnverifiedPostHandover }
      : {}),
  });

  return {
    rows: filtered.rows,
    unread,
    heldPostHandover: filtered.heldPostHandover,
    freshness: filtered.freshness,
  };
}

/** Reads the unfiltered NDACo County Officials Directory page with optional winner verification. */
export async function readNdNdacoOfficials(
  ctx: RunContext,
  opts: ParseNdNdacoOptions = {},
): Promise<DirectoryRead> {
  const directory = ND_NDACO_COMMISSIONERS.key;
  const file = await fetchBody(ctx, ND_NDACO_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ND',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNdNdacoCommissionersHtml(
    html,
    {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    },
    opts,
  );
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length === 0 && parsed.heldPostHandover > 0) {
    return { kind: 'not_found', directory, url: file.finalUrl };
  }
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

/** Reads the unfiltered NDACo County Officials Directory page through the fetcher. */
export async function readNdNdacoCommissioners(ctx: RunContext): Promise<DirectoryRead> {
  return readNdNdacoOfficials(ctx, { allowUnverifiedPostHandover: true });
}
