// Minnesota St. Louis County & Iron Range township and municipal transition guards:
// 1. Eagles Nest Township (census:208567):
//    - January 1 / January 3 / January 4 clerk and treasurer Option B transition guard:
//      a hiring vote alone does not terminate the prior elected officer before the effective
//      transition date and verified qualification; deputy appointments stay outside elected
//      placements; spelling discrepancies between deputy and hire are held for identity review.
//    - Write-in coin-toss / lot tie guard: holds tied write-in contests open (`tie_lot_pending` /
//      `holdWinner: true`) until a certified casting-of-lots or disqualification outcome resolves
//      the tie, and distinguishes acceptance/oath pending on vacant seats.
// 2. City of Chisholm (census:167628):
//    - Losing a mayoral race NEVER terminates, shortens, or vacates an incumbent's existing
//      unexpired council seat.
// 3. Iron Range cities (Cook, Ely, Virginia, Hoyt Lakes, Floodwood):
//    - December 31 term expirations remain current through December 31 (no premature drop),
//      roll cleanly on January 1 / first Monday in January without stale retention after handover,
//      preserve continuing 2028 terms, flag unusual 2029 stagger dates (Virginia) for verification,
//      and keep Floodwood's separately elected voting clerk distinct from city council seats.
import type { BOfficeholder, BResult } from '@citizenrun/shared';
import type { ContestTally } from '../state-results/types.ts';
import { effectiveEvidenceDate, evaluateTurnoverFreshness } from '../../stages/shared/turnover.ts';
import type { TurnoverDecision } from '../../stages/shared/turnover.ts';

function clean(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ');
}

function foldName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z]/gu, '');
}

// ---------------------------------------------------------------------------------------------
// 1. Eagles Nest Township Option B Jan 1 / Jan 3 / Jan 4 officer transition guard.

export type EaglesNestOfficerRole = 'clerk' | 'treasurer';

export type EaglesNestTransitionInput = {
  readonly role: EaglesNestOfficerRole;
  readonly today: string;
  readonly optionBPassedOn: string; // e.g. '2026-11-03'
  readonly hireVoteDate: string; // e.g. '2026-11-18' or '2026-11-23'
  readonly effectiveDate: string; // '2027-01-01' (clerk) or '2027-01-04' (treasurer)
  readonly deputyUntilDate?: string | null; // '2027-01-03' (deputy treasurer)
  readonly priorIncumbentName: string;
  readonly hiredName: string;
  readonly deputyName?: string | null;
  readonly priorDepartureConfirmed: boolean;
  readonly qualificationConfirmed: boolean;
};

export type EaglesNestTransitionDecision = {
  readonly role: EaglesNestOfficerRole;
  readonly status:
    'prior_incumbent_active' | 'transition_pending_verification' | 'transitioned_to_appointed';
  readonly excludeDeputyFromElected: boolean;
  readonly requiresIdentityReview: boolean;
  readonly activeElectedIncumbent: string | null;
  readonly reason: string;
};

/**
 * Evaluates Eagles Nest Township's January 1 / January 3 / January 4 Option B clerk/treasurer
 * transition. A board hiring vote alone never ends the prior elected officer's service before
 * the effective date and verified departure/qualification; deputy appointments are never placed
 * as elected officers; differing spellings between deputy and hire are held for identity review.
 */
export function evaluateEaglesNestOfficerTransition(
  input: EaglesNestTransitionInput,
): EaglesNestTransitionDecision {
  const deputyName =
    input.deputyName !== undefined && input.deputyName !== null ? clean(input.deputyName) : null;
  const hiredName = clean(input.hiredName);
  const priorName = clean(input.priorIncumbentName);

  const requiresIdentityReview =
    deputyName !== null && deputyName !== '' && foldName(deputyName) !== foldName(hiredName);

  if (input.today < input.effectiveDate) {
    return {
      role: input.role,
      status: 'prior_incumbent_active',
      excludeDeputyFromElected: true,
      requiresIdentityReview,
      activeElectedIncumbent: priorName,
      reason: 'hiring_vote_before_effective_date_preserves_prior_incumbent',
    };
  }

  if (!input.priorDepartureConfirmed || !input.qualificationConfirmed || requiresIdentityReview) {
    return {
      role: input.role,
      status: 'transition_pending_verification',
      excludeDeputyFromElected: true,
      requiresIdentityReview,
      activeElectedIncumbent: priorName,
      reason: requiresIdentityReview
        ? 'deputy_and_hire_spelling_mismatch'
        : 'awaiting_confirmed_departure_and_qualification',
    };
  }

  return {
    role: input.role,
    status: 'transitioned_to_appointed',
    excludeDeputyFromElected: true,
    requiresIdentityReview: false,
    activeElectedIncumbent: null,
    reason: 'option_b_appointed_officer_qualified',
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Eagles Nest write-in coin-toss / lot tie guard.

export type WriteInTallyCandidate = {
  readonly name: string;
  readonly votes: number;
};

export type WriteInTieResolution = {
  readonly method: 'coin_toss' | 'casting_of_lots' | 'other_seat_disqualification';
  readonly winnerName: string;
  readonly certifiedOn: string;
  readonly acceptanceAndOathConfirmed?: boolean;
};

export type WriteInTieEvaluation = {
  readonly seatLabel: string;
  readonly status: 'tie_lot_pending' | 'tie_resolved_pending_oath' | 'certified_winner';
  readonly holdWinner: boolean;
  readonly certifiedWinner: string | null;
  readonly tiedNames: readonly string[];
  readonly totalWriteInVotes: number;
};

/**
 * Evaluates a township write-in contest for ties (such as Eagles Nest Supervisors A and D, where
 * two write-in leaders tied at four votes each). Holds tied contests open (`tie_lot_pending`,
 * `holdWinner: true`) until a certified coin-toss / casting-of-lots or disqualification outcome
 * names the winner, and flags pending acceptance/oath before seating on a vacant seat.
 */
export function evaluateWriteInTieContest(input: {
  readonly seatLabel: string;
  readonly totalWriteInVotes: number;
  readonly candidates: readonly WriteInTallyCandidate[];
  readonly lotResolution?: WriteInTieResolution | null;
  readonly rosterMarksVacant?: boolean;
}): WriteInTieEvaluation {
  const sorted = [...input.candidates].sort((a, b) => b.votes - a.votes);
  const top = sorted[0];
  const second = sorted[1];

  if (top === undefined || top.votes <= 0) {
    return {
      seatLabel: input.seatLabel,
      status: 'tie_lot_pending',
      holdWinner: true,
      certifiedWinner: null,
      tiedNames: [],
      totalWriteInVotes: input.totalWriteInVotes,
    };
  }

  const isTied = second !== undefined && second.votes === top.votes;
  const tiedNames = isTied
    ? sorted.filter((c) => c.votes === top.votes).map((c) => clean(c.name))
    : [];

  if (isTied) {
    const resolution = input.lotResolution ?? null;
    if (resolution === null || clean(resolution.winnerName) === '') {
      return {
        seatLabel: input.seatLabel,
        status: 'tie_lot_pending',
        holdWinner: true,
        certifiedWinner: null,
        tiedNames,
        totalWriteInVotes: input.totalWriteInVotes,
      };
    }

    const winnerName = clean(resolution.winnerName);
    const awaitingOath =
      input.rosterMarksVacant === true && resolution.acceptanceAndOathConfirmed !== true;

    return {
      seatLabel: input.seatLabel,
      status: awaitingOath ? 'tie_resolved_pending_oath' : 'certified_winner',
      holdWinner: awaitingOath,
      certifiedWinner: winnerName,
      tiedNames,
      totalWriteInVotes: input.totalWriteInVotes,
    };
  }

  return {
    seatLabel: input.seatLabel,
    status: 'certified_winner',
    holdWinner: false,
    certifiedWinner: clean(top.name),
    tiedNames: [],
    totalWriteInVotes: input.totalWriteInVotes,
  };
}

/**
 * Applies a write-in tie evaluation directly onto a `ContestTally`, holding tied contests open
 * (`holdWinner: true`, clearing `certifiedWinners`) until a certified lot outcome resolves them.
 */
export function applyWriteInTieGuardToTally(
  tally: ContestTally,
  evaluation: WriteInTieEvaluation,
): ContestTally {
  if (evaluation.holdWinner || evaluation.certifiedWinner === null) {
    return { ...tally, certifiedWinners: undefined, holdWinner: true };
  }
  const hasCandidate = tally.candidates.some(
    (c) => foldName(c.name) === foldName(evaluation.certifiedWinner ?? ''),
  );
  const candidates = hasCandidate
    ? tally.candidates
    : [
        ...tally.candidates,
        {
          name: evaluation.certifiedWinner,
          partyText: null,
          votes: 0,
          writeIn: true,
        },
      ];
  return {
    ...tally,
    candidates,
    holdWinner: false,
    certifiedWinners: [evaluation.certifiedWinner],
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Chisholm guard: losing a mayoral race NEVER terminates an existing unexpired council seat.

export type DefeatedOtherRaceDecision = {
  readonly holder: BOfficeholder;
  readonly councilSeatPreserved: boolean;
  readonly terminated: boolean;
  readonly reason:
    | 'defeated_in_other_race_does_not_vacate_current_seat'
    | 'no_other_race_participation'
    | 'won_other_office_subject_to_promotion_guard';
};

/**
 * Verifies that when a sitting councilor (such as a Chisholm councilor with a term through
 * December 31, 2028) runs for Mayor and loses, their existing unexpired council seat is NEVER
 * terminated, shortened, or marked vacant. Only a certified WIN in an incompatible office (on or
 * after that new office's start date) can vacate the prior seat.
 */
export function preserveIncumbentOnOtherRaceLoss(input: {
  readonly holder: BOfficeholder;
  readonly holderName: string;
  readonly otherOfficeResult: BResult;
}): DefeatedOtherRaceDecision {
  const { holder, holderName, otherOfficeResult } = input;
  if (otherOfficeResult.office_key === holder.office_key) {
    return {
      holder,
      councilSeatPreserved: true,
      terminated: false,
      reason: 'no_other_race_participation',
    };
  }

  const folded = foldName(holderName);
  const candidate = (otherOfficeResult.candidates ?? []).find((c) => foldName(c.name) === folded);
  if (candidate === undefined) {
    return {
      holder,
      councilSeatPreserved: true,
      terminated: false,
      reason: 'no_other_race_participation',
    };
  }

  if (candidate.winner) {
    return {
      holder,
      councilSeatPreserved: false,
      terminated: false,
      reason: 'won_other_office_subject_to_promotion_guard',
    };
  }

  // Defeated runner-up in another office (e.g., Mayor): keep existing council seat intact!
  return {
    holder: { ...holder },
    councilSeatPreserved: true,
    terminated: false,
    reason: 'defeated_in_other_race_does_not_vacate_current_seat',
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Iron Range cities (Cook, Ely, Virginia, Hoyt Lakes, Floodwood) Dec 31 / Jan handover checks.

export type MnIronRangeCitySpec = {
  readonly city: 'Cook' | 'Ely' | 'Virginia' | 'Hoyt Lakes' | 'Floodwood';
  readonly censusKey: string;
  readonly dec31ExpiringSeats: number;
  readonly hasElectedVotingClerk: boolean;
  readonly hasUnusual2029Stagger: boolean;
};

export const MN_IRON_RANGE_DEC31_CITIES: readonly MnIronRangeCitySpec[] = Object.freeze([
  {
    city: 'Cook',
    censusKey: 'census:204764',
    dec31ExpiringSeats: 4,
    hasElectedVotingClerk: false,
    hasUnusual2029Stagger: false,
  },
  {
    city: 'Ely',
    censusKey: 'census:167629',
    dec31ExpiringSeats: 4,
    hasElectedVotingClerk: false,
    hasUnusual2029Stagger: false,
  },
  {
    city: 'Virginia',
    censusKey: 'census:167637',
    dec31ExpiringSeats: 4,
    hasElectedVotingClerk: false,
    hasUnusual2029Stagger: true,
  },
  {
    city: 'Hoyt Lakes',
    censusKey: 'census:205755',
    dec31ExpiringSeats: 3,
    hasElectedVotingClerk: false,
    hasUnusual2029Stagger: false,
  },
  {
    city: 'Floodwood',
    censusKey: 'census:193557',
    dec31ExpiringSeats: 2,
    hasElectedVotingClerk: true,
    hasUnusual2029Stagger: false,
  },
]);

export type MnCityHandoverInput = {
  readonly city: MnIronRangeCitySpec['city'];
  readonly role: 'mayor' | 'city-council' | 'city-clerk';
  readonly printedTermEnd: string; // e.g. '2026-12-31', '2028-12-31', '2029-12-31'
  readonly today: string;
  /** Rollover date for the expiring cohort: '2027-01-01' (Jan 1) or '2027-01-04' (1st Monday). */
  readonly handoverDate?: string;
  readonly rosterBaselineHash: string;
  readonly rosterCurrentHash: string;
  readonly baselineCapturedOn: string;
  readonly textChangedOn?: string | null;
  readonly hasCertifiedWinner: boolean;
};

export type MnCityHandoverResult = {
  readonly decision: TurnoverDecision;
  readonly isExpiringCohort: boolean;
  readonly requiresStaggerVerification: boolean;
  readonly separateFromCouncilPool: boolean;
};

/**
 * Evaluates December 31 term expirations and January handovers for Cook, Ely, Virginia, Hoyt
 * Lakes, and Floodwood:
 * - Never drops a December 31, 2026 incumbent early (stays `current` on `2026-12-31`);
 * - Rolls expiring December 31, 2026 seats cleanly on `2027-01-01` (or statutory first Monday
 *   `2027-01-04`) without stale retention of an unchanged pre-turnover roster;
 * - Keeps continuing `2028-12-31` terms active across January handover;
 * - Flags Virginia's unusual `2029-12-31` term dates for four-year stagger verification;
 * - Marks Floodwood's separately elected voting clerk as distinct from the council pool.
 */
export function evaluateMnCityDec31Handover(input: MnCityHandoverInput): MnCityHandoverResult {
  const handoverDate = input.handoverDate ?? '2027-01-01';
  const isExpiringCohort = input.printedTermEnd === '2026-12-31';
  const requiresStaggerVerification =
    input.city === 'Virginia' && input.printedTermEnd === '2029-12-31';
  const separateFromCouncilPool = input.city === 'Floodwood' && input.role === 'city-clerk';

  if (!isExpiringCohort) {
    return {
      decision: { status: 'current', reason: 'before_turnover' },
      isExpiringCohort: false,
      requiresStaggerVerification,
      separateFromCouncilPool,
    };
  }

  const evidence = effectiveEvidenceDate({
    printedDate: null,
    textChangedOn: input.textChangedOn ?? null,
    baselineTextHash: input.rosterBaselineHash,
    currentTextHash: input.rosterCurrentHash,
    baselineCapturedOn: input.baselineCapturedOn,
  });

  const decision = evaluateTurnoverFreshness({
    today: input.today,
    termStartedOn: handoverDate,
    evidenceDate: evidence.effectiveDate,
    hasBaselineComparison: evidence.hasBaselineComparison,
    hasCertifiedWinner: input.hasCertifiedWinner,
  });

  return {
    decision,
    isExpiringCohort: true,
    requiresStaggerVerification,
    separateFromCouncilPool,
  };
}
