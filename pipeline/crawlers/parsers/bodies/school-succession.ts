// School succession, cross-state portal join quarantine, 6-to-9 board count verification,
// Nebraska § 79-564 nonmember secretary/treasurer guard, observation triage, and LaSalle County
// IL G/H filing-to-roster join integrity (CR-52).
import { nameKey } from '@citizenrun/shared';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';

// --- 1. Cross-State Portal Join Quarantine & Umbrella Guard -------------------------------------

export type QuarantinedPortalRule = {
  readonly portalHost: string;
  readonly orgSlug: string;
  readonly actualState: string;
  readonly actualStateDistrictId: string;
  readonly blockedTargetStates: readonly string[];
  readonly blockedTargetUnits: readonly string[];
  readonly reason: string;
};

/**
 * Known cross-state portal collisions and unverified umbrella joins quarantined from automatic
 * ingestion (CR-52 `gap-key-fixes.csv`).
 */
export const QUARANTINED_SCHOOL_PORTALS: readonly QuarantinedPortalRule[] = Object.freeze([
  {
    portalHost: 'meeting.sparqdata.com',
    orgSlug: 'sandycreek',
    actualState: 'NE',
    actualStateDistrictId: '18-0501-000',
    blockedTargetStates: ['NY'],
    blockedTargetUnits: ['census:210693', 'census:198306'],
    reason:
      'Sparq org sandycreek is Sandy Creek Schools (NE 18-0501-000, Clay County) — detach from NY census:210693 and hold South Central NE Unified System 5 (census:198306) pending clerk governance check.',
  },
  {
    portalHost: 'meeting.sparqdata.com',
    orgSlug: 'lawrence-nelson',
    actualState: 'NE',
    actualStateDistrictId: '65-0005-000',
    blockedTargetStates: [],
    blockedTargetUnits: ['census:198306'],
    reason:
      'Lawrence-Nelson Public Schools (NE 65-0005-000, Nuckolls County) is a distinct classified district — never assign to South Central NE Unified System 5 umbrella (census:198306) without clerk confirmation.',
  },
]);

export type SchoolPortalJoinInput = {
  readonly portalUrl: string;
  readonly targetState: string;
  readonly targetUnitKey: string;
  /** States explicitly printed in the portal's organization index / meeting locations. */
  readonly portalPrintedStates?: readonly string[];
};

export type SchoolPortalJoinVerdict = {
  readonly allowed: boolean;
  readonly status:
    | 'allowed'
    | 'quarantined_cross_state_portal'
    | 'held_umbrella_governance_review'
    | 'held_mixed_or_mismatched_state';
  readonly preserveTargetOffice: boolean;
  readonly reason: string | null;
};

/**
 * Validates a meeting-portal-to-school-district join, explicitly quarantining the Nebraska
 * `sandycreek` portal from joining New York (`census:210693`) while preserving the NY office,
 * holding South Central NE Unified System 5 (`census:198306`) umbrella joins, and rejecting any
 * portal whose printed locations disagree with `targetState`.
 */
export function validateSchoolPortalJoin(input: SchoolPortalJoinInput): SchoolPortalJoinVerdict {
  let u: URL;
  try {
    u = new URL(input.portalUrl);
  } catch {
    return {
      allowed: false,
      status: 'held_mixed_or_mismatched_state',
      preserveTargetOffice: true,
      reason: 'invalid_portal_url',
    };
  }
  const host = u.hostname.toLowerCase();
  const orgSlug =
    /\/public\/organization\/([a-z0-9_-]+)/iu.exec(u.pathname)?.[1]?.toLowerCase() ?? null;
  const targetState = input.targetState.toUpperCase();

  if (orgSlug !== null) {
    for (const rule of QUARANTINED_SCHOOL_PORTALS) {
      if (rule.portalHost === host && rule.orgSlug === orgSlug) {
        if (
          rule.blockedTargetStates.includes(targetState) ||
          (targetState !== rule.actualState &&
            rule.blockedTargetUnits.includes(input.targetUnitKey))
        ) {
          return {
            allowed: false,
            status: 'quarantined_cross_state_portal',
            preserveTargetOffice: true,
            reason: rule.reason,
          };
        }
        if (rule.blockedTargetUnits.includes(input.targetUnitKey)) {
          return {
            allowed: false,
            status: 'held_umbrella_governance_review',
            preserveTargetOffice: true,
            reason: rule.reason,
          };
        }
      }
    }
  }

  const printed = (input.portalPrintedStates ?? []).map((s) => s.toUpperCase());
  if (printed.length > 0) {
    const distinct = new Set(printed);
    if (distinct.size > 1 || !distinct.has(targetState)) {
      return {
        allowed: false,
        status:
          distinct.size === 1 && !distinct.has(targetState)
            ? 'quarantined_cross_state_portal'
            : 'held_mixed_or_mismatched_state',
        preserveTargetOffice: true,
        reason: `Portal printed state(s) [${[...distinct].join(', ')}] do not match target state ${targetState}.`,
      };
    }
  }

  return {
    allowed: true,
    status: 'allowed',
    preserveTargetOffice: true,
    reason: null,
  };
}

// --- 2. Predecessor-to-Successor School Dissolution Resolver ------------------------------------

export type SchoolSuccessionRule = {
  readonly state: string;
  readonly successorStateId: string;
  readonly successorName: string;
  readonly effectiveDate: string;
  readonly sharedPortalOrgId?: string;
  readonly predecessors: readonly {
    readonly unitKey: string;
    readonly officeSlug: string;
    readonly stateId: string;
    readonly name: string;
  }[];
};

/**
 * Verified school-district dissolution & consolidation rules (CR-52 `gap-key-fixes.csv`).
 * NDE dissolution table transfers 100% of Exeter-Milligan (30-0001-000) and Friend (76-0068-000)
 * into ONE successor: Exeter-Milligan-Friend Public Schools (76-0090-000) on 2025-07-01.
 */
export const SCHOOL_SUCCESSION_RULES: readonly SchoolSuccessionRule[] = Object.freeze([
  {
    state: 'NE',
    successorStateId: '76-0090-000',
    successorName: 'Exeter-Milligan-Friend Public Schools',
    effectiveDate: '2025-07-01',
    sharedPortalOrgId: '185',
    predecessors: [
      {
        unitKey: 'census:188386',
        officeSlug: 'ne-exeter-milligan-school-district-board-of-education',
        stateId: '30-0001-000',
        name: 'Exeter-Milligan School District',
      },
      {
        unitKey: 'census:181032',
        officeSlug: 'ne-friend-public-schools-board-of-education',
        stateId: '76-0068-000',
        name: 'Friend Public Schools',
      },
    ],
  },
]);

export type SchoolSuccessionResolution =
  | {
      readonly kind: 'mapped_to_successor';
      readonly successorStateId: string;
      readonly successorName: string;
      readonly effectiveDate: string;
      readonly retirePredecessorActiveSeats: true;
      readonly retainPredecessorHistory: true;
      /** NEVER backfill closed predecessor boards with a successor roll. */
      readonly allowPredecessorBackfill: false;
    }
  | {
      readonly kind: 'predecessor_historical_only';
      readonly predecessorUnitKey: string;
      readonly predecessorStateId: string;
      readonly effectiveEndDate: string;
      readonly allowPredecessorBackfill: false;
    }
  | { readonly kind: 'unchanged' };

/**
 * Resolves a district or meeting observation against verified dissolution/consolidation rules by
 * state ID, unit key, and observation date:
 * - On or after `effectiveDate` (e.g. `2025-07-01`), both Exeter-Milligan and Friend map to ONE
 *   successor (`76-0090-000`), retiring active predecessor seats while keeping history intact;
 * - Before `effectiveDate`, keeps meetings scoped strictly to the predecessor historical record;
 * - Never permits backfilling two closed predecessor boards from the single successor roll.
 */
export function resolveSchoolSuccession(input: {
  readonly unitKey?: string | null;
  readonly stateId?: string | null;
  readonly observationDate: string;
}): SchoolSuccessionResolution {
  for (const rule of SCHOOL_SUCCESSION_RULES) {
    const matchedPred = rule.predecessors.find(
      (p) =>
        (input.unitKey != null && p.unitKey === input.unitKey) ||
        (input.stateId != null && p.stateId === input.stateId),
    );
    if (matchedPred !== undefined) {
      if (input.observationDate >= rule.effectiveDate) {
        return {
          kind: 'mapped_to_successor',
          successorStateId: rule.successorStateId,
          successorName: rule.successorName,
          effectiveDate: rule.effectiveDate,
          retirePredecessorActiveSeats: true,
          retainPredecessorHistory: true,
          allowPredecessorBackfill: false,
        };
      }
      return {
        kind: 'predecessor_historical_only',
        predecessorUnitKey: matchedPred.unitKey,
        predecessorStateId: matchedPred.stateId,
        effectiveEndDate: rule.effectiveDate,
        allowPredecessorBackfill: false,
      };
    }
    if (input.stateId === rule.successorStateId && input.observationDate >= rule.effectiveDate) {
      return {
        kind: 'mapped_to_successor',
        successorStateId: rule.successorStateId,
        successorName: rule.successorName,
        effectiveDate: rule.effectiveDate,
        retirePredecessorActiveSeats: true,
        retainPredecessorHistory: true,
        allowPredecessorBackfill: false,
      };
    }
  }
  return { kind: 'unchanged' };
}

// --- 3. 6-to-9 District Board Count Reconciliation & NE § 79-564 Nonmember Officer Guard --------

export type DistrictBoardCountInput = {
  readonly unitKey: string;
  readonly stateId?: string | null;
  readonly modeledSeats: number;
  /** Distinct names listed on the public district board page, with optional officer role. */
  readonly districtPageMembers: readonly {
    readonly name: string;
    readonly role?: string | null;
  }[];
  /**
   * Attendance/roll-call participant records from filed organization/budget minutes (may repeat a
   * member across meetings or across a mid-meeting departure update, as in Chase County).
   */
  readonly filedMinutesParticipants: readonly {
    readonly name: string;
    readonly meetingDate: string;
    readonly attendance: 'present' | 'absent' | 'departed_update';
    readonly voted?: boolean;
  }[];
};

export type DistrictBoardCountVerdict = {
  readonly unitKey: string;
  readonly modeledSeats: number;
  readonly corroboratedVotingCount: number;
  readonly distinctDistrictCardCount: number;
  readonly heldNonmemberOfficers: readonly string[];
  readonly status:
    | 'matches_modeled_size'
    | 'clerk_size_review_required'
    | 'nonmember_officer_excluded'
    | 'partial_or_conflict_hold';
  /** Never silently trim observed members to the template default or fabricate new seats without clerk proof. */
  readonly allowSilentTrimToTemplate: false;
  readonly requiresClerkSizeConfirmation: boolean;
};

const NE_POSSIBLE_NONMEMBER_OFFICER_RE =
  /\b(?:board\s+secretary|secretary|board\s+treasurer|treasurer)\b/iu;

function canonicalPersonKey(raw: string): string {
  const h = holderName(words(raw));
  if (h?.first && h.last) {
    return nameKey(h.first, h.last) ?? h.full.toLowerCase();
  }
  return words(raw).toLowerCase();
}

/**
 * Reconciles modeled district seat defaults against district page cards and filed budget/board
 * minutes:
 * - Deduplicates repeated attendance entries across meetings and departure updates (Logan View
 *   9-0 Aug / 8-0 + 1 absent Sep; Chase County 9 distinct with 6:24 pm departure repeat);
 * - Flags 6-vs-9 discrepancies as `clerk_size_review_required` (never trimming 9 to 6 or
 *   double-counting a departed member);
 * - Under Nebraska Rev. Stat. § 79-564, holds a separately listed secretary/treasurer card
 *   (Cambridge 7th secretary card; Crofton separate treasurer) when the other members match the
 *   voting roll and that officer has no voting evidence.
 */
export function reconcileDistrictBoardCount(
  input: DistrictBoardCountInput,
): DistrictBoardCountVerdict {
  const pageByKey = new Map<string, { name: string; role: string | null }>();
  for (const m of input.districtPageMembers) {
    const k = canonicalPersonKey(m.name);
    if (!pageByKey.has(k)) {
      pageByKey.set(k, { name: words(m.name), role: m.role ?? null });
    }
  }

  const minutesKeys = new Set<string>();
  const votedKeys = new Set<string>();
  for (const p of input.filedMinutesParticipants) {
    const k = canonicalPersonKey(p.name);
    minutesKeys.add(k);
    if (p.voted === true || p.attendance === 'present' || p.attendance === 'absent') {
      votedKeys.add(k);
    }
  }

  // Identify separately listed secretary/treasurer cards lacking voting/roll-call evidence.
  const heldNonmemberOfficers: string[] = [];
  const effectiveMembers = new Set<string>();
  for (const [k, info] of pageByKey) {
    const isPossibleNonmember =
      info.role !== null && NE_POSSIBLE_NONMEMBER_OFFICER_RE.test(info.role);
    if (isPossibleNonmember && !votedKeys.has(k) && minutesKeys.size > 0) {
      heldNonmemberOfficers.push(info.name);
    } else {
      effectiveMembers.add(k);
    }
  }

  const corroborated = [...effectiveMembers].filter((k) => minutesKeys.has(k)).length;
  const corroboratedVotingCount =
    minutesKeys.size > 0 ? Math.max(corroborated, minutesKeys.size) : effectiveMembers.size;

  if (
    heldNonmemberOfficers.length > 0 &&
    effectiveMembers.size === input.modeledSeats &&
    corroborated === input.modeledSeats
  ) {
    return {
      unitKey: input.unitKey,
      modeledSeats: input.modeledSeats,
      corroboratedVotingCount: corroborated,
      distinctDistrictCardCount: pageByKey.size,
      heldNonmemberOfficers,
      status: 'nonmember_officer_excluded',
      allowSilentTrimToTemplate: false,
      requiresClerkSizeConfirmation: false,
    };
  }

  if (
    corroboratedVotingCount > input.modeledSeats &&
    corroborated === effectiveMembers.size &&
    corroborated === minutesKeys.size
  ) {
    return {
      unitKey: input.unitKey,
      modeledSeats: input.modeledSeats,
      corroboratedVotingCount,
      distinctDistrictCardCount: pageByKey.size,
      heldNonmemberOfficers,
      status: 'clerk_size_review_required',
      allowSilentTrimToTemplate: false,
      requiresClerkSizeConfirmation: true,
    };
  }

  if (corroborated === input.modeledSeats && effectiveMembers.size === input.modeledSeats) {
    return {
      unitKey: input.unitKey,
      modeledSeats: input.modeledSeats,
      corroboratedVotingCount: corroborated,
      distinctDistrictCardCount: pageByKey.size,
      heldNonmemberOfficers,
      status: 'matches_modeled_size',
      allowSilentTrimToTemplate: false,
      requiresClerkSizeConfirmation: false,
    };
  }

  return {
    unitKey: input.unitKey,
    modeledSeats: input.modeledSeats,
    corroboratedVotingCount,
    distinctDistrictCardCount: pageByKey.size,
    heldNonmemberOfficers,
    status: 'partial_or_conflict_hold',
    allowSilentTrimToTemplate: false,
    requiresClerkSizeConfirmation: corroboratedVotingCount !== input.modeledSeats,
  };
}

// --- 4. CR-52 Observation Triage & LaSalle County IL G/H Filing Join ----------------------------

export type SchoolObservationClass =
  | 'direct_html'
  | 'corroborated_with_filed_minutes'
  | 'page_lead_pending_visible'
  | 'disputed_or_stale_hold'
  | 'nonmember_secretary_hold'
  | 'successor_historical_separate';

export type SchoolObservationTriageItem = {
  readonly id: string;
  readonly visibleHtmlConfirmed: boolean;
  readonly corroboratedByFiledMinutes: boolean;
  readonly hasStaleHeader?: boolean;
  readonly hasConflictingLists?: boolean;
  readonly isPossibleNonmemberSecretary?: boolean;
  readonly isSuccessorHistorical?: boolean;
};

export type SchoolObservationTriageSummary = {
  readonly directHtml: number;
  readonly corroborated: number;
  readonly pageLeadsHeld: number;
  readonly disputedOrOldOrSecretaryHeld: number;
  readonly successorHistoricalSeparate: number;
  readonly classified: readonly { readonly id: string; readonly bucket: SchoolObservationClass }[];
};

/**
 * Classifies school observations into CR-52's exact evidence buckets: direct HTML (unconflicted),
 * corroborated (district page + state-filed minutes), page leads pending visible confirmation,
 * disputed/stale/nonmember-secretary holds, and separate successor historical participants.
 */
export function triageSchoolObservations(
  items: readonly SchoolObservationTriageItem[],
): SchoolObservationTriageSummary {
  let directHtml = 0;
  let corroborated = 0;
  let pageLeadsHeld = 0;
  let disputedOrOldOrSecretaryHeld = 0;
  let successorHistoricalSeparate = 0;
  const classified: { readonly id: string; readonly bucket: SchoolObservationClass }[] = [];

  for (const item of items) {
    let bucket: SchoolObservationClass;
    if (item.isSuccessorHistorical === true) {
      bucket = 'successor_historical_separate';
      successorHistoricalSeparate += 1;
    } else if (item.isPossibleNonmemberSecretary === true) {
      bucket = 'nonmember_secretary_hold';
      disputedOrOldOrSecretaryHeld += 1;
    } else if (item.hasStaleHeader === true || item.hasConflictingLists === true) {
      bucket = 'disputed_or_stale_hold';
      disputedOrOldOrSecretaryHeld += 1;
    } else if (item.corroboratedByFiledMinutes) {
      bucket = 'corroborated_with_filed_minutes';
      corroborated += 1;
    } else if (item.visibleHtmlConfirmed) {
      bucket = 'direct_html';
      directHtml += 1;
    } else {
      bucket = 'page_lead_pending_visible';
      pageLeadsHeld += 1;
    }
    classified.push({ id: item.id, bucket });
  }

  return {
    directHtml,
    corroborated,
    pageLeadsHeld,
    disputedOrOldOrSecretaryHeld,
    successorHistoricalSeparate,
    classified,
  };
}

export type LaSalleFilingJoinInput = {
  readonly filingName: string;
  /** District prefix code preserved verbatim (`G` for grade/elementary vs `H` for high school). */
  readonly districtPrefix: 'G' | 'H';
  readonly districtNumber: string;
  readonly term: string;
  readonly township?: string | null;
};

export type LaSalleRosterEntry = {
  readonly name: string;
  readonly districtPrefix: 'G' | 'H';
  readonly districtNumber: string;
};

export type LaSalleFilingJoinResult = {
  readonly filingName: string;
  readonly districtCode: string;
  readonly term: string;
  readonly township: string | null;
  readonly status: 'exact_full_name_match' | 'surname_only_hold' | 'unmatched_candidate';
  readonly matchedRosterName: string | null;
  /** A candidate filing is never treated as a certified roster entry. */
  readonly certifiesRoster: false;
};

/**
 * Joins LaSalle County IL school filings (`G230`, `H280`, etc.) to district rosters strictly by
 * preserving the `G` vs `H` prefix, district number, term, and township, requiring a full
 * normalized personal name match and holding surname-only filings.
 */
export function joinLaSalleFilingToRoster(
  filings: readonly LaSalleFilingJoinInput[],
  roster: readonly LaSalleRosterEntry[],
): readonly LaSalleFilingJoinResult[] {
  const rosterIndex = new Map<string, string>();
  for (const r of roster) {
    const h = holderName(words(r.name));
    if (h?.first && h.last) {
      const nk = nameKey(h.first, h.last);
      if (nk !== null) {
        rosterIndex.set(`${r.districtPrefix}${r.districtNumber}|${nk}`, h.full);
      }
    }
  }

  return filings.map((f) => {
    const districtCode = `${f.districtPrefix}${f.districtNumber}`;
    const cleaned = words(f.filingName);
    const tokens = cleaned.split(/\s+/u).filter(Boolean);
    if (tokens.length < 2) {
      return {
        filingName: cleaned,
        districtCode,
        term: f.term,
        township: f.township ?? null,
        status: 'surname_only_hold',
        matchedRosterName: null,
        certifiesRoster: false,
      };
    }
    const h = holderName(cleaned);
    const nk = h?.first && h.last ? nameKey(h.first, h.last) : null;
    const matched = nk !== null ? (rosterIndex.get(`${districtCode}|${nk}`) ?? null) : null;
    return {
      filingName: cleaned,
      districtCode,
      term: f.term,
      township: f.township ?? null,
      status: matched !== null ? 'exact_full_name_match' : 'unmatched_candidate',
      matchedRosterName: matched,
      certifiesRoster: false,
    };
  });
}
