// L-record-recompute: a claim's counts as shown, from its evidence minus holds and overrides, with
// the same counting rule the pipeline uses. A read-time change never adds a vote to a family.
import type { OverrideValue } from '../schemas/record.ts';
import { countClaim, type ClaimCounts, type CountedVote } from './claim-rule.ts';
import { splitClaimsTargetKey } from './keys.ts';
import type { ClaimKind } from './vocab.ts';

export type EvidenceVote = CountedVote & { memberVoteKey: string };

export type ReadTimeChanges = {
  /** Measure keys with an active measure_label hold. */
  heldMeasures: ReadonlySet<string>;
  /** Member vote keys with an active hold. */
  heldMemberVotes: ReadonlySet<string>;
  /** Claim keys held, or `<person key>|*` for every claim of a person. */
  heldClaims: ReadonlySet<string>;
  /** By measure key. */
  labelOverrides: ReadonlyMap<string, OverrideValue & { targetType: 'measure_label' }>;
  /** By member vote key. */
  voteOverrides: ReadonlyMap<string, OverrideValue & { targetType: 'member_vote' }>;
};

export type RecomputedClaim = {
  counts: ClaimCounts;
  notVoting: number;
  heldCount: number;
  underReview: boolean;
};

type Claim = {
  key: string;
  personKey: string;
  familyId: string;
  kind: ClaimKind;
  notVoting: number;
  evidence: readonly EvidenceVote[];
};

/** What a vote becomes after the changes: kept (perhaps changed), dropped, or an absence. */
type Outcome = { vote: CountedVote } | { dropped: true; absence: boolean };

function apply(vote: EvidenceVote, claim: Claim, changes: ReadTimeChanges): Outcome {
  if (
    changes.heldMeasures.has(vote.measureKey) ||
    changes.heldMemberVotes.has(vote.memberVoteKey)
  ) {
    return { dropped: true, absence: false };
  }
  let kept: CountedVote = {
    rollCallKey: vote.rollCallKey,
    measureKey: vote.measureKey,
    date: vote.date,
    vote: vote.vote,
    yesMeans: vote.yesMeans,
    fastTrack: vote.fastTrack,
    bodyPassed: vote.bodyPassed,
  };
  const voteOverride = changes.voteOverrides.get(vote.memberVoteKey);
  if (voteOverride !== undefined) {
    if (voteOverride.action === 'withdraw') {
      return { dropped: true, absence: false };
    }
    if (voteOverride.option !== 'yes' && voteOverride.option !== 'no') {
      return { dropped: true, absence: true };
    }
    kept = { ...kept, vote: voteOverride.option };
  }
  const labelOverride = changes.labelOverrides.get(vote.measureKey);
  if (labelOverride !== undefined) {
    if (labelOverride.action === 'withdraw') {
      return { dropped: true, absence: false };
    }
    if (
      labelOverride.yesMeans === null ||
      labelOverride.clean === 'mixed' ||
      labelOverride.familyId !== claim.familyId
    ) {
      return { dropped: true, absence: false };
    }
    kept = { ...kept, yesMeans: labelOverride.yesMeans };
  }
  return { vote: kept };
}

/** The claim as shown after holds and overrides. */
export function recomputeClaim(claim: Claim, changes: ReadTimeChanges): RecomputedClaim {
  const original = countClaim(claim.evidence, claim.kind);
  if (
    changes.heldClaims.has(claim.key) ||
    changes.heldClaims.has(splitClaimsTargetKey(claim.personKey))
  ) {
    return {
      counts: countClaim([], claim.kind),
      notVoting: 0,
      heldCount: original.mCounted,
      underReview: true,
    };
  }
  const remaining: CountedVote[] = [];
  let added = 0;
  for (const vote of claim.evidence) {
    const outcome = apply(vote, claim, changes);
    if ('vote' in outcome) {
      remaining.push(outcome.vote);
    } else if (outcome.absence) {
      added += 1;
    }
  }
  const counts = countClaim(remaining, claim.kind);
  return {
    counts,
    notVoting: claim.notVoting + added,
    heldCount: Math.max(0, original.mCounted - counts.mCounted),
    underReview: false,
  };
}
