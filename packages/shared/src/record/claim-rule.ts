// L-claim-rule: what counts as one vote, the counts, and the category.
import {
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
} from './constants.ts';
import type {
  ClaimCategory,
  ClaimKind,
  LabelStatus,
  NotCountedReason,
  RollCallKind,
  RollCallNotCountedReason,
  TextBasis,
  YesMeans,
} from './vocab.ts';
import { wilsonInterval } from './wilson.ts';

export {
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
};

export type CountabilityInput = {
  rollCall: {
    /** The stored roll-call reason; null in the pipeline before it is stored. */
    storedReason: RollCallNotCountedReason | null;
    kind: RollCallKind;
    /**
     * The last passage-kind vote in the member's own chamber; with no passage vote there, the
     * measure's last fast-track roll call.
     */
    isDecidingVote: boolean;
    /** The measure had two kinds of deciding motion in this chamber. */
    twoDecidingKinds: boolean;
    /** Yes and no votes on the winning and the losing side. */
    yesShare: { winning: number; losing: number };
    binding: boolean;
    /** Tied to the text version it was on. */
    versionTied: boolean;
    /** A later version exists and no later deciding vote in this chamber. */
    textChangedAfter: boolean;
  };
  label: {
    status: LabelStatus;
    yesMeans: YesMeans | null;
    clean: 'clean' | 'mixed';
    textBasis: TextBasis;
  } | null;
  body: { auditStatus: 'none' | 'in_progress' | 'passed' | 'failed' };
};

/** Why a roll call does not count toward a family, or null when it counts. */
export function notCountedReason(
  i: CountabilityInput,
  acceptFastTrack: boolean,
): NotCountedReason | null {
  const { rollCall, label, body } = i;
  if (rollCall.storedReason !== null) {
    return rollCall.storedReason;
  }
  if (!(rollCall.kind === 'passage' || (rollCall.kind === 'fast_track' && acceptFastTrack))) {
    return 'motion_kind';
  }
  if (!rollCall.isDecidingVote) {
    return 'not_deciding';
  }
  if (rollCall.twoDecidingKinds) {
    return 'two_deciding_kinds';
  }
  const { winning, losing } = rollCall.yesShare;
  if (!(losing * 10000 >= CONTESTED_MIN_SHARE_BP * (winning + losing))) {
    return 'not_contested';
  }
  if (!rollCall.versionTied) {
    return 'no_version';
  }
  if (rollCall.textChangedAfter) {
    return 'text_changed';
  }
  if (!rollCall.binding) {
    return 'non_binding';
  }
  if (label === null || label.yesMeans === null) {
    return 'no_direction';
  }
  if (label.clean !== 'clean') {
    return 'mixed';
  }
  if (label.textBasis !== 'whole' && label.textBasis !== 'abstract') {
    return 'partial_text';
  }
  if (label.status !== 'audited' || body.auditStatus !== 'passed') {
    return 'not_audited';
  }
  return null;
}

export type CountedVote = {
  rollCallKey: string;
  measureKey: string;
  /** `YYYY-MM-DD`. */
  date: string;
  vote: 'yes' | 'no';
  yesMeans: YesMeans;
  fastTrack: boolean;
  bodyPassed: boolean;
};

export type ClaimCounts = {
  advances: { for: number; of: number };
  reverses: { for: number; of: number };
  kSide: number;
  mCounted: number;
  fastTrack: { advances: number; reverses: number };
  bodyPassed: { advances: number; reverses: number };
  years: { from: number; to: number } | null;
  category: ClaimCategory | null;
};

/** The year of a `YYYY-MM-DD` date, read from the string. */
function yearOf(date: string): number {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(date);
  if (match?.[1] === undefined) {
    throw new RangeError('a vote date is YYYY-MM-DD');
  }
  return Number(match[1]);
}

/** Counts and category of one claim from its counted votes; throws RangeError on a repeated measure. */
export function countClaim(votes: readonly CountedVote[], kind: ClaimKind): ClaimCounts {
  const measures = new Set<string>();
  for (const vote of votes) {
    if (measures.has(vote.measureKey)) {
      throw new RangeError('repeated measure');
    }
    measures.add(vote.measureKey);
  }
  const advances = { for: 0, of: 0 };
  const reverses = { for: 0, of: 0 };
  const fastTrack = { advances: 0, reverses: 0 };
  const bodyPassed = { advances: 0, reverses: 0 };
  let years: { from: number; to: number } | null = null;
  for (const vote of votes) {
    const side = vote.yesMeans === 'advances' ? advances : reverses;
    side.of += 1;
    if (vote.vote === 'yes') {
      side.for += 1;
    }
    if (vote.fastTrack) {
      fastTrack[vote.yesMeans] += 1;
    }
    if (vote.bodyPassed) {
      bodyPassed[vote.yesMeans] += 1;
    }
    const year = yearOf(vote.date);
    years =
      years === null
        ? { from: year, to: year }
        : { from: Math.min(years.from, year), to: Math.max(years.to, year) };
  }
  const kSide = advances.for + (reverses.of - reverses.for);
  const mCounted = advances.of + reverses.of;
  let category: ClaimCategory | null = null;
  if ((kind === 'votes' || kind === 'prior_office_votes') && mCounted >= CATEGORY_MIN) {
    const interval = wilsonInterval(kSide, mCounted);
    if (interval.lower > 0.5) {
      category = 'mostly_for';
    } else if (interval.upper < 0.5) {
      category = 'mostly_against';
    }
  }
  return { advances, reverses, kSide, mCounted, fastTrack, bodyPassed, years, category };
}
