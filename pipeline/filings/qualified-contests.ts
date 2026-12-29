// County ballot-feed contest qualifier guard and acceptance-set verifier.
//
// Pins jurisdiction, election day, election ID, and contest ID from election metadata; trims outer
// title whitespace; classifies ordinary regular terms versus unexpired remainder terms and numbered
// subdistrict/division contests; holds qualified contests out of ordinary matching until the
// division or remainder is proven; holds empty contests without inferring nobody filed or vacancy;
// preserves untouched seats on partial regular elections; and compares complete snapshots without
// erasing prior evidence on incomplete fetches or candidate removals.
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const QUALIFIED_CONTEST_SCOPES = ['regular', 'remainder', 'division'] as const;
export const QualifiedContestScopeSchema = z.enum(QUALIFIED_CONTEST_SCOPES);
export type QualifiedContestScope = z.infer<typeof QualifiedContestScopeSchema>;

export const CONTEST_LIMIT_TAGS = ['empty_list', 'within_limit', 'exceeds_limit'] as const;
export const ContestLimitTagSchema = z.enum(CONTEST_LIMIT_TAGS);
export type ContestLimitTag = z.infer<typeof ContestLimitTagSchema>;

export const CONTEST_PLACEMENT_ACTIONS = [
  'attach_candidacy',
  'hold_qualifier',
  'review_empty',
] as const;
export const ContestPlacementActionSchema = z.enum(CONTEST_PLACEMENT_ACTIONS);
export type ContestPlacementAction = z.infer<typeof ContestPlacementActionSchema>;

export const SNAPSHOT_DIFF_DECISIONS = [
  'unchanged',
  'incomplete_fetch',
  'review_coverage',
  'review_contest',
  'review_candidates',
] as const;
export type SnapshotDiffDecision = (typeof SNAPSHOT_DIFF_DECISIONS)[number];

export type CountyElectionOfficeMeta = {
  readonly id: number | string;
  readonly name: string;
  readonly hasCand: boolean;
};

export type CountyElectionMetadata = {
  readonly eid: number | string;
  readonly name: string;
  readonly date: string;
  readonly offices: Readonly<
    Record<string, Readonly<Record<string, readonly CountyElectionOfficeMeta[]>>>
  >;
};

export type CountyBallotSubItem = {
  readonly column1: string;
  readonly column2?: string | undefined;
};

export type CountyBallotItem = {
  readonly title: string;
  readonly voteFor: number;
  readonly type: string;
  readonly subItems: readonly CountyBallotSubItem[];
};

export type CountyBallotFeed = {
  readonly name: string;
  readonly date: string;
  readonly items: readonly CountyBallotItem[];
};

export type ContestCrosswalkEntry = {
  readonly contestTitle: string;
  readonly unitKey: string;
  readonly slug: string;
  readonly districtKey: string;
  readonly officeSeats: number;
};

export const PinnedBallotContestSchema = z.strictObject({
  state: StateCodeSchema,
  jurisdiction_key: z.string().min(1),
  unit_key: z.string().min(1),
  slug: z.string().min(1),
  district_key: z.string().min(1),
  eid: z.string().min(1),
  contest_id: z.string().min(1),
  election_day: IsoDateSchema,
  title: z.string().min(1),
  vote_for: z.int().min(1),
  office_seats: z.int().min(1),
  untouched_seats: z.int().min(0),
  candidate_count: z.int().min(0),
  scope: QualifiedContestScopeSchema,
  limit_tag: ContestLimitTagSchema,
  action: ContestPlacementActionSchema,
  unopposed_inferred: z.literal(false),
  inferred_vacancy: z.literal(false),
  candidate_labels: z.array(z.string().min(1)),
});
export type PinnedBallotContest = z.infer<typeof PinnedBallotContestSchema>;

export type PinnedBallotCandidate = {
  readonly state: string;
  readonly jurisdiction_key: string;
  readonly slug: string;
  readonly eid: string;
  readonly contest_id: string;
  readonly election_day: string;
  readonly candidate_label: string;
  readonly scope: QualifiedContestScope;
  readonly limit_tag: ContestLimitTag;
  readonly action: ContestPlacementAction;
  readonly links_to_contest_only: true;
};

export type BallotAcceptanceSets = {
  readonly totalContests: number;
  readonly totalCandidates: number;
  readonly ordinaryTermContests: number;
  readonly remainderTermContests: number;
  readonly divisionContests: number;
  readonly emptyContests: number;
  /** Candidates in regular/ordinary-term contests (including exceeds-limit races). */
  readonly ordinaryTermCandidates: readonly PinnedBallotCandidate[];
  /** Candidates in non-empty contests where candidate_count <= vote_for (includes qualified contests). */
  readonly withinLimitNonemptyCandidates: readonly PinnedBallotCandidate[];
  /** Ordinary-term candidates whose race exceeds vote_for (ordinary only, never unopposed). */
  readonly ordinaryExceedsLimitCandidates: readonly PinnedBallotCandidate[];
  /** Remainder-of-term and numbered-division candidates held out of ordinary matching until proven. */
  readonly qualifiedHeldCandidates: readonly PinnedBallotCandidate[];
  /** Overlap between ordinary-term and within-limit-nonempty sets. */
  readonly intersectionCount: number;
  readonly ordinaryOnlyCount: number;
  readonly withinLimitOnlyCount: number;
};

export type ContestSnapshotMap = ReadonlyMap<
  string,
  {
    readonly title: string;
    readonly voteFor: number;
    readonly candidates: readonly string[];
  }
>;

export type EvaluatedCountyBallotResult = {
  readonly eid: string;
  readonly electionDay: string;
  readonly contests: readonly PinnedBallotContest[];
  readonly candidates: readonly PinnedBallotCandidate[];
  readonly acceptanceSets: BallotAcceptanceSets;
  readonly snapshot: ContestSnapshotMap;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Parses a literal JSONP callback wrapper (`cb({...});`) without code evaluation.
 * Rejects any unexpected callback name or malformed JSON payload.
 */
export function parseLiteralJsonp(raw: string, expectedCallback = 'cb'): unknown {
  const trimmed = raw.trim();
  const escaped = expectedCallback.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`^${escaped}\\(([\\s\\S]*)\\);?$`, 'u');
  const match = pattern.exec(trimmed);
  if (match === null || match[1] === undefined) {
    throw new Error(`unexpected JSONP callback wrapper (expected ${expectedCallback})`);
  }
  return JSON.parse(match[1]) as unknown;
}

/** Converts `MM/DD/YYYY` or `YYYY-MM-DD` to a validated ISO date `YYYY-MM-DD`. */
export function normalizeElectionDay(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    return IsoDateSchema.parse(trimmed);
  }
  const mdy = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(trimmed);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${mdy[1] ?? ''}-${mdy[2] ?? ''}`;
    const parsed = IsoDateSchema.parse(iso);
    const check = new Date(`${parsed}T00:00:00Z`);
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== parsed) {
      throw new Error(`invalid calendar election date: ${raw}`);
    }
    return parsed;
  }
  throw new Error(`unrecognized election date format: ${raw}`);
}

/**
 * Classifies a contest title into ordinary (`regular`), unexpired `remainder`, or numbered
 * `division` scope so qualified entries never enter ordinary matching unproven.
 */
export function classifyContestQualifierScope(title: string): QualifiedContestScope {
  const trimmed = title.trim();
  if (/\bunexpired\b|\bremainder\b/iu.test(trimmed)) {
    return 'remainder';
  }
  if (/\b(?:member\s+district|subdistrict|division|ward)\s+\d+\b/iu.test(trimmed)) {
    return 'division';
  }
  return 'regular';
}

/**
 * Evaluates a county election metadata + ballot feed pair (such as Macoupin County IL) against
 * a versioned contest crosswalk. Pins state, jurisdiction, election ID, election day, and contest
 * ID; trims outer whitespace on titles; enforces `hasCand` consistency and seat bounds; holds
 * division/remainder qualified entries out of ordinary matching; and computes both distinct
 * acceptance sets (`ordinaryTermCandidates` vs `withinLimitNonemptyCandidates`).
 */
export function evaluateCountyBallotFeed(input: {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly expectedEid: number | string;
  readonly expectedElectionDay: string;
  readonly election: CountyElectionMetadata;
  readonly ballot: CountyBallotFeed;
  readonly crosswalk: readonly ContestCrosswalkEntry[];
}): EvaluatedCountyBallotResult {
  const eid = String(input.election.eid);
  if (eid !== String(input.expectedEid)) {
    throw new Error(`election eid mismatch: expected ${String(input.expectedEid)}, got ${eid}`);
  }
  const electionDay = normalizeElectionDay(input.election.date);
  const ballotDay = normalizeElectionDay(input.ballot.date);
  const expectedDay = normalizeElectionDay(input.expectedElectionDay);
  if (electionDay !== ballotDay || electionDay !== expectedDay) {
    throw new Error(
      `election date mismatch: expected ${expectedDay}, metadata=${electionDay}, ballot=${ballotDay}`,
    );
  }
  if (input.election.name.trim() !== input.ballot.name.trim()) {
    throw new Error('election name disagrees between metadata and ballot feed');
  }

  const officeByTitle = new Map<string, CountyElectionOfficeMeta>();
  const seenContestIds = new Set<string>();
  for (const group of Object.values(input.election.offices)) {
    for (const entries of Object.values(group)) {
      for (const entry of entries) {
        const title = entry.name.trim();
        const cid = String(entry.id);
        if (seenContestIds.has(cid)) {
          throw new Error(`duplicate contest id in election metadata: ${cid}`);
        }
        if (officeByTitle.has(title)) {
          throw new Error(`duplicate contest title in election metadata: ${title}`);
        }
        seenContestIds.add(cid);
        officeByTitle.set(title, entry);
      }
    }
  }

  const crosswalkByTitle = new Map<string, ContestCrosswalkEntry>();
  for (const row of input.crosswalk) {
    crosswalkByTitle.set(row.contestTitle.trim(), row);
  }

  const contests: PinnedBallotContest[] = [];
  const candidates: PinnedBallotCandidate[] = [];
  const snapshot = new Map<
    string,
    { readonly title: string; readonly voteFor: number; readonly candidates: readonly string[] }
  >();

  for (const item of input.ballot.items) {
    if (item.type !== 'EO') {
      throw new Error(`unexpected non-office ballot item type: ${item.type}`);
    }
    const title = item.title.trim();
    const meta = officeByTitle.get(title);
    if (meta === undefined) {
      throw new Error(`ballot contest missing from election metadata: ${title}`);
    }
    const contestId = String(meta.id);
    if (snapshot.has(contestId)) {
      throw new Error(`duplicate contest id in ballot feed: ${contestId}`);
    }
    const crosswalk = crosswalkByTitle.get(title);
    if (crosswalk === undefined) {
      throw new Error(`ballot contest missing from crosswalk: ${title}`);
    }
    const names = item.subItems.map((sub) => sub.column1.trim());
    if (names.some((name) => name === '')) {
      throw new Error(`blank candidate entry in contest ${contestId}`);
    }
    const hasCand = names.length > 0;
    if (meta.hasCand !== hasCand) {
      throw new Error(
        `hasCand conflict for contest ${contestId}: metadata=${String(meta.hasCand)}, actual=${String(hasCand)}`,
      );
    }
    if (item.voteFor <= 0 || item.voteFor > crosswalk.officeSeats) {
      throw new Error(
        `voteFor ${String(item.voteFor)} out of range for officeSeats ${String(crosswalk.officeSeats)} on contest ${contestId}`,
      );
    }

    const scope = classifyContestQualifierScope(title);
    const limitTag: ContestLimitTag =
      names.length === 0
        ? 'empty_list'
        : names.length > item.voteFor
          ? 'exceeds_limit'
          : 'within_limit';
    const action: ContestPlacementAction =
      names.length === 0
        ? 'review_empty'
        : scope === 'regular'
          ? 'attach_candidacy'
          : 'hold_qualifier';

    const sortedNames = [...names].sort(byteOrder);
    const pinned = PinnedBallotContestSchema.parse({
      state: input.state,
      jurisdiction_key: input.jurisdictionKey,
      unit_key: crosswalk.unitKey,
      slug: crosswalk.slug,
      district_key: crosswalk.districtKey,
      eid,
      contest_id: contestId,
      election_day: electionDay,
      title,
      vote_for: item.voteFor,
      office_seats: crosswalk.officeSeats,
      untouched_seats: crosswalk.officeSeats - item.voteFor,
      candidate_count: names.length,
      scope,
      limit_tag: limitTag,
      action,
      unopposed_inferred: false,
      inferred_vacancy: false,
      candidate_labels: sortedNames,
    });
    contests.push(pinned);
    snapshot.set(contestId, { title, voteFor: item.voteFor, candidates: sortedNames });

    for (const candidateLabel of sortedNames) {
      candidates.push({
        state: input.state,
        jurisdiction_key: input.jurisdictionKey,
        slug: crosswalk.slug,
        eid,
        contest_id: contestId,
        election_day: electionDay,
        candidate_label: candidateLabel,
        scope,
        limit_tag: limitTag,
        action,
        links_to_contest_only: true,
      });
    }
  }

  if (contests.length !== officeByTitle.size) {
    throw new Error(
      `contest count mismatch: metadata=${String(officeByTitle.size)}, ballot=${String(contests.length)}`,
    );
  }

  const ordinaryTermCandidates = candidates.filter((cand) => cand.scope === 'regular');
  const withinLimitNonemptyCandidates = candidates.filter(
    (cand) => cand.limit_tag === 'within_limit',
  );
  const ordinaryExceedsLimitCandidates = candidates.filter(
    (cand) => cand.scope === 'regular' && cand.limit_tag === 'exceeds_limit',
  );
  const qualifiedHeldCandidates = candidates.filter((cand) => cand.action === 'hold_qualifier');

  const candKey = (cand: PinnedBallotCandidate) => `${cand.contest_id}|${cand.candidate_label}`;
  const ordinarySet = new Set(ordinaryTermCandidates.map(candKey));
  const withinLimitSet = new Set(withinLimitNonemptyCandidates.map(candKey));
  const intersectionCount = [...ordinarySet].filter((key) => withinLimitSet.has(key)).length;
  const ordinaryOnlyCount = [...ordinarySet].filter((key) => !withinLimitSet.has(key)).length;
  const withinLimitOnlyCount = [...withinLimitSet].filter((key) => !ordinarySet.has(key)).length;

  return {
    eid,
    electionDay,
    contests,
    candidates,
    acceptanceSets: {
      totalContests: contests.length,
      totalCandidates: candidates.length,
      ordinaryTermContests: contests.filter((c) => c.scope === 'regular').length,
      remainderTermContests: contests.filter((c) => c.scope === 'remainder').length,
      divisionContests: contests.filter((c) => c.scope === 'division').length,
      emptyContests: contests.filter((c) => c.limit_tag === 'empty_list').length,
      ordinaryTermCandidates,
      withinLimitNonemptyCandidates,
      ordinaryExceedsLimitCandidates,
      qualifiedHeldCandidates,
      intersectionCount,
      ordinaryOnlyCount,
      withinLimitOnlyCount,
    },
    snapshot,
  };
}

/**
 * Compares two pinned ballot-contest snapshots without erasing prior evidence on incomplete reads.
 * Order-independent across reordered candidate rows within a contest.
 */
export function compareBallotContestSnapshots(
  previous: ContestSnapshotMap,
  next: ContestSnapshotMap,
  completeFetch: boolean,
): SnapshotDiffDecision {
  if (!completeFetch) {
    return 'incomplete_fetch';
  }
  if (previous.size !== next.size) {
    return 'review_coverage';
  }
  for (const contestId of previous.keys()) {
    if (!next.has(contestId)) {
      return 'review_coverage';
    }
  }
  for (const [contestId, prevEntry] of previous.entries()) {
    const nextEntry = next.get(contestId);
    if (nextEntry === undefined) {
      return 'review_coverage';
    }
    if (prevEntry.title !== nextEntry.title || prevEntry.voteFor !== nextEntry.voteFor) {
      return 'review_contest';
    }
  }
  for (const [contestId, prevEntry] of previous.entries()) {
    const nextEntry = next.get(contestId);
    if (nextEntry === undefined) {
      return 'review_coverage';
    }
    const prevSorted = [...prevEntry.candidates].sort(byteOrder);
    const nextSorted = [...nextEntry.candidates].sort(byteOrder);
    if (
      prevSorted.length !== nextSorted.length ||
      prevSorted.some((name, idx) => name !== nextSorted[idx])
    ) {
      return 'review_candidates';
    }
  }
  return 'unchanged';
}
