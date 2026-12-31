// Pennsylvania county election-board write-in award parsers, partial-supplement overwrite guard,
// and casting-of-lots tie-hold guards.
//
// Enforces three production safeguards for county election-board returns (Judge of Election,
// Majority Inspector, Minority Inspector):
// 1. Partial-supplement overwrite guard: when a county posts a narrow district recount or write-in
//    supplement PDF alongside a full county canvass (even one repeating every countywide heading
//    with zero votes), merge strictly per-contest and never overwrite or erase unaffected contests.
// 2. Certified write-in award parsing: distinguish qualified off-ballot named write-in winners
//    (including one-vote certified awards) from explicit no-winner / insufficient-threshold outcomes,
//    leaving no-winner seats open rather than inventing a winner, and hold cross-role or summary
//    contradictions for review.
// 3. Casting-of-lots tie guard: detect certified ties and hold them open (`tie_lot_pending` /
//    `holdWinner: true`) until a certified lot drawing explicitly names the winner.
import { tallyTotalVotes } from './aggregate.ts';
import type { ContestTally } from './types.ts';
import { normalizeWinnerKey, suspiciousWinnerReason } from './winner-guard.ts';

export type PaElectionBoardRole =
  'judge' | 'majority_inspector' | 'minority_inspector' | 'inspector';

export type PaContestBucket = 'judge' | 'inspector';

export type PaWriteInAwardStatus =
  | 'certified_writein_winner'
  | 'prior_on_ballot'
  | 'no_winner'
  | 'tie_lot_pending'
  | 'hold_conflict';

export type PaWriteInAwardConflict =
  | 'multiple_awards_same_precinct'
  | 'same_label_elsewhere'
  | 'other_ballot_role'
  | 'also_on_ballot'
  | 'no_write_in_votes'
  | 'exceeds_generic_writein_votes'
  | 'invalid_winner_name'
  | 'inconsistent_summary_no_writein'
  | 'missing_base_contest';

export type PaWriteInAwardRecord = {
  readonly county: string;
  readonly precinctRaw: string;
  readonly precinctKey: string;
  readonly role: PaElectionBoardRole;
  readonly contestBucket: PaContestBucket;
  readonly winnerName: string | null;
  readonly votes: number | null;
  readonly status: PaWriteInAwardStatus;
  readonly conflictReasons: readonly PaWriteInAwardConflict[];
  readonly sourceUrl?: string | null;
};

export type PaBaseContestContender = {
  readonly county: string;
  readonly precinctKey: string;
  readonly contestBucket: PaContestBucket;
  readonly ballotNames: readonly string[];
  readonly genericWriteInVotes: number;
};

export type PaTieLotContest = {
  readonly county: string;
  readonly precinctCode: string | null;
  readonly precinctLabel: string;
  readonly role: PaContestBucket;
  readonly status: 'tie_lot_pending' | 'tie_lot_resolved';
  readonly resolvedWinner: string | null;
  readonly sourceUrl?: string | null;
};

export type PaLotOutcome = {
  readonly county: string;
  readonly precinctKey: string;
  readonly role: PaContestBucket;
  readonly winnerName: string;
};

export type PaSupplementMergeResult = {
  readonly tallies: readonly ContestTally[];
  readonly updatedKeys: readonly string[];
  readonly preservedBaseCount: number;
  readonly skippedZeroVoteShells: number;
  readonly skippedOutOfScope: number;
};

export type PaEditionDeltaKind =
  | 'same'
  | 'added'
  | 'omitted'
  | 'different_label'
  | 'votes_changed'
  | 'duplicate_same'
  | 'collision';

export type PaEditionDelta = {
  readonly precinctKey: string;
  readonly role: PaElectionBoardRole;
  readonly delta: PaEditionDeltaKind;
  readonly earlierWinner: string | null;
  readonly laterWinner: string | null;
  readonly earlierVotes: number | null;
  readonly laterVotes: number | null;
};

const NO_WINNER_RE =
  /^(?:no\s+winner|no\s+candidate(?:s)?|none|no\s+one|insufficient(?:\s+votes|\s+threshold)?|no\s+qualified\s+write[- ]?in|vacant|n\/a|-+)$/iu;

const BAD_NAME_TOKEN_RE = /[@/\\]|^\s*write[- ]?in\s*$/iu;

function collapseSpaces(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ');
}

/** Normalizes a person name to lowercase alpha-only for cross-file equality checks. */
export function foldPaName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z]/gu, '');
}

/** Maps a role caption (including known print typos like "Insepctor") to a canonical board role. */
export function normalizePaBoardRole(raw: string): PaElectionBoardRole | null {
  const cleaned = collapseSpaces(raw).toLowerCase();
  if (/^judge\b/u.test(cleaned)) return 'judge';
  if (/^majority\s+in(?:spect|sepct)or\b/u.test(cleaned)) return 'majority_inspector';
  if (/^minority\s+in(?:spect|sepct)or\b/u.test(cleaned)) return 'minority_inspector';
  if (/^in(?:spect|sepct)or\b/u.test(cleaned)) return 'inspector';
  return null;
}

/** Returns the ballot contest bucket (`judge` or `inspector`) for a board role. */
export function paContestBucketOf(role: PaElectionBoardRole): PaContestBucket {
  return role === 'judge' ? 'judge' : 'inspector';
}

/**
 * Normalizes a Dauphin County precinct caption: strips ordinal suffixes inside district numbers
 * (`1ST` -> `1`), preserves ward ordering before precinct, and drops redundant municipality class
 * words without collapsing distinct district numbers.
 */
export function normalizeDauphinPrecinct(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/(\d)(?:ST|ND|RD|TH)\b/gu, '$1')
    .replace(/\b(?:BOROUGH|TOWNSHIP|PRECINCT|WARD|TWP\.?|BORO\.?)\b/gu, ' ')
    .replace(/[ -]+/gu, ' ')
    .trim();
}

/**
 * Normalizes a Bucks County precinct caption: expands `TWP` -> `TOWNSHIP` and `BORO` -> `BOROUGH`
 * while strictly preserving district letter suffixes such as `2A` (never collapsing `2A` into `2`)
 * and leading zeroes in five-digit precinct codes.
 */
export function normalizeBucksPrecinct(raw: string): string {
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/\bTWP\.?\b/gu, 'TOWNSHIP')
    .replace(/\bBORO\.?\b/gu, 'BOROUGH')
    .replace(/[ .-]+/gu, ' ')
    .trim();
  return upper;
}

/** Normalizes a Northumberland County precinct caption (expanding `Twp.` / `Boro.`). */
export function normalizeNorthumberlandPrecinct(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\bTWP\.?\b/gu, 'TOWNSHIP')
    .replace(/\bBORO\.?\b/gu, 'BOROUGH')
    .replace(/\bMT\.?\b/gu, 'MOUNT')
    .replace(/[ .-]+/gu, ' ')
    .trim();
}

/** Normalizes a Beaver County precinct caption for tie-lot matching. */
export function normalizeBeaverPrecinct(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^CITY\s+OF\s+/u, '')
    .replace(/\bPRECINCT\s+/gu, '')
    .replace(/\bTWP\.?\b/gu, 'TOWNSHIP')
    .replace(/\bBORO\.?\b/gu, 'BOROUGH')
    .replace(/[ .-]+/gu, ' ')
    .trim();
}

/** Normalizes a precinct caption using the county-appropriate normalizer. */
export function normalizePaPrecinct(county: string, raw: string): string {
  const key = county.trim().toLowerCase();
  if (key === 'dauphin') return normalizeDauphinPrecinct(raw);
  if (key === 'bucks') return normalizeBucksPrecinct(raw);
  if (key === 'northumberland') return normalizeNorthumberlandPrecinct(raw);
  if (key === 'beaver') return normalizeBeaverPrecinct(raw);
  return collapseSpaces(raw).toUpperCase();
}

function isValidAwardName(name: string): boolean {
  const cleaned = collapseSpaces(name);
  if (cleaned === '' || NO_WINNER_RE.test(cleaned)) return false;
  if (BAD_NAME_TOKEN_RE.test(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;
  return cleaned.split(' ').length >= 2;
}

function isExplicitNoWinner(raw: string): boolean {
  const cleaned = collapseSpaces(raw);
  return cleaned === '' || NO_WINNER_RE.test(cleaned);
}

// ---------------------------------------------------------------------------------------------
// 1. Dauphin County certified winners report parser.

export type DauphinAwardRowInput = {
  readonly role: string;
  readonly precinct: string;
  readonly winner: string;
};

/**
 * Parses Dauphin County certified election-board winner rows (Judge of Election, Majority
 * Inspector, Minority Inspector). Distinguishes named winners from explicit `NO WINNER` /
 * insufficient-threshold rows (leaving those open) and flags same-precinct duplicate-role awards.
 */
export function parseDauphinWriteInAwards(
  input: string | readonly DauphinAwardRowInput[],
  sourceUrl?: string,
): readonly PaWriteInAwardRecord[] {
  const rawRows: DauphinAwardRowInput[] =
    typeof input === 'string' ? parseDelimitedDauphinText(input) : [...input];

  const preliminary: PaWriteInAwardRecord[] = [];
  for (const row of rawRows) {
    const role = normalizePaBoardRole(row.role);
    if (role === null) continue;
    const precinctRaw = collapseSpaces(row.precinct);
    if (precinctRaw === '') continue;
    const precinctKey = normalizeDauphinPrecinct(precinctRaw);
    const winnerClean = collapseSpaces(row.winner);

    if (isExplicitNoWinner(winnerClean)) {
      preliminary.push({
        county: 'Dauphin',
        precinctRaw,
        precinctKey,
        role,
        contestBucket: paContestBucketOf(role),
        winnerName: null,
        votes: null,
        status: 'no_winner',
        conflictReasons: [],
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      });
      continue;
    }

    const validName = isValidAwardName(winnerClean);
    preliminary.push({
      county: 'Dauphin',
      precinctRaw,
      precinctKey,
      role,
      contestBucket: paContestBucketOf(role),
      winnerName: validName ? winnerClean : null,
      votes: null,
      status: validName ? 'certified_writein_winner' : 'hold_conflict',
      conflictReasons: validName ? [] : ['invalid_winner_name'],
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    });
  }

  return flagDuplicatePrecinctAwards(preliminary);
}

function parseDelimitedDauphinText(text: string): DauphinAwardRowInput[] {
  const rows: DauphinAwardRowInput[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const parts = line.includes('\t')
      ? line.split('\t').map(collapseSpaces)
      : line.split(/\s{2,}/u).map(collapseSpaces);
    if (parts.length < 3) continue;
    const role = parts[0] ?? '';
    if (normalizePaBoardRole(role) === null) continue;
    const precinct = parts[1] ?? '';
    const winner = parts.slice(2).join(' ');
    rows.push({ role, precinct, winner });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// 2. Bucks County certified write-in awards parser & edition diff.

export type BucksAwardRowInput = {
  readonly precinct: string;
  readonly office: string;
  readonly term?: string;
  readonly votes: number | string;
  readonly winner: string;
};

/**
 * Parses Bucks County certified write-in awards (`Judge of Election`, `Majority Inspector`,
 * `Minority Inspector`). Explicitly preserves one-vote certified awards (never applying a >=2
 * vote cutoff) and keeps `2A` precinct suffixes distinct from parent `2` precincts.
 */
export function parseBucksWriteInAwards(
  input: string | readonly BucksAwardRowInput[],
  sourceUrl?: string,
): readonly PaWriteInAwardRecord[] {
  const rawRows: BucksAwardRowInput[] =
    typeof input === 'string' ? parseDelimitedBucksText(input) : [...input];

  const preliminary: PaWriteInAwardRecord[] = [];
  for (const row of rawRows) {
    const role = normalizePaBoardRole(row.office);
    if (role === null) continue;
    const precinctRaw = collapseSpaces(row.precinct);
    if (precinctRaw === '') continue;
    const precinctKey = normalizeBucksPrecinct(precinctRaw);
    const votesNum =
      typeof row.votes === 'number'
        ? row.votes
        : /^\d+$/u.test(collapseSpaces(row.votes).replace(/,/gu, ''))
          ? Number(collapseSpaces(row.votes).replace(/,/gu, ''))
          : null;
    const winnerClean = collapseSpaces(row.winner);

    if (isExplicitNoWinner(winnerClean)) {
      preliminary.push({
        county: 'Bucks',
        precinctRaw,
        precinctKey,
        role,
        contestBucket: paContestBucketOf(role),
        winnerName: null,
        votes: votesNum,
        status: 'no_winner',
        conflictReasons: [],
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      });
      continue;
    }

    const validName = isValidAwardName(winnerClean);
    const validVotes = votesNum !== null && Number.isInteger(votesNum) && votesNum >= 1;
    const conflicts: PaWriteInAwardConflict[] = [];
    if (!validName) conflicts.push('invalid_winner_name');
    if (!validVotes) conflicts.push('no_write_in_votes');

    preliminary.push({
      county: 'Bucks',
      precinctRaw,
      precinctKey,
      role,
      contestBucket: paContestBucketOf(role),
      winnerName: validName ? winnerClean : null,
      votes: votesNum,
      status: conflicts.length === 0 ? 'certified_writein_winner' : 'hold_conflict',
      conflictReasons: conflicts,
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    });
  }

  return flagDuplicatePrecinctAwards(preliminary);
}

function parseDelimitedBucksText(text: string): BucksAwardRowInput[] {
  const rows: BucksAwardRowInput[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const parts = line.includes('\t')
      ? line.split('\t').map(collapseSpaces)
      : line.split(/\s{2,}/u).map(collapseSpaces);
    if (parts.length < 4) continue;
    const precinct = parts[0] ?? '';
    const office = parts[1] ?? '';
    if (normalizePaBoardRole(office) === null) continue;
    if (parts.length >= 5) {
      rows.push({
        precinct,
        office,
        term: parts[2] ?? '',
        votes: parts[3] ?? '',
        winner: parts.slice(4).join(' '),
      });
    } else {
      rows.push({
        precinct,
        office,
        votes: parts[2] ?? '',
        winner: parts[3] ?? '',
      });
    }
  }
  return rows;
}

/**
 * Compares an earlier and a later Bucks write-in award edition per `(precinctKey, role)` so
 * label edits, vote updates, additions, omissions, and duplicate collisions are surfaced explicitly.
 */
export function diffBucksWriteInEditions(
  earlier: readonly PaWriteInAwardRecord[],
  later: readonly PaWriteInAwardRecord[],
): readonly PaEditionDelta[] {
  const group = (rows: readonly PaWriteInAwardRecord[]) => {
    const map = new Map<string, PaWriteInAwardRecord[]>();
    for (const row of rows) {
      const key = `${row.precinctKey}\u0000${row.role}`;
      const list = map.get(key);
      if (list === undefined) map.set(key, [row]);
      else list.push(row);
    }
    return map;
  };
  const ear = group(earlier);
  const lat = group(later);
  const keys = [...new Set([...ear.keys(), ...lat.keys()])].sort();

  const deltas: PaEditionDelta[] = [];
  for (const key of keys) {
    const [precinctKey = '', roleRaw = 'judge'] = key.split('\u0000');
    const role = roleRaw as PaElectionBoardRole;
    const av = ear.get(key) ?? [];
    const bv = lat.get(key) ?? [];
    const a = av[0];
    const b = bv[0];

    let delta: PaEditionDeltaKind;
    if (av.length > 1 || bv.length > 1) {
      const distinctNames = new Set(
        [...av, ...bv].map((r) => foldPaName(r.winnerName ?? '')).filter((n) => n !== ''),
      );
      delta =
        distinctNames.size <= 1 && av.length > 0 && bv.length > 0 ? 'duplicate_same' : 'collision';
    } else if (a === undefined) {
      delta = 'added';
    } else if (b === undefined) {
      delta = 'omitted';
    } else if (foldPaName(a.winnerName ?? '') !== foldPaName(b.winnerName ?? '')) {
      delta = 'different_label';
    } else if (a.votes !== b.votes) {
      delta = 'votes_changed';
    } else {
      delta = 'same';
    }

    deltas.push({
      precinctKey,
      role,
      delta,
      earlierWinner: a?.winnerName ?? null,
      laterWinner: b?.winnerName ?? null,
      earlierVotes: a?.votes ?? null,
      laterVotes: b?.votes ?? null,
    });
  }
  return deltas;
}

// ---------------------------------------------------------------------------------------------
// 3. Northumberland County write-in winners parser.

export type NorthumberlandSummaryCheck = ReadonlyMap<
  string,
  { readonly genericWriteInVotes: number; readonly totalVotes: number }
>;

/**
 * Parses Northumberland County write-in winner lines (`<Precinct>\t<Judge|Inspector|Insepctor of Elections>\t<Name>`).
 * Normalizes the known "Insepctor" print typo and cross-checks against official summary write-in
 * totals when provided, holding any row whose official summary reports zero write-in votes.
 */
export function parseNorthumberlandWriteInAwards(
  text: string,
  options?: {
    readonly summaryByPrecinctRole?: NorthumberlandSummaryCheck;
    readonly sourceUrl?: string;
  },
): readonly PaWriteInAwardRecord[] {
  const preliminary: PaWriteInAwardRecord[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const match = /^([^\t\n]+?)\t(Judge|In(?:spect|sepct)or)\s+of\s+Elections?\t([^\t\n]+)$/iu.exec(
      line,
    );
    if (match === null) continue;
    const precinctRaw = collapseSpaces(match[1] ?? '');
    const role = normalizePaBoardRole(match[2] ?? '');
    const winnerClean = collapseSpaces(match[3] ?? '');
    if (precinctRaw === '' || role === null) continue;
    const precinctKey = normalizeNorthumberlandPrecinct(precinctRaw);

    if (isExplicitNoWinner(winnerClean)) {
      preliminary.push({
        county: 'Northumberland',
        precinctRaw,
        precinctKey,
        role,
        contestBucket: paContestBucketOf(role),
        winnerName: null,
        votes: null,
        status: 'no_winner',
        conflictReasons: [],
        ...(options?.sourceUrl !== undefined ? { sourceUrl: options.sourceUrl } : {}),
      });
      continue;
    }

    const conflicts: PaWriteInAwardConflict[] = [];
    const validName = isValidAwardName(winnerClean);
    if (!validName) conflicts.push('invalid_winner_name');

    const summaryKey = `${precinctKey}|${paContestBucketOf(role)}`;
    const summary = options?.summaryByPrecinctRole?.get(summaryKey);
    if (summary !== undefined && summary.genericWriteInVotes <= 0) {
      conflicts.push('inconsistent_summary_no_writein');
    }

    preliminary.push({
      county: 'Northumberland',
      precinctRaw,
      precinctKey,
      role,
      contestBucket: paContestBucketOf(role),
      winnerName: validName ? winnerClean : null,
      votes:
        summary !== undefined && summary.genericWriteInVotes > 0
          ? summary.genericWriteInVotes
          : null,
      status: conflicts.length === 0 ? 'certified_writein_winner' : 'hold_conflict',
      conflictReasons: conflicts,
      ...(options?.sourceUrl !== undefined ? { sourceUrl: options.sourceUrl } : {}),
    });
  }

  return flagDuplicatePrecinctAwards(preliminary);
}

// ---------------------------------------------------------------------------------------------
// 4. Shared reconciliation of write-in awards against base ballot contenders.

function flagDuplicatePrecinctAwards(
  awards: readonly PaWriteInAwardRecord[],
): readonly PaWriteInAwardRecord[] {
  const byPrecinctPerson = new Map<string, number>();
  for (const row of awards) {
    if (row.winnerName === null) continue;
    const key = `${row.county.toLowerCase()}|${row.precinctKey}|${foldPaName(row.winnerName)}`;
    byPrecinctPerson.set(key, (byPrecinctPerson.get(key) ?? 0) + 1);
  }
  return awards.map((row) => {
    if (row.winnerName === null) return row;
    const key = `${row.county.toLowerCase()}|${row.precinctKey}|${foldPaName(row.winnerName)}`;
    if ((byPrecinctPerson.get(key) ?? 0) <= 1) return row;
    const conflictReasons: PaWriteInAwardConflict[] = row.conflictReasons.includes(
      'multiple_awards_same_precinct',
    )
      ? [...row.conflictReasons]
      : [...row.conflictReasons, 'multiple_awards_same_precinct'];
    return {
      ...row,
      status: 'hold_conflict',
      conflictReasons,
    };
  });
}

/**
 * Reconciles parsed county write-in awards against the ordinary base canvass contenders:
 * - Preserves `no_winner` rows as open seats (never inventing a winner);
 * - Distinguishes off-ballot write-in winners from same-contest on-ballot matches (`prior_on_ballot`
 *   in Dauphin, or `also_on_ballot` conflict in Bucks write-in-only lists);
 * - Holds cross-role ballot overlaps, zero-write-in contradictions, and vote totals exceeding
 *   the contest's generic write-in pool.
 */
export function reconcilePaWriteInAwards(
  awards: readonly PaWriteInAwardRecord[],
  baseContests: readonly PaBaseContestContender[],
): readonly PaWriteInAwardRecord[] {
  const byBucket = new Map<string, PaBaseContestContender>();
  const ballotRolesByPerson = new Map<string, Set<PaContestBucket>>();

  for (const contest of baseContests) {
    const key = `${contest.county.toLowerCase()}|${contest.precinctKey}|${contest.contestBucket}`;
    byBucket.set(key, contest);
    for (const candidate of contest.ballotNames) {
      const personKey = `${contest.county.toLowerCase()}|${contest.precinctKey}|${foldPaName(candidate)}`;
      let roles = ballotRolesByPerson.get(personKey);
      if (roles === undefined) {
        roles = new Set<PaContestBucket>();
        ballotRolesByPerson.set(personKey, roles);
      }
      roles.add(contest.contestBucket);
    }
  }

  return awards.map((award) => {
    if (award.status === 'no_winner' || award.winnerName === null) {
      return award;
    }

    const bucketKey = `${award.county.toLowerCase()}|${award.precinctKey}|${award.contestBucket}`;
    const base = byBucket.get(bucketKey);
    const conflicts: PaWriteInAwardConflict[] = [...award.conflictReasons];
    const folded = foldPaName(award.winnerName);

    if (base === undefined) {
      conflicts.push('missing_base_contest');
      return { ...award, status: 'hold_conflict', conflictReasons: dedupeConflicts(conflicts) };
    }

    const exactBallotMatch = base.ballotNames.some((n) => foldPaName(n) === folded);
    const personKey = `${award.county.toLowerCase()}|${award.precinctKey}|${folded}`;
    const otherRoleOnBallot = [...(ballotRolesByPerson.get(personKey) ?? [])].some(
      (bucket) => bucket !== award.contestBucket,
    );

    if (otherRoleOnBallot) {
      conflicts.push('other_ballot_role');
    }
    if (exactBallotMatch && award.county.toLowerCase() === 'bucks') {
      conflicts.push('also_on_ballot');
    }
    if (!exactBallotMatch && base.genericWriteInVotes <= 0) {
      conflicts.push('no_write_in_votes');
    }
    if (!exactBallotMatch && award.votes !== null && award.votes > base.genericWriteInVotes) {
      conflicts.push('exceeds_generic_writein_votes');
    }

    const uniqueConflicts = dedupeConflicts(conflicts);
    if (uniqueConflicts.length > 0) {
      return { ...award, status: 'hold_conflict', conflictReasons: uniqueConflicts };
    }
    if (exactBallotMatch) {
      return { ...award, status: 'prior_on_ballot', conflictReasons: [] };
    }
    return { ...award, status: 'certified_writein_winner', conflictReasons: [] };
  });
}

function dedupeConflicts(
  conflicts: readonly PaWriteInAwardConflict[],
): readonly PaWriteInAwardConflict[] {
  return [...new Set(conflicts)];
}

// ---------------------------------------------------------------------------------------------
// 5. Beaver County casting-of-lots tie notice parser & tie-lot hold guard.

const BEAVER_JUDGE_TIE_RE =
  /^Judge\s+of\s+Election\s*[–—-]\s*[^\n]+?\s*[–—-]\s*(.+?)\s*\(Elect\s+\d+\)\s*$/gmu;

const BEAVER_INSPECTOR_HEADING_RE = /Impacted\s+Precincts\s+with\s+Ties\s+for\s+Inspector/iu;

const BEAVER_INSPECTOR_STOP_RE = /BEAVER\s+COUNTY\s+BOARD/iu;

/**
 * Parses a Beaver County Supplemental Notice of Casting of Lots text into explicit
 * `tie_lot_pending` contests for both Judge of Election and Inspector of Elections ties
 * (handling wrapped `NN-` precinct codes across PDF text columns).
 */
export function parseBeaverTieLotNotice(
  text: string,
  options?: {
    readonly precinctLabelsByCode?: ReadonlyMap<string, string>;
    readonly sourceUrl?: string;
  },
): readonly PaTieLotContest[] {
  const contests: PaTieLotContest[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(BEAVER_JUDGE_TIE_RE)) {
    const rawLabel = collapseSpaces(match[1] ?? '');
    if (rawLabel === '') continue;
    const normalized = normalizeBeaverPrecinct(rawLabel);
    const key = `judge|${normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);
    contests.push({
      county: 'Beaver',
      precinctCode: null,
      precinctLabel: normalized,
      role: 'judge',
      status: 'tie_lot_pending',
      resolvedWinner: null,
      ...(options?.sourceUrl !== undefined ? { sourceUrl: options.sourceUrl } : {}),
    });
  }

  const headingMatch = BEAVER_INSPECTOR_HEADING_RE.exec(text);
  if (headingMatch !== null) {
    const afterHeading = text.slice(headingMatch.index);
    const stopMatch = BEAVER_INSPECTOR_STOP_RE.exec(afterHeading);
    const section = stopMatch !== null ? afterHeading.slice(0, stopMatch.index) : afterHeading;

    for (const codeMatch of section.matchAll(/(?:\d{2}-\d{2}|\b\d{2}-(?=\t|\r?\n))/gu)) {
      let code = codeMatch[0];
      if (code.endsWith('-')) {
        // Wrapped single-precinct code (`13-` or `49-` split before `01` across columns).
        code = `${code}01`;
      }
      const key = `inspector|${code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = options?.precinctLabelsByCode?.get(code) ?? code;
      contests.push({
        county: 'Beaver',
        precinctCode: code,
        precinctLabel: normalizeBeaverPrecinct(label),
        role: 'inspector',
        status: 'tie_lot_pending',
        resolvedWinner: null,
        ...(options?.sourceUrl !== undefined ? { sourceUrl: options.sourceUrl } : {}),
      });
    }
  }

  return contests;
}

/**
 * Returns true when a contest tally has an unresolved vote tie at the seat cutoff among its
 * leading named candidates (for example, two candidates tied at 1 vote for a 1-seat office).
 */
export function hasUnresolvedVoteTie(tally: ContestTally): boolean {
  const seats = tally.magnitude ?? 1;
  if (seats < 1) return false;
  const sorted = [...tally.candidates].sort((a, b) => b.votes - a.votes);
  if (sorted.length <= seats) return false;
  const lastWinning = sorted[seats - 1];
  const firstLosing = sorted[seats];
  if (lastWinning === undefined || firstLosing === undefined) return false;
  return lastWinning.votes > 0 && lastWinning.votes === firstLosing.votes;
}

function contestRoleFromName(contestName: string): PaContestBucket | null {
  if (/\bjudge\s+of\s+elections?\b/iu.test(contestName)) return 'judge';
  if (/\bin(?:spect|sepct)or\s+of\s+elections?\b/iu.test(contestName)) return 'inspector';
  return null;
}

function extractPrecinctFromContestName(county: string, contestName: string): string {
  const stripped = contestName
    .replace(/\s*\(Vote\s+for\s+\d+\)\s*/giu, ' ')
    .replace(/\b(?:majority|minority)\s+in(?:spect|sepct)or(?:\s+of\s+elections?)?\b/giu, ' ')
    .replace(/\b(?:judge|in(?:spect|sepct)or)\s+of\s+elections?\b/giu, ' ')
    .replace(/^[\s–—:-]+|[\s–—:-]+$/gu, '');
  return normalizePaPrecinct(county, stripped);
}

/**
 * Holds tied Pennsylvania election-board contests open (`holdWinner: true`, clearing any premature
 * `certifiedWinners`) whenever a contest appears on a county casting-of-lots notice or has an
 * unresolved vote tie at the seat cutoff. Only an explicit certified casting-of-lots outcome
 * releases the hold and attaches the certified winner.
 */
export function applyTieLotGuard(
  tallies: readonly ContestTally[],
  tieNotices: readonly PaTieLotContest[],
  resolvedLotOutcomes: readonly PaLotOutcome[] = [],
): {
  readonly tallies: readonly ContestTally[];
  readonly pendingTieContests: readonly string[];
  readonly resolvedTieContests: readonly string[];
} {
  const noticeIndex = new Map<string, PaTieLotContest>();
  for (const notice of tieNotices) {
    const county = notice.county.toLowerCase();
    noticeIndex.set(`${county}|${notice.role}|${notice.precinctLabel}`, notice);
    if (notice.precinctCode !== null) {
      noticeIndex.set(`${county}|${notice.role}|${notice.precinctCode.toUpperCase()}`, notice);
    }
  }

  const outcomeIndex = new Map<string, PaLotOutcome>();
  for (const outcome of resolvedLotOutcomes) {
    const county = outcome.county.toLowerCase();
    const normPrecinct = normalizePaPrecinct(outcome.county, outcome.precinctKey);
    outcomeIndex.set(`${county}|${outcome.role}|${normPrecinct}`, outcome);
  }

  const pendingTieContests: string[] = [];
  const resolvedTieContests: string[] = [];

  const updated = tallies.map((tally) => {
    const county = tally.jurisdictionText ?? '';
    const countyLower = county.toLowerCase();
    const role = contestRoleFromName(tally.contestName);
    const precinctKey =
      tally.districtText !== null && tally.districtText.trim() !== ''
        ? normalizePaPrecinct(county, tally.districtText)
        : extractPrecinctFromContestName(county, tally.contestName);

    const lookupKey = role !== null ? `${countyLower}|${role}|${precinctKey}` : null;
    const onTieNotice =
      role !== null &&
      lookupKey !== null &&
      (noticeIndex.has(lookupKey) ||
        (tally.districtText !== null &&
          noticeIndex.has(`${countyLower}|${role}|${tally.districtText.trim().toUpperCase()}`)));
    const voteTie = hasUnresolvedVoteTie(tally);

    if (!onTieNotice && !voteTie) {
      return tally;
    }

    const lotOutcome = lookupKey !== null ? outcomeIndex.get(lookupKey) : undefined;
    if (lotOutcome !== undefined && isValidAwardName(lotOutcome.winnerName)) {
      resolvedTieContests.push(tally.contestName);
      const hasCandidate = tally.candidates.some(
        (c) => normalizeWinnerKey(c.name) === normalizeWinnerKey(lotOutcome.winnerName),
      );
      const candidates = hasCandidate
        ? tally.candidates
        : [
            ...tally.candidates,
            {
              name: lotOutcome.winnerName,
              partyText: null,
              votes: 0,
              writeIn: true,
            },
          ];
      return {
        ...tally,
        candidates,
        holdWinner: false,
        certifiedWinners: [lotOutcome.winnerName],
      };
    }

    pendingTieContests.push(tally.contestName);
    return {
      ...tally,
      certifiedWinners: undefined,
      holdWinner: true,
    };
  });

  return { tallies: updated, pendingTieContests, resolvedTieContests };
}

// ---------------------------------------------------------------------------------------------
// 6. Partial-supplement overwrite guard (Bucks County District 17 pattern).

/** Canonical per-contest key used to merge county supplements without erasing unaffected contests. */
export function paContestMergeKey(tally: ContestTally): string {
  const county = (tally.jurisdictionText ?? '').trim().toLowerCase();
  const contest = collapseSpaces(tally.contestName).toLowerCase();
  const district = (tally.districtText ?? '').trim().toLowerCase();
  const party = (tally.partyText ?? '').trim().toLowerCase();
  return `${county}\u0000${contest}\u0000${district}\u0000${party}`;
}

/**
 * True when a supplement contest carries zero votes across all candidates and write-ins and no
 * certified winner (the Bucks District 17 template-shell pattern, where a narrow supplement
 * repeats 610 untouched countywide headings with zero totals).
 */
export function isZeroVoteTemplateShell(tally: ContestTally): boolean {
  if (tally.unopposedNoVotes === true) return false;
  if (tally.certifiedWinners !== undefined && tally.certifiedWinners.length > 0) return false;
  return tallyTotalVotes(tally) === 0;
}

/**
 * Merges a partial county certified supplement (such as a narrow 2-contest recount or write-in
 * signing report) into the full county base canvass strictly per-contest:
 * - Never lets a partial supplement overwrite or erase unaffected contests from `baseTallies`;
 * - Skips zero-vote template shell contests from the supplement so repeating empty countywide
 *   headings can never wipe out non-zero base contests;
 * - When `declaredScope` is supplied (normalized contest names or precinct prefixes), updates
 *   ONLY contests within the declared scope and skips every out-of-scope row.
 */
export function mergePaContestSupplement(
  baseTallies: readonly ContestTally[],
  supplementTallies: readonly ContestTally[],
  options?: {
    /** Optional list of declared target contest names or precinct captions (case-insensitive). */
    readonly declaredScope?: readonly string[];
  },
): PaSupplementMergeResult {
  const merged = new Map<string, ContestTally>();
  for (const base of baseTallies) {
    merged.set(paContestMergeKey(base), base);
  }

  const scopeNormalized =
    options?.declaredScope !== undefined
      ? options.declaredScope.map((s) => collapseSpaces(s).toLowerCase()).filter((s) => s !== '')
      : null;

  const updatedKeys: string[] = [];
  let skippedZeroVoteShells = 0;
  let skippedOutOfScope = 0;

  for (const sup of supplementTallies) {
    const key = paContestMergeKey(sup);
    const existing = merged.get(key);

    if (scopeNormalized !== null) {
      const haystack = `${collapseSpaces(sup.contestName).toLowerCase()} ${(sup.districtText ?? '').trim().toLowerCase()}`;
      const inScope = scopeNormalized.some((target) => haystack.includes(target));
      if (!inScope) {
        skippedOutOfScope += 1;
        continue;
      }
    }

    // Never allow a zero-vote template shell row from a supplement to wipe out a base contest.
    if (isZeroVoteTemplateShell(sup) && existing !== undefined) {
      skippedZeroVoteShells += 1;
      continue;
    }

    // Even when a contest is absent from baseTallies, skip completely empty zero-vote shells.
    if (isZeroVoteTemplateShell(sup)) {
      skippedZeroVoteShells += 1;
      continue;
    }

    merged.set(key, sup);
    updatedKeys.push(key);
  }

  const updatedSet = new Set(updatedKeys);
  const preservedBaseCount = baseTallies.filter(
    (base) => !updatedSet.has(paContestMergeKey(base)),
  ).length;

  return {
    tallies: [...merged.values()],
    updatedKeys,
    preservedBaseCount,
    skippedZeroVoteShells,
    skippedOutOfScope,
  };
}

/**
 * Applies reconciled certified write-in awards strictly per-contest onto `ContestTally[]`:
 * - `certified_writein_winner`: ensures the winner is present in `candidates` (as a named write-in
 *   when off-ballot) and sets `certifiedWinners: [winnerName]`, `holdWinner: false`;
 * - `no_winner`: leaves the seat open (`holdWinner: true`, no `certifiedWinners`);
 * - `hold_conflict` or `tie_lot_pending`: holds the seat open (`holdWinner: true`, no
 *   `certifiedWinners`);
 * - Unaffected base contests are returned untouched.
 */
export function applyPaWriteInAwardsToTallies(
  baseTallies: readonly ContestTally[],
  awards: readonly PaWriteInAwardRecord[],
): readonly ContestTally[] {
  const awardsByKey = new Map<string, PaWriteInAwardRecord[]>();
  for (const award of awards) {
    const key = `${award.county.toLowerCase()}|${award.contestBucket}|${award.precinctKey}`;
    const list = awardsByKey.get(key);
    if (list === undefined) awardsByKey.set(key, [award]);
    else list.push(award);
  }

  return baseTallies.map((tally) => {
    const county = tally.jurisdictionText ?? '';
    const role = contestRoleFromName(tally.contestName);
    if (county === '' || role === null) return tally;
    const precinctKey =
      tally.districtText !== null && tally.districtText.trim() !== ''
        ? normalizePaPrecinct(county, tally.districtText)
        : extractPrecinctFromContestName(county, tally.contestName);
    const matched = awardsByKey.get(`${county.toLowerCase()}|${role}|${precinctKey}`);
    if (matched === undefined || matched.length === 0) return tally;

    const hasConflictOrTie = matched.some(
      (a) => a.status === 'hold_conflict' || a.status === 'tie_lot_pending',
    );
    const qualifiedWinners = matched.filter(
      (a) =>
        (a.status === 'certified_writein_winner' || a.status === 'prior_on_ballot') &&
        a.winnerName !== null,
    );
    const allNoWinner = matched.every((a) => a.status === 'no_winner');

    if (hasConflictOrTie || allNoWinner || qualifiedWinners.length === 0) {
      return { ...tally, certifiedWinners: undefined, holdWinner: true };
    }

    const updatedCandidates = [...tally.candidates];
    const winnerNames: string[] = [];
    for (const award of qualifiedWinners) {
      const name = award.winnerName;
      if (name === null) continue;
      winnerNames.push(name);
      const exists = updatedCandidates.some(
        (c) => normalizeWinnerKey(c.name) === normalizeWinnerKey(name),
      );
      if (!exists) {
        updatedCandidates.push({
          name,
          partyText: null,
          votes: award.votes ?? 0,
          writeIn: true,
        });
      }
    }

    return {
      ...tally,
      candidates: updatedCandidates,
      certifiedWinners: winnerNames,
      holdWinner: false,
    };
  });
}
