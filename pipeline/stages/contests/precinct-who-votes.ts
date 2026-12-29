// Pure precinct-level detector distinguishing residency-district seats voted by the whole unit
// from true single-member district seats voted only inside each district.
//
// Implements four mandatory guards so post-general-election checks stay accurate:
// 1. Compare district contests with each other (precinct overlap across labels of the same board),
//    not only against the countywide precinct total.
// 2. When districts share precincts (e.g. a small county with 1-6 precincts), compare each
//    district's vote count against a whole-body reference contest in those shared precincts.
// 3. For school boards, divide by the precincts of the school district (the union of precincts
//    voting in that school board's contests), never the entire county's precinct count.
// 4. Evaluate only the newest election date per board so post-referendum or statutory switches
//    (e.g. moving from at-large residency districts to single-member districts) surface immediately,
//    and diff the result against the current `data/whole-unit-districts.yaml` list.
import type { WholeUnitDistrictEntry } from '../../lib/data-files.ts';

export type PrecinctContestObservation = {
  readonly state: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly officeType: 'county-commission' | 'school-board' | 'city-council';
  /** ISO date (`YYYY-MM-DD`) of the general election. */
  readonly electionDate: string;
  /** District or residency-area label (e.g. `'1'`, `'District A'`, `'East Ward'`). */
  readonly districtLabel: string;
  /** Distinct precinct identifiers where this contest received positive votes. */
  readonly precincts: readonly string[];
  /** Total votes cast in this contest across its precincts. */
  readonly votes: number;
  /**
   * Distinct precinct identifiers for the whole parent unit (county or municipality) in the same
   * election. Ignored as denominator for `school-board` (Guard 3 uses the school district's own
   * precinct union instead).
   */
  readonly wholeUnitPrecincts: readonly string[];
  /**
   * Total votes cast in the strongest whole-body reference contest (e.g. Governor, US President,
   * Mayor, or countywide row office) across `wholeUnitPrecincts` (or across the school district's
   * precincts for `school-board`).
   */
  readonly wholeBodyVotes: number;
  /**
   * Optional per-precinct vote counts of the whole-body reference contest; when provided, Guard 2
   * compares each district's votes against the reference votes specifically in the shared precincts.
   */
  readonly wholeBodyVotesByPrecinct?: Readonly<Record<string, number>> | undefined;
};

export type WhoVotesClassification = 'whole_unit' | 'district' | 'mixed' | 'unclear';

export type BoardWhoVotesResult = {
  readonly state: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly officeType: 'county-commission' | 'school-board' | 'city-council';
  readonly electionDate: string;
  readonly labels: readonly string[];
  readonly classification: WhoVotesClassification;
  /** Mean pairwise Jaccard overlap of precinct sets across distinct district labels (null if < 2 labels). */
  readonly meanPairwiseOverlap: number | null;
  /** Minimum ratio of contest precincts to denominator precincts across the newest election's districts. */
  readonly minPrecinctShare: number;
  /** Minimum ratio of contest votes to whole-body reference votes across the newest election's districts. */
  readonly minVoteShare: number;
  /** Per-label diagnostic summary suitable for CI reports. */
  readonly summary: string;
};

export type WholeUnitRegistryChange = {
  readonly kind: 'added' | 'removed';
  readonly state: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly officeType: 'county-commission' | 'school-board' | 'city-council';
  readonly electionDate: string;
  readonly previousInRegistry: boolean;
  readonly detected: WhoVotesClassification;
  readonly summary: string;
};

const WHOLE_PRECINCT_SHARE_MIN = 0.85;
const WHOLE_VOTE_SHARE_MIN = 0.55;
const WHOLE_PAIRWISE_OVERLAP_MIN = 0.8;
const DISTRICT_PRECINCT_SHARE_MAX = 0.75;
const DISTRICT_VOTE_SHARE_MAX = 0.5;
const DISTRICT_PAIRWISE_OVERLAP_MAX = 0.35;
const SMALL_PRECINCT_COUNT_MAX = 6;

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function classifySingleContest(input: {
  readonly precinctShare: number;
  readonly voteShare: number;
  readonly denominatorPrecincts: number;
}): 'w' | 'd' | 'u' {
  const { precinctShare, voteShare, denominatorPrecincts } = input;
  if (precinctShare >= WHOLE_PRECINCT_SHARE_MIN && voteShare >= WHOLE_VOTE_SHARE_MIN) {
    return 'w';
  }
  if (
    voteShare < DISTRICT_VOTE_SHARE_MAX &&
    (precinctShare < DISTRICT_PRECINCT_SHARE_MAX ||
      denominatorPrecincts <= SMALL_PRECINCT_COUNT_MAX)
  ) {
    return 'd';
  }
  return 'u';
}

/**
 * Classifies each board in `observations` using only its newest election date (Guard 4),
 * comparing district contests against one another (Guard 1), comparing shared-precinct vote
 * totals against the whole-body reference contest (Guard 2), and using the school district's
 * own precinct union for school boards (Guard 3).
 */
export function classifyPrecinctWhoVotes(
  observations: readonly PrecinctContestObservation[],
): readonly BoardWhoVotesResult[] {
  const byBoard = new Map<string, PrecinctContestObservation[]>();
  for (const obs of observations) {
    if (obs.votes <= 0 || obs.precincts.length === 0 || obs.wholeBodyVotes <= 0) continue;
    const key = `${obs.state}|${obs.unitKey}|${obs.officeType}`;
    const list = byBoard.get(key) ?? [];
    list.push(obs);
    byBoard.set(key, list);
  }

  const results: BoardWhoVotesResult[] = [];
  for (const group of byBoard.values()) {
    // Guard 4: evaluate only the newest election date for each board so statutory or referendum
    // switches immediately supersede older election patterns.
    let newestDate = '';
    for (const obs of group) {
      if (obs.electionDate > newestDate) newestDate = obs.electionDate;
    }
    const latest = group.filter((obs) => obs.electionDate === newestDate);
    if (latest.length === 0) continue;

    // Keep the highest-vote observation per distinct district label in the newest election
    // (avoids distortion from an uncontested runoff or minor secondary tally).
    const byLabel = new Map<string, PrecinctContestObservation>();
    for (const obs of latest) {
      const prev = byLabel.get(obs.districtLabel);
      if (prev === undefined || obs.votes > prev.votes) {
        byLabel.set(obs.districtLabel, obs);
      }
    }
    const contests = [...byLabel.values()].sort((a, b) =>
      a.districtLabel.localeCompare(b.districtLabel, 'en', { numeric: true }),
    );
    const first = contests[0];
    if (first === undefined) continue;

    // Guard 3: for school boards, use the union of precincts across the school district's
    // contests (and optional whole-body precinct map restricted to those precincts) rather than
    // the entire county's precincts.
    const schoolPrecinctUnion = new Set<string>();
    if (first.officeType === 'school-board') {
      for (const obs of contests) {
        for (const p of obs.precincts) schoolPrecinctUnion.add(p);
      }
    }

    const precinctSets = contests.map((c) => new Set(c.precincts));

    // Guard 1: compare district contests directly with one another via pairwise precinct overlap.
    let overlapSum = 0;
    let overlapPairs = 0;
    for (let i = 0; i < precinctSets.length; i += 1) {
      for (let j = i + 1; j < precinctSets.length; j += 1) {
        const setA = precinctSets[i];
        const setB = precinctSets[j];
        if (setA !== undefined && setB !== undefined) {
          overlapSum += jaccard(setA, setB);
          overlapPairs += 1;
        }
      }
    }
    const meanPairwiseOverlap = overlapPairs > 0 ? overlapSum / overlapPairs : null;

    let wholeCount = 0;
    let districtCount = 0;
    let unclearCount = 0;
    let minPrecinctShare = 1;
    let minVoteShare = 1;
    const parts: string[] = [];

    for (let i = 0; i < contests.length; i += 1) {
      const obs = contests[i];
      const pSet = precinctSets[i];
      if (obs === undefined || pSet === undefined) continue;

      const denominatorSet =
        obs.officeType === 'school-board' ? schoolPrecinctUnion : new Set(obs.wholeUnitPrecincts);
      const denominatorPrecincts = denominatorSet.size;
      const precinctShare = denominatorPrecincts > 0 ? pSet.size / denominatorPrecincts : 0;

      // Guard 2: when per-precinct reference votes exist, sum them across the denominator
      // precincts so shared-precinct contests are judged against the whole-body vote total
      // on those exact precincts.
      let referenceVotes = obs.wholeBodyVotes;
      if (obs.wholeBodyVotesByPrecinct !== undefined) {
        let sum = 0;
        for (const p of denominatorSet) {
          sum += obs.wholeBodyVotesByPrecinct[p] ?? 0;
        }
        if (sum > 0) referenceVotes = sum;
      }
      const voteShare = referenceVotes > 0 ? obs.votes / referenceVotes : 0;

      if (precinctShare < minPrecinctShare) minPrecinctShare = precinctShare;
      if (voteShare < minVoteShare) minVoteShare = voteShare;

      const labelClass = classifySingleContest({
        precinctShare,
        voteShare,
        denominatorPrecincts,
      });
      if (labelClass === 'w') wholeCount += 1;
      else if (labelClass === 'd') districtCount += 1;
      else unclearCount += 1;

      parts.push(
        `${obs.districtLabel}: ${String(pSet.size)}/${String(denominatorPrecincts)} precincts, ${String(Math.round(voteShare * 100))}% of votes`,
      );
    }

    let classification: WhoVotesClassification;
    if (meanPairwiseOverlap !== null) {
      if (
        meanPairwiseOverlap >= WHOLE_PAIRWISE_OVERLAP_MIN &&
        wholeCount > 0 &&
        districtCount === 0 &&
        wholeCount >= unclearCount
      ) {
        classification = 'whole_unit';
      } else if (
        meanPairwiseOverlap <= DISTRICT_PAIRWISE_OVERLAP_MAX &&
        districtCount > 0 &&
        wholeCount === 0
      ) {
        classification = 'district';
      } else if (
        meanPairwiseOverlap >= WHOLE_PAIRWISE_OVERLAP_MIN &&
        districtCount > 0 &&
        wholeCount === 0
      ) {
        // Guard 2 in action: districts share precincts (e.g. 1-6 large precincts), but each
        // district receives well under half of the whole-body contest votes in those precincts,
        // so voters are only voting for their own district.
        classification = 'district';
      } else if (wholeCount > 0 && districtCount > 0) {
        classification = 'mixed';
      } else {
        classification = 'unclear';
      }
    } else if (wholeCount > 0 && districtCount === 0 && wholeCount >= unclearCount) {
      classification = 'whole_unit';
    } else if (districtCount > 0 && wholeCount === 0 && districtCount >= unclearCount) {
      classification = 'district';
    } else {
      classification = 'unclear';
    }

    results.push({
      state: first.state,
      unitKey: first.unitKey,
      unitName: first.unitName,
      officeType: first.officeType,
      electionDate: newestDate,
      labels: contests.map((c) => c.districtLabel),
      classification,
      meanPairwiseOverlap,
      minPrecinctShare,
      minVoteShare,
      summary: `${newestDate} (${parts.join(' ; ')})`,
    });
  }

  return results.sort((a, b) =>
    `${a.state}|${a.unitKey}|${a.officeType}`.localeCompare(
      `${b.state}|${b.unitKey}|${b.officeType}`,
    ),
  );
}

/**
 * Compares post-election classifications against `data/whole-unit-districts.yaml` and returns
 * every board whose answer changed (newly detected whole-unit boards not in the file, or
 * previously listed whole-unit boards that now vote by district).
 */
export function diffWholeUnitRegistry(
  results: readonly BoardWhoVotesResult[],
  registry: readonly WholeUnitDistrictEntry[],
): readonly WholeUnitRegistryChange[] {
  const listedKeys = new Set<string>();
  const listedNames = new Set<string>();
  for (const entry of registry) {
    if (entry.jurisdiction_key !== undefined) {
      listedKeys.add(`${entry.state}|${entry.jurisdiction_key}|${entry.office_type}`);
    }
    listedNames.add(`${entry.state}|${entry.unit_name.toLowerCase()}|${entry.office_type}`);
  }

  const changes: WholeUnitRegistryChange[] = [];
  for (const row of results) {
    const inRegistry =
      listedKeys.has(`${row.state}|${row.unitKey}|${row.officeType}`) ||
      listedNames.has(`${row.state}|${row.unitName.toLowerCase()}|${row.officeType}`);

    if (row.classification === 'whole_unit' && !inRegistry) {
      changes.push({
        kind: 'added',
        state: row.state,
        unitKey: row.unitKey,
        unitName: row.unitName,
        officeType: row.officeType,
        electionDate: row.electionDate,
        previousInRegistry: false,
        detected: row.classification,
        summary: row.summary,
      });
    } else if (
      (row.classification === 'district' || row.classification === 'mixed') &&
      inRegistry
    ) {
      changes.push({
        kind: 'removed',
        state: row.state,
        unitKey: row.unitKey,
        unitName: row.unitName,
        officeType: row.officeType,
        electionDate: row.electionDate,
        previousInRegistry: true,
        detected: row.classification,
        summary: row.summary,
      });
    }
  }
  return changes;
}
