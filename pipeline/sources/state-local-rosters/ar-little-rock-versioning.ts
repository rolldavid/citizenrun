// Arkansas Little Rock school-zone reorganization (9 -> 7 zones) and Little Rock city
// 10-position Board of Directors versioning, plus Pulaski County body-collision, historical
// term-check, and district-separation ballot-measure guards (CR-63).
//
// Key invariants:
//   - Board-size reorganization invalidates all old projected future term ends on the prior
//     structure; an old incumbent is NEVER carried forward onto a reused zone number.
//   - Printed end years (e.g. 2028 for LRSD Zones 1-3, 2030 for Zones 4-7) are stored as year
//     integers only — never expanded into fabricated month/day dates.
//   - Little Rock City Board of Directors has 10 charter slots (Wards 1-7 + At-Large Positions
//     8-10): Ward 4 and Positions 8-10 are explicitly scheduled for 2028-11-07; Ward 5 (2026 end
//     year with zero draw/result lines) is held in `no_contest_hold` pending unopposed
//     certification and fresh service proof.
//   - A ballot question, election calendar entry, or vote tally alone NEVER establishes an
//     operating separated school district or altered ward representation without an operative
//     legal effective action and verified boundaries.
import { words } from './types.ts';

export const LRSD_HISTORICAL_ZONE_COUNT = 9;
export const LRSD_CURRENT_ZONE_COUNT = 7;
export const LR_CITY_DIRECTOR_SLOT_COUNT = 10;
export const LR_CITY_EXPLICIT_2028_ELECTION_DATE = '2028-11-07';

const TRAILING_CREDENTIAL_RE =
  /(?:,|\s)+(?:Ph\.?\s*D\.?|Ed\.?\s*D\.?|M\.?\s*D\.?|J\.?\s*D\.?|D\.?\s*D\.?\s*S\.?|D\.?\s*O\.?|M\.?\s*B\.?\s*A\.?|M\.?\s*P\.?\s*A\.?|M\.?\s*Ed\.?|C\.?\s*P\.?\s*A\.?|R\.?\s*N\.?|Esq\.?)\.?\s*$/iu;

/**
 * Normalizes an Arkansas board profile name for cross-source matching by stripping trailing
 * academic/professional credentials (e.g., `, Ph.D.`, `, Ed.D.`, `, Esq.`) while keeping
 * generational suffixes (`Jr.`, `Sr.`, `II`, `III`) and exact name order intact.
 */
export function normalizeArBoardProfileName(raw: string): string {
  let text = words(raw);
  while (TRAILING_CREDENTIAL_RE.test(text)) {
    text = words(text.replace(TRAILING_CREDENTIAL_RE, ''));
  }
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[.,'"’`]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

export type LrsdHistoricalZoneRecord = {
  readonly zone: number;
  readonly holderName: string;
  readonly priorEndYear: number | null;
};

export type LrsdSwornDirectorRecord = {
  readonly zone: number;
  readonly holderName: string;
  readonly endYear: number;
  readonly candidateCountInSlate: number;
  readonly rosterName?: string | null;
  readonly leadingOfficialSummaryName?: string | null;
};

export type LrsdSupersededZone = {
  readonly era: 'pre_2026_9_zone';
  readonly zone: number;
  readonly priorEndYear: number | null;
  readonly status: 'superseded';
  readonly futureEndYearInvalidated: boolean;
  readonly carriedOverToReusedZone: false;
};

export type LrsdCurrentZone = {
  readonly era: 'post_2026_7_zone';
  readonly zone: number;
  readonly holderName: string;
  readonly normalizedName: string;
  readonly endYear: number;
  readonly endDateDerived: false;
  readonly contestMode: 'single_candidate' | 'contested';
  readonly rosterMatched: boolean;
  readonly summaryWinnerMatched: boolean | null;
  readonly carriedOverFromOldZone: false;
  readonly status: 'confirmed' | 'review_required';
};

export type LrsdTransitionResult = {
  readonly transitionConfirmed: boolean;
  readonly transitionDate: string | null;
  readonly historicalZones: readonly LrsdSupersededZone[];
  readonly currentZones: readonly LrsdCurrentZone[];
  readonly invalidatedFutureEndYearsCount: number;
  readonly singleCandidateZoneCount: number;
  readonly contestedZoneCount: number;
  readonly reviewIssues: readonly string[];
};

/**
 * Reconciles the Little Rock School District reorganization from 9 historical zones to 7 current
 * zones (e.g., March 20, 2026 swearing-in). Supersedes all 9 prior zones, invalidates future
 * projected end years on the old structure, prevents any automatic rollover across reused zone
 * numbers, and validates the 7 current zones (Zones 1-3 expiring 2028; Zones 4-7 expiring 2030).
 */
export function reconcileLrsdBoardTransition(input: {
  readonly transitionConfirmed: boolean;
  readonly transitionDate: string | null;
  readonly transitionYear: number;
  readonly historicalZones: readonly LrsdHistoricalZoneRecord[];
  readonly swornDirectors: readonly LrsdSwornDirectorRecord[];
}): LrsdTransitionResult {
  const reviewIssues: string[] = [];

  if (!input.transitionConfirmed) {
    reviewIssues.push('transition_unconfirmed_hold_old_projection');
    return {
      transitionConfirmed: false,
      transitionDate: input.transitionDate,
      historicalZones: [],
      currentZones: [],
      invalidatedFutureEndYearsCount: 0,
      singleCandidateZoneCount: 0,
      contestedZoneCount: 0,
      reviewIssues,
    };
  }

  const historicalZones: LrsdSupersededZone[] = [...input.historicalZones]
    .sort((a, b) => a.zone - b.zone)
    .map((h) => ({
      era: 'pre_2026_9_zone' as const,
      zone: h.zone,
      priorEndYear: h.priorEndYear,
      status: 'superseded' as const,
      futureEndYearInvalidated: h.priorEndYear !== null && h.priorEndYear > input.transitionYear,
      carriedOverToReusedZone: false as const,
    }));

  if (historicalZones.length !== LRSD_HISTORICAL_ZONE_COUNT) {
    reviewIssues.push(
      `expected_${String(LRSD_HISTORICAL_ZONE_COUNT)}_historical_zones_got_${String(historicalZones.length)}`,
    );
  }

  const currentZones: LrsdCurrentZone[] = [...input.swornDirectors]
    .sort((a, b) => a.zone - b.zone)
    .map((d) => {
      const normalizedName = normalizeArBoardProfileName(d.holderName);
      const rosterMatched =
        d.rosterName != null && normalizeArBoardProfileName(d.rosterName) === normalizedName;
      const isContested = d.candidateCountInSlate > 1;
      const summaryWinnerMatched = isContested
        ? d.leadingOfficialSummaryName != null &&
          normalizeArBoardProfileName(d.leadingOfficialSummaryName) === normalizedName
        : null;

      const expectedEndYear =
        d.zone >= 1 && d.zone <= 3 ? 2028 : d.zone >= 4 && d.zone <= 7 ? 2030 : null;
      if (expectedEndYear !== null && d.endYear !== expectedEndYear) {
        reviewIssues.push(`zone_${String(d.zone)}_unexpected_end_year_${String(d.endYear)}`);
      }
      if (!rosterMatched) {
        reviewIssues.push(`zone_${String(d.zone)}_roster_mismatch`);
      }
      if (isContested && summaryWinnerMatched === false) {
        reviewIssues.push(`zone_${String(d.zone)}_contested_summary_mismatch`);
      }

      const ok =
        rosterMatched &&
        (!isContested || summaryWinnerMatched === true) &&
        (expectedEndYear === null || d.endYear === expectedEndYear);

      return {
        era: 'post_2026_7_zone' as const,
        zone: d.zone,
        holderName: words(d.holderName),
        normalizedName,
        endYear: d.endYear,
        endDateDerived: false as const,
        contestMode: isContested ? ('contested' as const) : ('single_candidate' as const),
        rosterMatched,
        summaryWinnerMatched,
        carriedOverFromOldZone: false as const,
        status: ok ? ('confirmed' as const) : ('review_required' as const),
      };
    });

  if (currentZones.length !== LRSD_CURRENT_ZONE_COUNT) {
    reviewIssues.push(
      `expected_${String(LRSD_CURRENT_ZONE_COUNT)}_current_zones_got_${String(currentZones.length)}`,
    );
  }

  return {
    transitionConfirmed: true,
    transitionDate: input.transitionDate,
    historicalZones,
    currentZones,
    invalidatedFutureEndYearsCount: historicalZones.filter((h) => h.futureEndYearInvalidated)
      .length,
    singleCandidateZoneCount: currentZones.filter((c) => c.contestMode === 'single_candidate')
      .length,
    contestedZoneCount: currentZones.filter((c) => c.contestMode === 'contested').length,
    reviewIssues,
  };
}

export type LittleRockCityDirectorSlotInput = {
  readonly slotKind: 'ward' | 'at_large';
  readonly slotNumber: number; // Wards 1-7; At-Large Positions 8-10
  readonly earlierEndYear: number | null;
  readonly rosterHolderName: string | null;
  readonly drawLineCount: number;
  readonly resultLineCount: number;
  readonly explicitNextElectionDate?: string | null;
};

export type LittleRockCityDirectorStatus =
  'clerk_calendar' | 'check_post_election' | 'no_contest_hold' | 'review_required';

export type LittleRockCityDirectorReconciled = {
  readonly unitKey: 'census:100435';
  readonly baseSlug: 'ar-little-rock-city-city-council';
  readonly positionLabel: string;
  readonly slotKind: 'ward' | 'at_large';
  readonly slotNumber: number;
  readonly earlierEndYear: number | null;
  readonly nextElectionExplicit: string | null;
  readonly drawLineCount: number;
  readonly resultLineCount: number;
  readonly status: LittleRockCityDirectorStatus;
  readonly requiresUnopposedCertAndServiceProof: boolean;
};

export type LittleRockCityReconciliation = {
  readonly unitKey: 'census:100435';
  readonly slotCount: number;
  readonly charterValid: boolean;
  readonly slots: readonly LittleRockCityDirectorReconciled[];
  readonly explicit2028Slots: readonly string[];
  readonly noContestHoldSlots: readonly string[];
  readonly contested2026Slots: readonly string[];
  readonly reviewIssues: readonly string[];
};

const EXPECTED_LR_CITY_SLOTS: readonly {
  readonly slotKind: 'ward' | 'at_large';
  readonly slotNumber: number;
}[] = [
  { slotKind: 'ward', slotNumber: 1 },
  { slotKind: 'ward', slotNumber: 2 },
  { slotKind: 'ward', slotNumber: 3 },
  { slotKind: 'ward', slotNumber: 4 },
  { slotKind: 'ward', slotNumber: 5 },
  { slotKind: 'ward', slotNumber: 6 },
  { slotKind: 'ward', slotNumber: 7 },
  { slotKind: 'at_large', slotNumber: 8 },
  { slotKind: 'at_large', slotNumber: 9 },
  { slotKind: 'at_large', slotNumber: 10 },
];

/**
 * Reconciles Little Rock's 10-position Board of Directors (Wards 1-7 + At-Large Positions 8-10).
 * Enforces explicit clerk-calendar 2028-11-07 scheduling for Ward 4 and Positions 8-10, keeps
 * Ward 5 (2026 end year with zero draw/result lines) in `no_contest_hold` requiring separate
 * unopposed certification and fresh service proof, and routes contested 2026 wards to
 * `check_post_election`.
 */
export function reconcileLittleRockCityDirectors(
  inputs: readonly LittleRockCityDirectorSlotInput[],
): LittleRockCityReconciliation {
  const reviewIssues: string[] = [];
  const byKey = new Map<string, LittleRockCityDirectorSlotInput>();

  for (const item of inputs) {
    const key = `${item.slotKind}:${String(item.slotNumber)}`;
    if (byKey.has(key)) {
      reviewIssues.push(`duplicate_slot_${key}`);
      continue;
    }
    byKey.set(key, item);
  }

  const slots: LittleRockCityDirectorReconciled[] = [];
  for (const expected of EXPECTED_LR_CITY_SLOTS) {
    const key = `${expected.slotKind}:${String(expected.slotNumber)}`;
    const item = byKey.get(key);
    const positionLabel =
      expected.slotKind === 'ward'
        ? `Little Rock City Director Ward ${String(expected.slotNumber)}`
        : `Little Rock City Director Position ${String(expected.slotNumber)}`;

    if (!item) {
      reviewIssues.push(`missing_slot_${key}`);
      slots.push({
        unitKey: 'census:100435',
        baseSlug: 'ar-little-rock-city-city-council',
        positionLabel,
        slotKind: expected.slotKind,
        slotNumber: expected.slotNumber,
        earlierEndYear: null,
        nextElectionExplicit: null,
        drawLineCount: 0,
        resultLineCount: 0,
        status: 'review_required',
        requiresUnopposedCertAndServiceProof: false,
      });
      continue;
    }

    let status: LittleRockCityDirectorStatus;
    let requiresUnopposedCertAndServiceProof = false;
    const explicitDate = item.explicitNextElectionDate ?? null;

    if (explicitDate !== null) {
      status = 'clerk_calendar';
    } else if (item.drawLineCount > 0 || item.resultLineCount > 0) {
      status = 'check_post_election';
    } else if (item.earlierEndYear !== null && item.earlierEndYear <= 2026) {
      status = 'no_contest_hold';
      requiresUnopposedCertAndServiceProof = true;
    } else {
      status = 'review_required';
    }

    slots.push({
      unitKey: 'census:100435',
      baseSlug: 'ar-little-rock-city-city-council',
      positionLabel,
      slotKind: expected.slotKind,
      slotNumber: expected.slotNumber,
      earlierEndYear: item.earlierEndYear,
      nextElectionExplicit: explicitDate,
      drawLineCount: item.drawLineCount,
      resultLineCount: item.resultLineCount,
      status,
      requiresUnopposedCertAndServiceProof,
    });
  }

  for (const key of byKey.keys()) {
    if (!EXPECTED_LR_CITY_SLOTS.some((e) => `${e.slotKind}:${String(e.slotNumber)}` === key)) {
      reviewIssues.push(`unexpected_slot_${key}`);
    }
  }

  return {
    unitKey: 'census:100435',
    slotCount: slots.length,
    charterValid: slots.length === LR_CITY_DIRECTOR_SLOT_COUNT && reviewIssues.length === 0,
    slots,
    explicit2028Slots: slots
      .filter(
        (s) =>
          s.status === 'clerk_calendar' &&
          s.nextElectionExplicit === LR_CITY_EXPLICIT_2028_ELECTION_DATE,
      )
      .map((s) => s.positionLabel),
    noContestHoldSlots: slots
      .filter((s) => s.status === 'no_contest_hold')
      .map((s) => s.positionLabel),
    contested2026Slots: slots
      .filter((s) => s.status === 'check_post_election')
      .map((s) => s.positionLabel),
    reviewIssues,
  };
}

export type ArBodyCollisionKind =
  | 'constable_township_split'
  | 'combined_circuit_and_county_clerk'
  | 'combined_city_clerk_treasurer'
  | 'zoned_plus_at_large_school_board';

export type ArBodyCollisionEvaluation = {
  readonly kind: ArBodyCollisionKind;
  readonly requiresReview: true;
  readonly canAutoMergeOrCountTwoHolders: false;
  readonly reason: string;
};

/**
 * Evaluates known Arkansas / Pulaski County body-collision patterns so the pipeline never double-
 * counts a combined officer or collapses distinct townships/zones into an unknown-size placeholder.
 */
export function evaluateArBodyCollision(input: {
  readonly officeTitle: string;
  readonly unitName: string;
  readonly subLabels?: readonly string[];
}): ArBodyCollisionEvaluation | null {
  const title = words(input.officeTitle).toLowerCase();
  const unit = words(input.unitName).toLowerCase();
  const labels = (input.subLabels ?? []).map((s) => words(s).toLowerCase());

  if (
    /\bconstable\b/u.test(title) &&
    (labels.some((l) => /\b(?:big\s+rock|hill)\b/u.test(l)) || labels.length > 1)
  ) {
    return {
      kind: 'constable_township_split',
      requiresReview: true,
      canAutoMergeOrCountTwoHolders: false,
      reason:
        'Distinct county constable townships (e.g., Big Rock vs Hill) cannot collapse into a single unknown-size constable slug.',
    };
  }
  if (/\bcircuit\b/u.test(title) && /\bcounty\s+clerk\b/u.test(title)) {
    return {
      kind: 'combined_circuit_and_county_clerk',
      requiresReview: true,
      canAutoMergeOrCountTwoHolders: false,
      reason:
        'Combined Circuit and County Clerk cannot be counted as two independent holders across separate clerk slugs without review.',
    };
  }
  if (/\bclerk\s*[/&-]\s*treasurer\b/u.test(title) && /\bmaumelle\b/u.test(unit)) {
    return {
      kind: 'combined_city_clerk_treasurer',
      requiresReview: true,
      canAutoMergeOrCountTwoHolders: false,
      reason:
        'Combined municipal Clerk/Treasurer requires single-office reconciliation before updating separate templates.',
    };
  }
  if (
    /\bjacksonville\s+north\s+pulaski\b/u.test(unit) &&
    labels.some((l) => /\bzone\b/u.test(l)) &&
    labels.some((l) => /\b(?:at[\s-]*large|position)\b/u.test(l))
  ) {
    return {
      kind: 'zoned_plus_at_large_school_board',
      requiresReview: true,
      canAutoMergeOrCountTwoHolders: false,
      reason:
        'Jacksonville North Pulaski mixes zone numbers and at-large positions; require fresh roster before modifying unknown-size placeholder.',
    };
  }
  return null;
}

export type ArSeparationVoteInput = {
  readonly measureTitle: string;
  readonly electionDate: string;
  readonly votesFor?: number | null;
  readonly votesAgainst?: number | null;
  readonly legalEffectiveActionConfirmed: boolean;
  readonly adoptedBoundariesVerified: boolean;
  readonly callingDocumentIssued?: boolean;
};

export type ArSeparationVoteDecision = {
  readonly canCreateOperatingDistrictOrChangeWards: boolean;
  readonly status: 'hold_pending_effective_action' | 'hold_pending_call' | 'ready_for_transition';
  readonly reason: string;
};

/**
 * Guards proposed district separations (e.g., March 2, 2027 Sherwood school separation) and ward
 * representation initiatives (e.g., Jacksonville 3,063 for / 3,024 against): a ballot question,
 * calendar date, or vote tally alone NEVER establishes an operating district or boundary change.
 */
export function evaluateArDistrictSeparationVote(
  input: ArSeparationVoteInput,
): ArSeparationVoteDecision {
  if (input.callingDocumentIssued === false) {
    return {
      canCreateOperatingDistrictOrChangeWards: false,
      status: 'hold_pending_call',
      reason:
        'Prospective election date requires an actual calling document before creating an active watch.',
    };
  }
  if (!input.legalEffectiveActionConfirmed || !input.adoptedBoundariesVerified) {
    return {
      canCreateOperatingDistrictOrChangeWards: false,
      status: 'hold_pending_effective_action',
      reason:
        'A ballot question or vote tally alone cannot establish an operating district or effective representation change without operative legal action and verified boundaries.',
    };
  }
  return {
    canCreateOperatingDistrictOrChangeWards: true,
    status: 'ready_for_transition',
    reason: 'Operative legal effective action and adopted boundaries verified.',
  };
}

export type PulaskiHistoricalTermBucket =
  | 'due_2026_with_2026_evidence'
  | 'due_2026_needs_alternate_evidence'
  | 'future_needs_fresh_confirmation'
  | 'missing_end_year'
  | 'superseded_by_reorganization'
  | 'older_hold';

/**
 * Classifies an observation from a historical county elected-officials directory (such as the
 * May 2025 Pulaski County list) against 2026 election/reorganization evidence without equating
 * position overlap to winner proof.
 */
export function classifyPulaskiHistoricalTermCheck(input: {
  readonly endYear: number | null;
  readonly cycleYear: number;
  readonly supersededByReorganization: boolean;
  readonly hasRelatedCycleEvidence: boolean;
}): {
  readonly bucket: PulaskiHistoricalTermBucket;
  readonly positionOverlapProvesWinner: false;
} {
  if (input.supersededByReorganization) {
    return { bucket: 'superseded_by_reorganization', positionOverlapProvesWinner: false };
  }
  if (input.endYear === null) {
    return { bucket: 'missing_end_year', positionOverlapProvesWinner: false };
  }
  if (input.endYear < input.cycleYear) {
    return { bucket: 'older_hold', positionOverlapProvesWinner: false };
  }
  if (input.endYear > input.cycleYear) {
    return { bucket: 'future_needs_fresh_confirmation', positionOverlapProvesWinner: false };
  }
  return {
    bucket: input.hasRelatedCycleEvidence
      ? 'due_2026_with_2026_evidence'
      : 'due_2026_needs_alternate_evidence',
    positionOverlapProvesWinner: false,
  };
}
