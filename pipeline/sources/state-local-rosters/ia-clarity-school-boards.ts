// Iowa Secretary of State Clarity ENR odd-year school board winners reader (`ia-clarity-school-boards`).
//
// Reads Iowa's official statewide Clarity election-night reporting `json/en/summary.json` files
// for odd-year November city/school elections (2025 site `124196`, 2023 site `118686`) to
// extract sitting Iowa school board directors, director districts/areas, and regular-cycle board
// sizes across ~330 Iowa Community School Districts.
//
// Key features:
// - Resolves live version numbers via `current_ver.txt` (with pinned fallback versions).
// - Parses all Clarity school director contest title variants:
//   `<District> School Director At-Large`, `<District> School Director District 2`,
//   `<District> School Director District 1A`, `<District> School Director <Area>`, and
//   `... To Fill a Vacancy`.
// - Sums regular (non-vacancy) `VF` seats across two odd-year cycles for `bodySize` (holding
//   anomalous districts summing to 0-2 seats).
// - Skips unnamed write-in winners, holds cutoff ties, resolves vacancy overrides in favor of
//   the later election, and filters every emitted `DirectoryRow` through `cleanRows`.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ia-clarity-school-boards'] as const;

export const IA_CLARITY_SCHOOL_BASE = 'https://electionresults.iowa.gov/IA/';

export type IaClaritySchoolSite = {
  readonly electionDate: string;
  readonly electionId: string;
  readonly fallbackVersion: string;
  readonly siteUrl: string;
};

/** Verified Iowa odd-year statewide city/school Clarity ENR election sites. */
export const IA_CLARITY_SCHOOL_SITES: readonly IaClaritySchoolSite[] = Object.freeze([
  {
    electionDate: '2023-11-07',
    electionId: '118686',
    fallbackVersion: '324701',
    siteUrl: `${IA_CLARITY_SCHOOL_BASE}118686/`,
  },
  {
    electionDate: '2025-11-04',
    electionId: '124196',
    fallbackVersion: '366738',
    siteUrl: `${IA_CLARITY_SCHOOL_BASE}124196/`,
  },
]);

export const IA_CLARITY_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IA',
  name: 'Iowa Secretary of State (Clarity ENR) — School Board Directors',
  publisher: 'Iowa Secretary of State',
  url: IA_CLARITY_SCHOOL_BASE,
  hosts: ['electionresults.iowa.gov', 'results.enr.clarityelections.com'],
  form: 'json',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://results.enr.clarityelections.com/IA/',
    sentence:
      'Official statewide Iowa election results published on Clarity ENR with no terms or licence restrictions on public result exports.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'selection',
    'electionMonth',
    'electionYears',
    'bodySize',
    'asOf',
  ],
  notes:
    'Reads Iowa odd-year statewide Clarity ENR summary.json payloads (2023 and 2025) to derive sitting school board directors, director districts/areas, and regular-cycle board sizes across ~330 districts.',
};

/** Known Clarity short/variant labels mapped to canonical Iowa school district names. */
export const IA_SCHOOL_DISTRICT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'belle plain': 'Belle Plaine Community School District',
  'belle plaine': 'Belle Plaine Community School District',
  'clear creek amana': 'Clear Creek-Amana Community School District',
  'clear creek-amana': 'Clear Creek-Amana Community School District',
  'dallas center grimes': 'Dallas Center-Grimes Community School District',
  'dallas center-grimes': 'Dallas Center-Grimes Community School District',
  'des moines': 'Des Moines Independent Community School District',
  'des moines independent': 'Des Moines Independent Community School District',
  'glidden ralston': 'Glidden-Ralston Community School District',
  'glidden-ralston': 'Glidden-Ralston Community School District',
  'h-l-v': 'H-L-V Community School District',
  'hartwick-ladora-victor': 'H-L-V Community School District',
  hlv: 'H-L-V Community School District',
  'mt pleasant': 'Mount Pleasant Community School District',
  'mt. pleasant': 'Mount Pleasant Community School District',
  'van buren': 'Van Buren County Community School District',
  'van buren county': 'Van Buren County Community School District',
  woodward: 'Woodward-Granger Community School District',
  'woodward granger': 'Woodward-Granger Community School District',
  'woodward-granger': 'Woodward-Granger Community School District',
  davenport: 'Davenport Community School District',
  'cedar rapids': 'Cedar Rapids Community School District',
  'sioux city': 'Sioux City Community School District',
  'council bluffs': 'Council Bluffs Community School District',
  'iowa city': 'Iowa City Community School District',
  dubuque: 'Dubuque Community School District',
  waterloo: 'Waterloo Community School District',
  'west des moines': 'West Des Moines Community School District',
  'fort dodge': 'Fort Dodge Community School District',
  'mason city': 'Mason City Community School District',
  marshalltown: 'Marshalltown Community School District',
  ottumwa: 'Ottumwa Community School District',
  muscatine: 'Muscatine Community School District',
  clinton: 'Clinton Community School District',
  burlington: 'Burlington Community School District',
  ames: 'Ames Community School District',
  ankeny: 'Ankeny Community School District',
  waukee: 'Waukee Community School District',
  urbandale: 'Urbandale Community School District',
  johnston: 'Johnston Community School District',
  'southeast polk': 'Southeast Polk Community School District',
  'linn-mar': 'Linn-Mar Community School District',
  'pleasant valley': 'Pleasant Valley Community School District',
});

/**
 * Audit-verified board sizes (5 or 7 under Iowa Code § 277.23) for the 22 Iowa school districts
 * whose two-cycle Clarity sums were ambiguous; matches `data/board-size-rules/ia-school-boards.yaml`.
 */
export const IA_VERIFIED_HELD_BOARD_SIZES: Readonly<Record<string, 5 | 7>> = Object.freeze({
  'Albia Community School District': 7,
  'Clarke Community School District': 7,
  'Clear Creek-Amana Community School District': 7,
  'Colfax-Mingo Community School District': 7,
  'Dike-New Hartford Community School District': 5,
  'East Marshall Community School District': 5,
  'Forest City Community School District': 7,
  'Fort Madison Community School District': 7,
  'Gilmore City-Bradgate Community School District': 5,
  'Grinnell-Newburg Community School District': 7,
  'Hampton-Dumont Community School District': 7,
  'Lawton-Bronson Community School District': 5,
  'Maquoketa Valley Community School District': 5,
  'Mount Pleasant Community School District': 7,
  'North Fayette Valley Community School District': 7,
  'North Iowa Community School District': 7,
  'PCM Community School District': 7,
  'Panorama Community School District': 5,
  'South Hamilton Community School District': 5,
  'Southeast Warren Community School District': 5,
  'Underwood Community School District': 5,
  'West Central Community School District': 5,
});

const MAX_BYTES = 10_000_000;

const ClarityContestSchema = z.object({
  C: z.string().nullable().optional(),
  VF: z.union([z.number(), z.string()]).nullable().optional(),
  CH: z.array(z.string()),
  V: z.array(z.union([z.number(), z.string()])),
});

const ClarityPayloadSchema = z.union([
  z.array(ClarityContestSchema),
  z.object({ Contests: z.array(ClarityContestSchema) }),
]);

/**
 * Exact Clarity Iowa school director contest title pattern covering At-Large, numbered/lettered
 * director districts, named director areas, short-term (`2-year Term`) / full-term (`4-year Term`)
 * suffixes, and vacancy contests.
 */
export const IA_SCHOOL_DIRECTOR_TITLE_RE =
  /^(?<district>.+?)\s+School\s+Director\s+(?:(?<atlarge>At[- ]Large)|District\s+(?<n>\d{1,2})(?:\s?(?<letter>[A-Z]))?(?:\s+At[- ]Large)?|(?<area>.+?))(?<term>\s+(?:(?:2|two)[- ]?(?:year|yr)|(?:4|four)[- ]?(?:year|yr))\s+Term)?(?<vacancy>\s+To\s+Fill\s+(?:a\s+)?Vacancy)?$/iu;

const SHORT_TERM_RE = /\b(?:2|two)[- ]?(?:year|yr)\s+Term\b/iu;

const NON_CANDIDATE_BALLOT_LINE_RE = /^(?:over\s*votes?|under\s*votes?|blanks?)$/iu;
const AGGREGATE_WRITE_IN_RE =
  /^(?:write[- ]?ins?|scattering|scattered|unresolved\s+write[- ]?ins?|other\s*\(?write[- ]?in\)?)$/iu;
const NAMED_WRITE_IN_PREFIX_RE = /^write[- ]?in\s*[:-]\s*/iu;
const NAMED_WRITE_IN_SUFFIX_RE = /\s*\(\s*write[- ]?in\s*\)\s*$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseName(raw: string): string {
  const cleaned = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
  if (/^[A-Z][A-Z .',-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    return cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

/** Normalizes an Iowa Clarity district prefix to a canonical school district display name. */
export function normalizeIaSchoolDistrictName(raw: string): string {
  const cleaned = words(raw);
  const alias = IA_SCHOOL_DISTRICT_ALIASES[cleaned.toLowerCase()];
  if (alias !== undefined) return alias;
  if (
    /\b(?:community\s+school\s+district|independent\s+school\s+district|school\s+district)\b/iu.test(
      cleaned,
    )
  ) {
    return cleaned;
  }
  return `${cleaned} Community School District`;
}

export type ParsedIaSchoolContestTitle = {
  readonly rawDistrict: string;
  readonly districtName: string;
  readonly seat: string;
  readonly isVacancy: boolean;
  readonly isShortTerm: boolean;
  readonly termYears: 2 | 4;
};

/** Parses an Iowa Clarity school director contest title into district, seat/area, term length, and vacancy flag. */
export function parseIaSchoolDirectorTitle(title: string): ParsedIaSchoolContestTitle | null {
  const cleaned = words(title);
  const match = IA_SCHOOL_DIRECTOR_TITLE_RE.exec(cleaned);
  if (match === null || !match.groups) return null;

  const rawDistrict = words(match.groups['district'] ?? '');
  if (rawDistrict === '' || /\bcommunity\s+college\b/iu.test(rawDistrict)) return null;

  const isVacancy = Boolean(match.groups['vacancy']);
  const termSuffix = match.groups['term'] ?? '';
  const isShortTerm = SHORT_TERM_RE.test(termSuffix);
  const termYears: 2 | 4 = isShortTerm ? 2 : 4;

  let seat: string;
  if (match.groups['atlarge']) {
    seat = 'At-Large';
  } else if (match.groups['n']) {
    const suffix = match.groups['letter'] ? match.groups['letter'].toUpperCase() : '';
    seat = `District ${match.groups['n']}${suffix}`;
  } else {
    seat = words(match.groups['area'] ?? 'At-Large');
  }

  return {
    rawDistrict,
    districtName: normalizeIaSchoolDistrictName(rawDistrict),
    seat,
    isVacancy,
    isShortTerm,
    termYears,
  };
}

function parseVoteFor(raw: number | string | null | undefined): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const digits = /(\d+)/u.exec(raw)?.[1];
    if (digits !== undefined && Number(digits) > 0) return Number(digits);
  }
  return 1;
}

function parseVotes(raw: number | string | undefined): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : null;
  if (typeof raw === 'string') {
    const cleaned = words(raw).replaceAll(',', '');
    if (/^\d+$/u.test(cleaned)) return Number(cleaned);
  }
  return null;
}

export type IaClarityCycleInput = {
  readonly electionDate: string;
  readonly payload: unknown;
  readonly sourceUrl: string;
};

export type IaSchoolBoardSummary = {
  readonly districtName: string;
  readonly regularSeatsTotal: number;
  readonly bodySize: number | null;
  readonly directorCount: number;
  readonly vacancyWinners: number;
};

export type IaClaritySchoolParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly boards: readonly IaSchoolBoardSummary[];
  readonly droppedContact: number;
  readonly skippedTies: number;
  readonly skippedWriteInWins: number;
  readonly skippedSmallBoards: number;
  readonly unread: readonly string[];
};

type IaContestWinner = {
  readonly districtName: string;
  readonly seat: string;
  readonly isVacancy: boolean;
  readonly isShortTerm: boolean;
  readonly termYears: 2 | 4;
  readonly voteFor: number;
  readonly electionDate: string;
  readonly contestTitle: string;
  readonly sourceUrl: string;
  readonly winnerName: string;
  readonly votes: number;
};

type MergedIaContest = {
  readonly districtName: string;
  readonly seat: string;
  readonly isVacancy: boolean;
  readonly isShortTerm: boolean;
  readonly termYears: 2 | 4;
  voteFor: number;
  readonly electionDate: string;
  readonly contestTitle: string;
  readonly sourceUrl: string;
  readonly totals: Map<string, { display: string; votes: number }>;
  writeInTotal: number;
  namedWriteInSum: number;
};

/**
 * Parses one or more Iowa odd-year Clarity `summary.json` payloads (typically 2023 and 2025)
 * into sitting school board `DirectoryRow` entries and two-cycle regular board sizes.
 */
export function parseIaClaritySchoolSummaries(
  cycles: readonly IaClarityCycleInput[],
  opts: {
    readonly readOn: string;
    readonly verifiedBodySizes?: Readonly<Record<string, 5 | 7>>;
  },
): IaClaritySchoolParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success || cycles.length === 0) return null;

  const verifiedSizes = opts.verifiedBodySizes ?? IA_VERIFIED_HELD_BOARD_SIZES;
  let skippedTies = 0;
  let skippedWriteInWins = 0;

  // Merge cross-county duplicate contests sharing the same canonical district, seat, election
  // date, and term kind before summing `VF` seats or ranking winners.
  const mergedContests = new Map<string, MergedIaContest>();
  let matchedContests = 0;

  for (const cycle of cycles) {
    if (!IsoDateSchema.safeParse(cycle.electionDate).success) continue;
    const checked = ClarityPayloadSchema.safeParse(cycle.payload);
    if (!checked.success) continue;
    const contests = Array.isArray(checked.data) ? checked.data : checked.data.Contests;

    for (const contest of contests) {
      const title = words(contest.C ?? '');
      if (title === '') continue;
      const parsedTitle = parseIaSchoolDirectorTitle(title);
      if (parsedTitle === null) continue;
      if (contest.CH.length !== contest.V.length) continue;

      matchedContests += 1;
      const voteFor = parseVoteFor(contest.VF);
      const mergeKey = [
        cycle.electionDate,
        parsedTitle.districtName.toLowerCase(),
        parsedTitle.seat.toLowerCase(),
        parsedTitle.isVacancy ? 'vacancy' : 'regular',
        String(parsedTitle.termYears),
      ].join('|');

      let bucket = mergedContests.get(mergeKey);
      if (bucket === undefined) {
        bucket = {
          districtName: parsedTitle.districtName,
          seat: parsedTitle.seat,
          isVacancy: parsedTitle.isVacancy,
          isShortTerm: parsedTitle.isShortTerm,
          termYears: parsedTitle.termYears,
          voteFor,
          electionDate: cycle.electionDate,
          contestTitle: title,
          sourceUrl: cycle.sourceUrl,
          totals: new Map(),
          writeInTotal: 0,
          namedWriteInSum: 0,
        };
        mergedContests.set(mergeKey, bucket);
      } else if (voteFor > bucket.voteFor) {
        bucket.voteFor = voteFor;
      }

      // Exclude the aggregate `Write-in` total line from candidate ranking. Named write-in
      // candidates printed below the `Write-in` total line (or explicitly tagged write-in) are
      // parts of that total, so subtract their votes to find the unnamed write-in remainder.
      let seenAggregateWriteIn = false;
      for (let i = 0; i < contest.CH.length; i += 1) {
        const rawChoice = words(contest.CH[i] ?? '');
        const votes = parseVotes(contest.V[i]);
        if (rawChoice === '' || votes === null) continue;
        if (NON_CANDIDATE_BALLOT_LINE_RE.test(rawChoice)) continue;
        if (AGGREGATE_WRITE_IN_RE.test(rawChoice)) {
          bucket.writeInTotal += votes;
          seenAggregateWriteIn = true;
          continue;
        }
        const taggedWriteIn =
          NAMED_WRITE_IN_PREFIX_RE.test(rawChoice) || NAMED_WRITE_IN_SUFFIX_RE.test(rawChoice);
        const choice = words(
          rawChoice.replace(NAMED_WRITE_IN_PREFIX_RE, '').replace(NAMED_WRITE_IN_SUFFIX_RE, ''),
        );
        if (choice === '' || AGGREGATE_WRITE_IN_RE.test(choice)) {
          bucket.writeInTotal += votes;
          seenAggregateWriteIn = true;
          continue;
        }
        if (seenAggregateWriteIn || taggedWriteIn) {
          bucket.namedWriteInSum += votes;
        }
        const choiceKey = choice.toLowerCase();
        const prev = bucket.totals.get(choiceKey);
        if (prev === undefined) {
          bucket.totals.set(choiceKey, { display: choice, votes });
        } else {
          prev.votes += votes;
        }
      }
    }
  }

  if (matchedContests === 0) return null;

  const regularSeatsByDistrict = new Map<string, Map<string, number>>();
  const allWinners: IaContestWinner[] = [];

  for (const contest of mergedContests.values()) {
    if (!contest.isVacancy && !contest.isShortTerm) {
      const yearMap = regularSeatsByDistrict.get(contest.districtName) ?? new Map<string, number>();
      yearMap.set(contest.electionDate, (yearMap.get(contest.electionDate) ?? 0) + contest.voteFor);
      regularSeatsByDistrict.set(contest.districtName, yearMap);
    }

    const unnamedWriteInRemainder = Math.max(0, contest.writeInTotal - contest.namedWriteInSum);
    const ranked = [...contest.totals.values()].sort(
      (a, b) => b.votes - a.votes || byteOrder(a.display, b.display),
    );
    if (ranked.length === 0) {
      if (unnamedWriteInRemainder > 0) {
        skippedWriteInWins += contest.voteFor;
      }
      continue;
    }

    let candidatesToSeat = ranked.slice(0, contest.voteFor);
    if (ranked.length > contest.voteFor) {
      const lastIn = ranked[contest.voteFor - 1];
      const firstOut = ranked[contest.voteFor];
      if (lastIn !== undefined && firstOut !== undefined && lastIn.votes === firstOut.votes) {
        skippedTies += 1;
        candidatesToSeat = ranked.filter((entry) => entry.votes > lastIn.votes);
      }
    }

    for (const entry of candidatesToSeat) {
      if (entry.votes <= 0) continue;
      // Seat a candidate only when strictly ahead of all remaining unnamed write-in votes.
      if (unnamedWriteInRemainder > 0 && entry.votes <= unnamedWriteInRemainder) {
        skippedWriteInWins += 1;
        continue;
      }
      allWinners.push({
        districtName: contest.districtName,
        seat: contest.seat,
        isVacancy: contest.isVacancy,
        isShortTerm: contest.isShortTerm,
        termYears: contest.termYears,
        voteFor: contest.voteFor,
        electionDate: contest.electionDate,
        contestTitle: contest.contestTitle,
        sourceUrl: contest.sourceUrl,
        winnerName: entry.display,
        votes: entry.votes,
      });
    }

    // Count any remaining open seat(s) where no named candidate existed beside unnamed write-ins.
    if (ranked.length < contest.voteFor && unnamedWriteInRemainder > 0) {
      skippedWriteInWins += contest.voteFor - ranked.length;
    }
  }

  // Group winners by district; sort newest election first so later winners win on seat/person conflicts.
  const winnersByDistrict = new Map<string, IaContestWinner[]>();
  for (const w of allWinners) {
    const list = winnersByDistrict.get(w.districtName) ?? [];
    list.push(w);
    winnersByDistrict.set(w.districtName, list);
  }

  const rawRows: DirectoryRow[] = [];
  const boards: IaSchoolBoardSummary[] = [];
  const unread: string[] = [];
  let skippedSmallBoards = 0;

  for (const [districtName, winners] of winnersByDistrict) {
    const yearMap = regularSeatsByDistrict.get(districtName);
    const regularCycles = yearMap ? [...yearMap.keys()].sort(byteOrder).slice(-2) : [];
    const regularSeatsTotal = regularCycles.reduce((acc, y) => acc + (yearMap?.get(y) ?? 0), 0);

    // Iowa school boards legally have 5 or 7 members (Iowa Code § 277.23). Use verified audit
    // sizes for the 22 held boards; otherwise accept only legal two-cycle totals (5 or 7).
    const verifiedSize = verifiedSizes[districtName];
    const bodySize =
      verifiedSize !== undefined
        ? verifiedSize
        : regularCycles.length >= 2 && (regularSeatsTotal === 5 || regularSeatsTotal === 7)
          ? regularSeatsTotal
          : null;
    if (regularCycles.length >= 2 && regularSeatsTotal <= 2) {
      skippedSmallBoards += 1;
    }

    winners.sort(
      (a, b) =>
        byteOrder(b.electionDate, a.electionDate) ||
        b.votes - a.votes ||
        byteOrder(a.winnerName, b.winnerName),
    );

    const seenPeople = new Set<string>();
    const seatCounts = new Map<string, number>();
    const electionYears = regularCycles.map((d) => Number(d.slice(0, 4)));

    let directorCount = 0;
    let vacancyWinners = 0;

    for (const w of winners) {
      const electionYear = Number(w.electionDate.slice(0, 4));
      const termStart = `${String(electionYear)}-12`;
      const termEnd = w.isShortTerm
        ? `${String(electionYear + 2)}-11`
        : w.isVacancy
          ? null
          : `${String(electionYear + 4)}-12`;

      // Do not seat short-term winners whose 2-year term is past the 1-year reader floor.
      if (w.isShortTerm && isTermEndBeyondReaderFloor(termEnd, opts.readOn)) {
        continue;
      }

      const cleanedName = titleCaseName(w.winnerName);
      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${districtName} | ${w.contestTitle} | ${w.winnerName}`);
        continue;
      }

      const personKey = holder.full.toLowerCase();
      if (seenPeople.has(personKey)) continue;

      // For single-member director districts, a newer election (e.g. vacancy) replaces an older winner in that same district.
      if (w.seat !== 'At-Large' && w.voteFor === 1) {
        const seatKey = w.seat.toLowerCase();
        if ((seatCounts.get(seatKey) ?? 0) >= 1) continue;
        seatCounts.set(seatKey, 1);
      }

      // Never emit more directors than the proven board size when a vacancy adds an extra winner.
      if (bodySize !== null && directorCount >= bodySize) continue;

      seenPeople.add(personKey);
      directorCount += 1;
      if (w.isVacancy || w.isShortTerm) vacancyWinners += 1;

      rawRows.push(
        directoryRow({
          directory: IA_CLARITY_SCHOOL_BOARDS.key,
          unit: {
            state: 'IA',
            name: districtName,
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'School Director',
          bodyName: `${districtName} Board of Directors`,
          seat: w.seat,
          holder,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth: 11,
          electionYears,
          bodySize,
          sourceUrl: w.sourceUrl,
          quote: words(
            `${w.contestTitle} | ${w.electionDate} | ${holder.full} (${String(w.votes)} votes)`,
          ),
          readOn: opts.readOn,
          asOf: w.electionDate,
        }),
      );
    }

    boards.push({
      districtName,
      regularSeatsTotal,
      bodySize,
      directorCount,
      vacancyWinners,
    });
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  boards.sort((a, b) => byteOrder(a.districtName, b.districtName));

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    boards,
    droppedContact: clean.droppedContact,
    skippedTies,
    skippedWriteInWins,
    skippedSmallBoards,
    unread: withoutContact(unread),
  };
}

/**
 * Fetches live Iowa odd-year Clarity `current_ver.txt` + `json/en/summary.json` payloads and
 * parses sitting Iowa school board directors into a `DirectoryRead`.
 */
export async function readIaClaritySchoolBoards(
  ctx: RunContext,
  opts: { readonly sites?: readonly IaClaritySchoolSite[] } = {},
): Promise<DirectoryRead> {
  const directory = IA_CLARITY_SCHOOL_BOARDS.key;
  const sites = opts.sites ?? IA_CLARITY_SCHOOL_SITES;
  const cycles: IaClarityCycleInput[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const site of sites) {
    let version = site.fallbackVersion;
    const verUrl = new URL('current_ver.txt', site.siteUrl).toString();
    const verRes = await fetchBody(ctx, verUrl, {
      class: 'adapter',
      maxBytes: 1024,
      state: 'IA',
    });
    if (verRes.kind === 'ok') {
      const candidate = words(Buffer.from(verRes.bytes).toString('utf8'));
      if (/^\d{1,12}$/u.test(candidate)) version = candidate;
    }

    const summaryUrl = new URL(`${version}/json/en/summary.json`, site.siteUrl).toString();
    const sumRes = await fetchBody(ctx, summaryUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IA',
    });
    if (sumRes.kind === 'ok') {
      try {
        const payload: unknown = JSON.parse(Buffer.from(sumRes.bytes).toString('utf8'));
        cycles.push({
          electionDate: site.electionDate,
          payload,
          sourceUrl: sumRes.finalUrl,
        });
      } catch {
        failed.push(sumRes.finalUrl);
      }
    } else if (sumRes.kind === 'refused') {
      refused.push(sumRes.url);
    } else if (sumRes.kind === 'deferred') {
      return readFailure(directory, sumRes);
    } else {
      failed.push(sumRes.url);
    }
  }

  if (cycles.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: IA_CLARITY_SCHOOL_BASE, status: null };
    }
    return { kind: 'fetch_error', directory, url: IA_CLARITY_SCHOOL_BASE };
  }

  const parsed = parseIaClaritySchoolSummaries(cycles, { readOn: ctx.today });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: IA_CLARITY_SCHOOL_BASE };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, cycles.length, parsed.droppedContact, parsed.unread.length),
    refused,
    failed,
    unreadLines: parsed.unread,
  };
}
