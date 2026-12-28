// Minnesota Secretary of State school board election winners reader (`mn-sos-school-boards`).
//
// Parses Minnesota's official 16-column semicolon-delimited school district race files
// (`sdrace.txt`) across multiple election cycles (2022-2026) to assemble sitting school board
// members and regular-cycle board sizes across ~328 Minnesota Independent School Districts (ISD)
// and Special School Districts (SSD).
//
// Key properties:
// - Preserves ISD / SSD district numbers (`ISD #1`, `SSD #6`) and derives the federal ST_LEAID
//   key (`MN-01` + 4-digit zero-padded number for ISD, `MN-03` + 4-digit number for SSD) so
//   every contest joins unambiguously to its Census/NCES school district unit.
// - Sums votes across county lines for multi-county districts, skips aggregate `WRITE-IN**`
//   rows, holds ties at the seat cutoff, and keeps the last two regular cycles plus any special
//   election winners.
// - Computes `bodySize` from the sum of regular-cycle seat counts across the last two regular
//   cycles while excluding special/unexpired contests from the sum.
// - Enforces strict PII stripping via `cleanRows` and `withoutContact`.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { extOf, saveIdOf } from '../../owner-saves/match.ts';
import { decodeText } from '../state-results/read.ts';
import { mnSchoolDistrictByCode, mnSchoolDistrictByName } from './mn-school-districts.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-sos-school-boards'] as const;

export const MN_SDRACE_BASE_URL = 'https://electionresultsfiles.sos.mn.gov';
export const MN_SOS_RESULTS_OWNER_SAVE_ID = 'mn-sos-results-files';

/** Default recent Minnesota November school election dates covered by `sdrace.txt`. */
export const MN_SCHOOL_ELECTION_DATES = [
  '2022-11-08',
  '2023-11-07',
  '2024-11-05',
  '2025-11-04',
  '2026-11-03',
] as const;

export const MN_SOS_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Secretary of State — School Board Election Winners (sdrace.txt)',
  publisher: 'Minnesota Secretary of State',
  url: `${MN_SDRACE_BASE_URL}/20261103/sdrace.txt`,
  hosts: ['electionresultsfiles.sos.mn.gov'],
  form: 'csv',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://electionresultsfiles.sos.mn.gov/',
    sentence:
      'Official static semicolon-delimited election results media files published by the Minnesota Secretary of State for public consumption.',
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
    'Parses multi-cycle 16-column semicolon-delimited sdrace.txt files to derive sitting Minnesota school board members (last two regular cycles plus special elections) and regular-cycle board sizes keyed by ISD/SSD number.',
};

const MAX_BYTES = 8_000_000;
const MN_COLUMNS = 16;
const ISD_SSD_RE = /\((ISD|SSD)\s*#?\s*0*(\d{1,4})\)/iu;
const ELECT_COUNT_RE = /\(Elect\s+([1-9]\d*)\)/iu;
const SPECIAL_RE = /\b(?:special\s+election|unexpired\s+term|to\s+fill\s+(?:a\s+)?vacancy)\b/iu;
const SEAT_RE = /\b(District\s+0*\d{1,2}|Subdistrict\s+0*\d{1,2}|Seat\s+[A-Z0-9]+|At[- ]Large)\b/iu;
const WRITE_IN_RE = /^write[- ]?ins?\**$/iu;
const SDRACE_SAVE_RE = /^mn-sos-results-files-sdrace-(\d{4})(\d{2})(\d{2})\.txt$/iu;
const QUESTION_CHOICES: ReadonlySet<string> = new Set(['YES', 'NO']);

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Extracts the ISO election date (`YYYY-MM-DD`) from an owner-saved `mn-sos-results-files-sdrace-YYYYMMDD.txt` filename. */
export function mnSdraceDateFromFilename(name: string): string | null {
  const match = SDRACE_SAVE_RE.exec(name.trim());
  if (match === null) return null;
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the canonical `sdrace.txt` URL for an ISO election date (`YYYY-MM-DD`). */
export function mnSdraceUrl(electionDate: string): string {
  if (!IsoDateSchema.safeParse(electionDate).success) {
    throw new Error(`Invalid Minnesota election date: ${electionDate}`);
  }
  const compact = electionDate.replaceAll('-', '');
  return `${MN_SDRACE_BASE_URL}/${compact}/sdrace.txt`;
}

/**
 * Formats Minnesota's federal ST_LEAID district identifier from ISD/SSD type and number.
 * ISD uses type `01` and SSD uses type `03` (for example ISD 712 -> `MN-010712`, SSD 1 -> `MN-030001`).
 */
export function mnFederalDistrictId(kind: 'ISD' | 'SSD', districtNumber: number): string {
  const prefix = kind === 'SSD' ? '03' : '01';
  return `MN-${prefix}${String(districtNumber).padStart(4, '0')}`;
}

const MN_UNIT_ISD_SSD_RE =
  /\b(?<kind>isd|independent\s+school\s+district|ssd|special\s+school\s+district)\s*(?:no\.?\s*|#\s*)?0*(?<num>\d{1,4})\b/iu;
const MN_UNIT_GENERIC_RE =
  /\b(?:(?:public\s+)?school\s+district\s*(?:no\.?\s*|#\s*)?|no\.?\s*)0*(?<num>\d{1,4})\b/iu;

function parseMnUnitDistrictId(
  name: string,
): { readonly kind: 'ISD' | 'SSD' | null; readonly num: number } | null {
  const explicit = MN_UNIT_ISD_SSD_RE.exec(name);
  if (explicit?.groups?.['num'] !== undefined) {
    const num = Number(explicit.groups['num']);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    const rawKind = (explicit.groups['kind'] ?? '').toLowerCase();
    return { kind: rawKind.startsWith('s') ? 'SSD' : 'ISD', num };
  }
  const generic = MN_UNIT_GENERIC_RE.exec(name);
  if (generic?.groups?.['num'] !== undefined) {
    const num = Number(generic.groups['num']);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    return { kind: null, num };
  }
  return null;
}

/**
 * Builds an unambiguous lookup from `ISD #N` / `SSD #N` and `MN-01NNNN` / `MN-03NNNN` to canonical
 * Minnesota school district jurisdiction names so `sdrace.txt` winners match their state units.
 */
export function mnDistrictNamesFromUnits(
  units: readonly { readonly state: string; readonly kind: string; readonly name: string }[],
): ReadonlyMap<string, string> {
  const explicit = new Map<string, string | null>();
  const genericByNum = new Map<number, string[]>();

  const record = (map: Map<string, string | null>, key: string, name: string): void => {
    const existing = map.get(key);
    if (existing === undefined) map.set(key, name);
    else if (existing !== name) map.set(key, null);
  };

  for (const unit of units) {
    if (unit.state !== 'MN' || unit.kind !== 'school_district') continue;
    const parsed = parseMnUnitDistrictId(unit.name);
    if (parsed !== null) {
      if (parsed.kind !== null) {
        record(explicit, `${parsed.kind} #${String(parsed.num)}`, unit.name);
        record(explicit, mnFederalDistrictId(parsed.kind, parsed.num), unit.name);
      } else {
        const list = genericByNum.get(parsed.num) ?? [];
        if (!list.includes(unit.name)) list.push(unit.name);
        genericByNum.set(parsed.num, list);
      }
      continue;
    }
    const entry = mnSchoolDistrictByName(unit.name);
    if (entry !== null && (entry.kind === 'ISD' || entry.kind === 'SSD')) {
      record(explicit, `${entry.kind} #${String(entry.number)}`, unit.name);
      record(explicit, mnFederalDistrictId(entry.kind, entry.number), unit.name);
    }
  }

  const out = new Map<string, string>();
  for (const [key, name] of explicit) {
    if (name !== null) out.set(key, name);
  }
  for (const [num, names] of genericByNum) {
    const [only] = names;
    if (names.length !== 1 || only === undefined) continue;
    const isdCode = `ISD #${String(num)}`;
    const isdLeaid = mnFederalDistrictId('ISD', num);
    const ssdCode = `SSD #${String(num)}`;
    const ssdLeaid = mnFederalDistrictId('SSD', num);
    if (!explicit.has(isdCode)) {
      out.set(isdCode, only);
      out.set(isdLeaid, only);
    } else if (!explicit.has(ssdCode)) {
      out.set(ssdCode, only);
      out.set(ssdLeaid, only);
    }
  }
  return out;
}

/** First Monday of January following a November election (Minnesota statutory school board start). */
export function mnSchoolTermStart(electionDate: string): string {
  const year = Number(electionDate.slice(0, 4)) + 1;
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const dow = jan1.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const offset = dow === 1 ? 0 : (8 - dow) % 7;
  const day = 1 + offset;
  return `${String(year)}-01-${String(day).padStart(2, '0')}`;
}

function titleCaseCandidate(raw: string): string {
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

export type MnSdraceCycleInput = {
  readonly electionDate: string;
  readonly text: string;
  readonly sourceUrl?: string;
};

export type MnSchoolContestWinner = {
  readonly districtKind: 'ISD' | 'SSD';
  readonly districtNumber: number;
  readonly districtCode: string;
  readonly stLeaid: string;
  readonly contestTitle: string;
  readonly seat: string | null;
  readonly electCount: number;
  readonly isSpecial: boolean;
  readonly electionDate: string;
  readonly termStart: string;
  readonly termEnd: string | null;
  readonly winnerName: string;
  readonly votes: number;
  readonly sourceUrl: string;
};

export type MnSchoolBoardSummary = {
  readonly districtCode: string;
  readonly districtKind: 'ISD' | 'SSD';
  readonly districtNumber: number;
  readonly stLeaid: string;
  readonly regularCycles: readonly string[];
  readonly bodySize: number | null;
  readonly sittingCount: number;
  readonly specialWinnerCount: number;
};

export type MnSdraceParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly boards: readonly MnSchoolBoardSummary[];
  readonly winners: readonly MnSchoolContestWinner[];
  readonly droppedContact: number;
  readonly skippedTies: number;
  readonly skippedWriteInWins: number;
  readonly skippedFutureStart: number;
  readonly unread: readonly string[];
};

type ParsedContest = {
  readonly districtKind: 'ISD' | 'SSD';
  readonly districtNumber: number;
  readonly districtCode: string;
  readonly stLeaid: string;
  readonly contestTitle: string;
  readonly seat: string | null;
  readonly electCount: number;
  readonly isSpecial: boolean;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly votesByCandidate: Map<string, number>;
};

/**
 * Parses one Minnesota `sdrace.txt` file into per-contest vote totals and top-N winners.
 * Ties at the seat cutoff are held rather than broken arbitrarily.
 */
export function parseMnSdraceCycle(input: MnSdraceCycleInput): {
  readonly contests: readonly ParsedContest[];
  readonly winners: readonly MnSchoolContestWinner[];
  readonly skippedTies: number;
  readonly skippedWriteInWins: number;
} | null {
  if (!IsoDateSchema.safeParse(input.electionDate).success) return null;
  const sourceUrl = input.sourceUrl ?? mnSdraceUrl(input.electionDate);
  const stripped = input.text.startsWith('\uFEFF') ? input.text.slice(1) : input.text;
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  if (lines.length === 0) return null;

  const contests = new Map<string, ParsedContest>();

  for (const line of lines) {
    const cells = line.split(';');
    if (cells.length < MN_COLUMNS) continue;
    if (words(cells[0] ?? '') !== 'MN') continue;

    const officeId = words(cells[3] ?? '');
    const contestTitle = words(cells[4] ?? '');
    const rawCandidate = words(cells[7] ?? '');
    const suffix = words(cells[8] ?? '');
    const rawVotes = words(cells[13] ?? '').replaceAll(',', '');
    if (contestTitle === '' || !/^\d+$/u.test(rawVotes)) continue;

    const idMatch = ISD_SSD_RE.exec(contestTitle);
    if (idMatch === null) continue;
    const districtKind = (idMatch[1] ?? 'ISD').toUpperCase() === 'SSD' ? 'SSD' : 'ISD';
    const districtNumber = Number(idMatch[2]);
    if (!Number.isSafeInteger(districtNumber) || districtNumber <= 0) continue;

    const districtCode = `${districtKind} #${String(districtNumber)}`;
    const stLeaid = mnFederalDistrictId(districtKind, districtNumber);
    const electMatch = ELECT_COUNT_RE.exec(contestTitle);
    const electCount = electMatch?.[1] !== undefined ? Number(electMatch[1]) : 1;
    const isSpecial = SPECIAL_RE.test(contestTitle);
    const seatMatch = SEAT_RE.exec(contestTitle);
    const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;

    const key = `${officeId}\u0000${contestTitle}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = {
        districtKind,
        districtNumber,
        districtCode,
        stLeaid,
        contestTitle,
        seat,
        electCount,
        isSpecial,
        electionDate: input.electionDate,
        sourceUrl,
        votesByCandidate: new Map<string, number>(),
      };
      contests.set(key, contest);
    }

    const fullCandidate =
      suffix !== '' && !rawCandidate.toLowerCase().endsWith(suffix.toLowerCase())
        ? `${rawCandidate} ${suffix}`
        : rawCandidate;
    if (fullCandidate === '') continue;

    const votes = Number(rawVotes);
    contest.votesByCandidate.set(
      fullCandidate,
      (contest.votesByCandidate.get(fullCandidate) ?? 0) + votes,
    );
  }

  const parsedContests: ParsedContest[] = [];
  const winners: MnSchoolContestWinner[] = [];
  let skippedTies = 0;
  let skippedWriteInWins = 0;

  for (const contest of contests.values()) {
    const namesUpper = [...contest.votesByCandidate.keys()].map((n) => n.toUpperCase());
    if (namesUpper.length > 0 && namesUpper.every((n) => QUESTION_CHOICES.has(n))) {
      continue;
    }
    parsedContests.push(contest);

    const ranked = [...contest.votesByCandidate.entries()].sort(
      (a, b) => b[1] - a[1] || byteOrder(a[0], b[0]),
    );
    if (ranked.length === 0) continue;

    // Check for an exact tie at the seat cutoff boundary.
    const cutoff = contest.electCount;
    if (ranked.length > cutoff) {
      const lastIn = ranked[cutoff - 1];
      const firstOut = ranked[cutoff];
      if (lastIn !== undefined && firstOut !== undefined && lastIn[1] === firstOut[1]) {
        skippedTies += 1;
        continue;
      }
    }

    const termStart = mnSchoolTermStart(contest.electionDate);
    const termEnd = contest.isSpecial ? null : `${String(Number(termStart.slice(0, 4)) + 4)}-01`;
    const writeInTotal = [...contest.votesByCandidate.entries()].reduce(
      (sum, [name, votes]) => (WRITE_IN_RE.test(name) && votes > 0 ? sum + votes : sum),
      0,
    );

    let namedRank = 0;
    for (const [candidate, votes] of ranked.slice(0, cutoff)) {
      if (votes <= 0) continue;
      if (WRITE_IN_RE.test(candidate)) {
        skippedWriteInWins += 1;
        continue;
      }
      const displacedByWriteIns =
        writeInTotal > 0 && namedRank + Math.floor(writeInTotal / votes) >= cutoff;
      namedRank += 1;
      if (displacedByWriteIns) {
        skippedWriteInWins += 1;
        continue;
      }
      winners.push({
        districtKind: contest.districtKind,
        districtNumber: contest.districtNumber,
        districtCode: contest.districtCode,
        stLeaid: contest.stLeaid,
        contestTitle: contest.contestTitle,
        seat: contest.seat,
        electCount: contest.electCount,
        isSpecial: contest.isSpecial,
        electionDate: contest.electionDate,
        termStart,
        termEnd,
        winnerName: candidate,
        votes,
        sourceUrl: contest.sourceUrl,
      });
    }
  }

  return { contests: parsedContests, winners, skippedTies, skippedWriteInWins };
}

export type MnSdraceMergeOptions = {
  readonly readOn: string;
  /** Optional map from `ISD #9` / `SSD #1` or `MN-010009` to canonical district display name. */
  readonly districtNames?: ReadonlyMap<string, string>;
  /**
   * Include winners whose statutory term starts after `readOn` (for example Nov 2026 winners who
   * take office on the first Monday of January 2027). Defaults to `false` so incoming winners do
   * not prematurely replace sitting members before inauguration.
   */
  readonly includeFutureTerms?: boolean;
};

/**
 * Merges multiple Minnesota `sdrace.txt` election cycles into sitting school board `DirectoryRow`
 * entries. Keeps the last two regular cycles per district plus newer special-election winners,
 * and derives `bodySize` from the sum of regular-cycle seats across those two cycles.
 */
export function parseMnSdraceFiles(
  cycles: readonly MnSdraceCycleInput[],
  opts: MnSdraceMergeOptions,
): MnSdraceParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success || cycles.length === 0) return null;

  const includeFutureTerms = opts.includeFutureTerms ?? false;
  const allContests: ParsedContest[] = [];
  const allWinners: MnSchoolContestWinner[] = [];
  let skippedTies = 0;
  let skippedWriteInWins = 0;
  let skippedFutureStart = 0;

  for (const cycle of cycles) {
    const parsed = parseMnSdraceCycle(cycle);
    if (parsed === null) continue;
    allContests.push(...parsed.contests);
    allWinners.push(...parsed.winners);
    skippedTies += parsed.skippedTies;
    skippedWriteInWins += parsed.skippedWriteInWins;
  }

  if (allContests.length === 0) return null;

  // Group contests and winners by district code (`ISD #9`, `SSD #1`).
  const contestsByDistrict = new Map<string, ParsedContest[]>();
  for (const c of allContests) {
    const list = contestsByDistrict.get(c.districtCode) ?? [];
    list.push(c);
    contestsByDistrict.set(c.districtCode, list);
  }
  const winnersByDistrict = new Map<string, MnSchoolContestWinner[]>();
  for (const w of allWinners) {
    const list = winnersByDistrict.get(w.districtCode) ?? [];
    list.push(w);
    winnersByDistrict.set(w.districtCode, list);
  }

  const rawRows: DirectoryRow[] = [];
  const boards: MnSchoolBoardSummary[] = [];
  const keptWinners: MnSchoolContestWinner[] = [];
  const unread: string[] = [];

  for (const [districtCode, dContests] of contestsByDistrict) {
    const sample = dContests[0];
    if (!sample) continue;

    // Eligible cycles whose terms have started by `readOn` (or all if `includeFutureTerms`).
    const eligibleContests = dContests.filter((c) => {
      const starts = mnSchoolTermStart(c.electionDate);
      return includeFutureTerms || starts <= opts.readOn;
    });
    const regularDates = [
      ...new Set(eligibleContests.filter((c) => !c.isSpecial).map((c) => c.electionDate)),
    ]
      .sort(byteOrder)
      .slice(-2);
    const activeRegularSet = new Set(regularDates);
    const earliestActiveRegular = regularDates[0] ?? '0000-00-00';

    // Regular-cycle board size is the sum of regular seats over the last two regular cycles.
    const regularSeatsSum = eligibleContests
      .filter((c) => !c.isSpecial && activeRegularSet.has(c.electionDate))
      .reduce((acc, c) => acc + c.electCount, 0);
    const verifiedEntry = mnSchoolDistrictByCode(sample.districtKind, sample.districtNumber);
    const bodySize =
      regularDates.length >= 2 && regularSeatsSum >= 3 && regularSeatsSum <= 15
        ? regularSeatsSum
        : (verifiedEntry?.verifiedSeats ?? null);

    const districtWinners = (winnersByDistrict.get(districtCode) ?? []).filter((w) => {
      if (!includeFutureTerms && w.termStart > opts.readOn) {
        skippedFutureStart += 1;
        return false;
      }
      if (!w.isSpecial) return activeRegularSet.has(w.electionDate);
      return w.electionDate >= earliestActiveRegular;
    });

    // Sort newest election first so a newer special or re-election supersedes an older row for the same person.
    districtWinners.sort(
      (a, b) =>
        byteOrder(b.electionDate, a.electionDate) ||
        b.votes - a.votes ||
        byteOrder(a.winnerName, b.winnerName),
    );

    const seenPeople = new Set<string>();
    const unitName =
      opts.districtNames?.get(sample.stLeaid) ??
      opts.districtNames?.get(districtCode) ??
      verifiedEntry?.unitName ??
      `${sample.districtKind === 'SSD' ? 'Special School District' : 'Independent School District'} No. ${String(sample.districtNumber)}`;

    const electionYears = [...new Set(regularDates.map((d) => Number(d.slice(0, 4))))].sort(
      (a, b) => a - b,
    );

    let sittingCount = 0;
    let specialWinnerCount = 0;

    for (const w of districtWinners) {
      const cleanedName = titleCaseCandidate(w.winnerName);
      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${districtCode} | ${w.contestTitle} | ${w.winnerName}`);
        continue;
      }

      const personKey = holder.full.toLowerCase();
      if (seenPeople.has(personKey)) continue;
      seenPeople.add(personKey);

      sittingCount += 1;
      if (w.isSpecial) specialWinnerCount += 1;
      keptWinners.push(w);

      rawRows.push(
        directoryRow({
          directory: MN_SOS_SCHOOL_BOARDS.key,
          unit: {
            state: 'MN',
            name: unitName,
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'School Board Member',
          bodyName: `${unitName} School Board`,
          seat: w.seat,
          holder,
          termStart: w.termStart,
          termEnd: w.termEnd,
          selection: 'elected',
          electionMonth: 11,
          electionYears,
          bodySize,
          sourceUrl: w.sourceUrl,
          quote: words(
            `${w.contestTitle} [${w.stLeaid}] | ${w.electionDate} | ${holder.full} (${String(w.votes)} votes)`,
          ),
          readOn: opts.readOn,
          asOf: w.electionDate,
        }),
      );
    }

    boards.push({
      districtCode,
      districtKind: sample.districtKind,
      districtNumber: sample.districtNumber,
      stLeaid: sample.stLeaid,
      regularCycles: regularDates,
      bodySize,
      sittingCount,
      specialWinnerCount,
    });
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  boards.sort(
    (a, b) => a.districtNumber - b.districtNumber || byteOrder(a.districtCode, b.districtCode),
  );

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    boards,
    winners: keptWinners,
    droppedContact: clean.droppedContact,
    skippedTies,
    skippedWriteInWins,
    skippedFutureStart,
    unread: withoutContact(unread),
  };
}

async function loadOwnerSavedSdraceCycles(
  ctx: RunContext,
  requestedDates: readonly string[],
): Promise<readonly MnSdraceCycleInput[]> {
  const bucket = ctx.bucket as Partial<RunContext['bucket']>;
  if (typeof bucket.readIndexFile !== 'function') return [];
  const index = await readOwnerSavesIndex(ctx);
  if (index === null) return [];
  const indexGeneratedMs = Date.parse(index.generated_at);
  const now = (ctx as Partial<RunContext>).now;
  if (now instanceof Date && indexGeneratedMs > now.getTime()) return [];

  const allowedDates = new Set(requestedDates);
  const candidates = index.saves
    .filter((save) => save.item_id === MN_SOS_RESULTS_OWNER_SAVE_ID && save.folder === 'mn')
    .map((save) => ({ save, electionDate: mnSdraceDateFromFilename(save.name) }))
    .filter(
      (
        entry,
      ): entry is { readonly save: (typeof index.saves)[number]; readonly electionDate: string } =>
        entry.electionDate !== null &&
        entry.electionDate <= ctx.today &&
        allowedDates.has(entry.electionDate),
    )
    .sort((a, b) => Date.parse(b.save.saved_at) - Date.parse(a.save.saved_at));

  const seenDates = new Set<string>();
  const cycles: MnSdraceCycleInput[] = [];
  for (const { save, electionDate } of candidates) {
    if (seenDates.has(electionDate)) continue;
    if (
      save.bytes <= 0 ||
      save.bytes > MAX_BYTES ||
      Date.parse(save.saved_at) > indexGeneratedMs ||
      (save.via === 'folder'
        ? save.save_id !== saveIdOf(save.sha256)
        : !save.save_id.startsWith('u-'))
    ) {
      continue;
    }
    const key = bucketKeys.ownerSave(save.folder, save.save_id, extOf(save.name));
    if (typeof bucket.head === 'function') {
      const info = await ctx.bucket.head(key);
      if (info?.size !== save.bytes) continue;
    }
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null || bytes.length !== save.bytes || sha256(bytes) !== save.sha256) continue;
    seenDates.add(electionDate);
    cycles.push({
      electionDate,
      text: decodeText(bytes),
      sourceUrl: mnSdraceUrl(electionDate),
    });
  }
  cycles.sort((a, b) => byteOrder(a.electionDate, b.electionDate));
  return cycles;
}

/**
 * Reads and parses Minnesota `sdrace.txt` files for the requested November election dates
 * (defaults to `MN_SCHOOL_ELECTION_DATES`). Prefers verified owner-saved files under
 * `mn-sos-results-files` in place of live requests whenever staged in the bucket.
 */
export async function readMnSosSchoolBoards(
  ctx: RunContext,
  opts: {
    readonly dates?: readonly string[];
    readonly districtNames?: ReadonlyMap<string, string>;
    readonly includeFutureTerms?: boolean;
  } = {},
): Promise<DirectoryRead> {
  const directory = MN_SOS_SCHOOL_BOARDS.key;
  const dates = opts.dates ?? MN_SCHOOL_ELECTION_DATES;
  const savedCycles = await loadOwnerSavedSdraceCycles(ctx, dates);
  const cycles: MnSdraceCycleInput[] = [...savedCycles];
  const refused: string[] = [];
  const failed: string[] = [];

  if (cycles.length === 0) {
    for (const date of dates) {
      const url = mnSdraceUrl(date);
      const fetched = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'MN',
      });
      if (fetched.kind === 'ok') {
        cycles.push({
          electionDate: date,
          text: decodeText(fetched.bytes),
          sourceUrl: fetched.finalUrl,
        });
      } else if (fetched.kind === 'refused') {
        refused.push(fetched.url);
      } else if (fetched.kind === 'deferred') {
        return readFailure(directory, fetched);
      } else {
        failed.push(fetched.url);
      }
    }
  }

  if (cycles.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: MN_SOS_SCHOOL_BOARDS.url, status: null };
    }
    return { kind: 'fetch_error', directory, url: MN_SOS_SCHOOL_BOARDS.url };
  }

  const parsed = parseMnSdraceFiles(cycles, {
    readOn: ctx.today,
    ...(opts.districtNames !== undefined ? { districtNames: opts.districtNames } : {}),
    ...(opts.includeFutureTerms !== undefined
      ? { includeFutureTerms: opts.includeFutureTerms }
      : {}),
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: MN_SOS_SCHOOL_BOARDS.url };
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
