// Dependency propagation and guard rules for the 18 tracked office fields.
// Maps each observed change event to the minimal set of fields it can invalidate,
// blocks unsafe cross-field or cross-entity mutations, and ensures idempotent replay
// without duplicating activity events or advancing observation timestamps.
import { createHash } from 'node:crypto';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  OFFICE_WATCH_FIELDS,
  OFFICE_WATCH_FIELD_POLICIES,
  OfficeWatchFieldNameSchema,
} from './office-watch.ts';
import type { OfficeWatchFieldName, OfficeWatchFieldPolicy } from './office-watch.ts';

export { OFFICE_WATCH_FIELDS, OFFICE_WATCH_FIELD_POLICIES, OfficeWatchFieldNameSchema };
export type { OfficeWatchFieldName, OfficeWatchFieldPolicy };

/** Canonical lookup of all 18 office field rules by field name. */
export const FIELD_RULE_BY_NAME: Readonly<Record<OfficeWatchFieldName, OfficeWatchFieldPolicy>> =
  Object.freeze(
    Object.fromEntries(
      OFFICE_WATCH_FIELD_POLICIES.map((policy) => [policy.field, policy]),
    ) as Record<OfficeWatchFieldName, OfficeWatchFieldPolicy>,
  );

/** The seven observed change-event categories that drive selective field rechecks. */
export const CHANGE_EVENT_KINDS = [
  'charter_map_consolidation_size',
  'holder_start_or_leave',
  'filing_guide_or_candidate',
  'certification_recount_runoff_cancellation',
  'budget_or_salary_action',
  'meeting_appointment_minutes_journal',
  'financial_report_disclosure_amendment',
] as const;

export const ChangeEventKindSchema = z.enum(CHANGE_EVENT_KINDS);
export type ChangeEventKind = z.infer<typeof ChangeEventKindSchema>;

/** Distinct vote-state categories that must never be collapsed into one another. */
export const RESULT_VOTE_STATES = [
  'counted',
  'zero_votes',
  'no_vote',
  'missing_totals',
  'unopposed',
] as const;

export const ResultVoteStateSchema = z.enum(RESULT_VOTE_STATES);
export type ResultVoteState = z.infer<typeof ResultVoteStateSchema>;

/** Guard violation codes that block unsafe automatic mutations. */
export const GUARD_VIOLATION_CODES = [
  'transfer_holder_across_split',
  'transfer_candidate_across_split',
  'presiding_role_as_second_office',
  'copy_predecessor_photo',
  'copy_predecessor_personal_links',
  'copy_predecessor_committee_membership',
  'unverified_party_selection',
  'campaign_registration_as_ballot_access',
  'close_write_ins_on_regular_filing_end',
  'conflated_vote_state',
  'aggregate_write_ins_as_person',
  'seat_runoff_qualifier',
  'employee_pay_as_office_salary',
  'annual_amount_as_meeting_stipend',
  'vote_inferred_from_attendance',
  'vote_inferred_from_silence',
  'vote_inferred_from_aggregate_result',
  'election_year_conflated_with_file_cycle',
  'duplicate_amendment',
  'other_committee_totals',
  'unsupported_party_inference',
  'nc_campaign_money_excluded',
  'excluded_source',
] as const;

export const GuardViolationCodeSchema = z.enum(GUARD_VIOLATION_CODES);
export type GuardViolationCode = z.infer<typeof GuardViolationCodeSchema>;

export type ChangeDependencyRule = {
  readonly event_kind: ChangeEventKind;
  readonly recheck_fields: readonly OfficeWatchFieldName[];
  readonly recheck_aspects: readonly string[];
  readonly compare_old_and_successor_ids: boolean;
  readonly check_prior_and_new_offices: boolean;
  readonly guarded_failures: readonly GuardViolationCode[];
};

/** Canonical mapping from each of the 7 change events to affected fields and guards. */
export const CHANGE_DEPENDENCY_RULES: Readonly<Record<ChangeEventKind, ChangeDependencyRule>> =
  Object.freeze({
    charter_map_consolidation_size: {
      event_kind: 'charter_map_consolidation_size',
      recheck_fields: ['office_exists', 'map', 'term_and_next_election', 'powers', 'eligibility'],
      recheck_aspects: [
        'existence',
        'elective_method',
        'district_geometry',
        'electorate',
        'term',
        'powers',
        'seats',
        'eligibility',
      ],
      compare_old_and_successor_ids: true,
      check_prior_and_new_offices: false,
      guarded_failures: [
        'transfer_holder_across_split',
        'transfer_candidate_across_split',
        'presiding_role_as_second_office',
      ],
    },
    holder_start_or_leave: {
      event_kind: 'holder_start_or_leave',
      recheck_fields: ['holder', 'office_contact', 'photo', 'party_or_nonpartisan', 'committees'],
      recheck_aspects: [
        'person_office_interval',
        'public_office_contact',
        'licensed_photo',
        'party_or_nonpartisan_status',
        'committee_assignments',
      ],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: true,
      guarded_failures: [
        'copy_predecessor_photo',
        'copy_predecessor_personal_links',
        'copy_predecessor_committee_membership',
        'unverified_party_selection',
      ],
    },
    filing_guide_or_candidate: {
      event_kind: 'filing_guide_or_candidate',
      recheck_fields: ['candidates', 'how_to_run', 'eligibility'],
      recheck_aspects: [
        'candidates',
        'qualifying_paths',
        'forms',
        'fees',
        'signature_rules',
        'filing_authority',
        'eligibility',
        'filing_location',
      ],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: false,
      guarded_failures: [
        'campaign_registration_as_ballot_access',
        'close_write_ins_on_regular_filing_end',
      ],
    },
    certification_recount_runoff_cancellation: {
      event_kind: 'certification_recount_runoff_cancellation',
      recheck_fields: ['last_result', 'term_and_next_election', 'candidates'],
      recheck_aspects: [
        'last_result',
        'contest_and_stage',
        'magnitude',
        'vote_totals',
        'next_action',
      ],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: false,
      guarded_failures: [
        'conflated_vote_state',
        'aggregate_write_ins_as_person',
        'seat_runoff_qualifier',
      ],
    },
    budget_or_salary_action: {
      event_kind: 'budget_or_salary_action',
      recheck_fields: ['pay'],
      recheck_aspects: ['fiscal_period', 'role', 'unit', 'basis', 'effective_date'],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: false,
      guarded_failures: ['employee_pay_as_office_salary', 'annual_amount_as_meeting_stipend'],
    },
    meeting_appointment_minutes_journal: {
      event_kind: 'meeting_appointment_minutes_journal',
      recheck_fields: ['meetings', 'committees', 'votes', 'powers'],
      recheck_aspects: ['meetings', 'committees', 'individual_votes', 'powers'],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: false,
      guarded_failures: [
        'vote_inferred_from_attendance',
        'vote_inferred_from_silence',
        'vote_inferred_from_aggregate_result',
      ],
    },
    financial_report_disclosure_amendment: {
      event_kind: 'financial_report_disclosure_amendment',
      recheck_fields: ['campaign_money', 'finance_disclosure'],
      recheck_aspects: [
        'authorized_committee_links',
        'candidate_links',
        'period',
        'amendment_chain',
        'public_totals',
        'disclosure_status',
      ],
      compare_old_and_successor_ids: false,
      check_prior_and_new_offices: false,
      guarded_failures: [
        'election_year_conflated_with_file_cycle',
        'duplicate_amendment',
        'other_committee_totals',
        'unsupported_party_inference',
        'nc_campaign_money_excluded',
        'excluded_source',
      ],
    },
  });

export type GuardViolation = {
  readonly code: GuardViolationCode;
  readonly field: OfficeWatchFieldName;
  readonly message: string;
};

/** Proposed charter/map mutations checked by `charter_map_consolidation_size`. */
export type CharterMapPayload = {
  readonly is_split?: boolean;
  readonly transfers_officeholders_to_split_children?: boolean;
  readonly transfers_candidates_to_split_children?: boolean;
  readonly counts_presiding_role_as_elected_office?: boolean;
};

/** Proposed holder transition mutations checked by `holder_start_or_leave`. */
export type HolderTransitionPayload = {
  readonly copies_predecessor_photo?: boolean;
  readonly copies_predecessor_personal_links?: boolean;
  readonly copies_predecessor_committee_membership?: boolean;
  readonly updates_party_selection?: boolean;
  readonly has_independent_party_selection_evidence?: boolean;
};

/** Proposed filing/candidate mutations checked by `filing_guide_or_candidate`. */
export type FilingGuidePayload = {
  readonly treats_campaign_registration_as_ballot_access?: boolean;
  readonly closes_write_in_window_on_regular_filing_end?: boolean;
};

/** Proposed result/certification mutations checked by `certification_recount_runoff_cancellation`. */
export type CertificationResultPayload = {
  readonly observed_vote_state?: ResultVoteState;
  readonly stored_vote_state?: ResultVoteState;
  readonly ranks_aggregate_write_ins_as_person?: boolean;
  readonly seats_runoff_qualifier?: boolean;
};

/** Proposed compensation mutations checked by `budget_or_salary_action`. */
export type BudgetSalaryPayload = {
  readonly uses_employee_or_department_payroll?: boolean;
  readonly repeats_annual_salary_as_meeting_stipend?: boolean;
};

/** Proposed meeting/vote mutations checked by `meeting_appointment_minutes_journal`. */
export type MeetingMinutesPayload = {
  readonly vote_evidence_basis?:
    | 'individual_roll_call'
    | 'adopted_minutes_individual'
    | 'attendance'
    | 'silence'
    | 'aggregate_result';
};

/** Proposed financial report mutations checked by `financial_report_disclosure_amendment`. */
export type FinancialReportPayload = {
  readonly state?: string;
  readonly source_excluded?: boolean;
  readonly election_year?: number | null;
  readonly file_cycle?: number | null;
  readonly collapses_election_year_into_file_cycle?: boolean;
  readonly amendment_id?: string | null;
  readonly existing_amendment_ids?: readonly string[];
  readonly committee_id?: string | null;
  readonly authorized_committee_ids?: readonly string[];
  readonly infers_party_from_finance?: boolean;
};

export type ChangeEventPayload =
  | { readonly kind: 'charter_map_consolidation_size'; readonly data: CharterMapPayload }
  | { readonly kind: 'holder_start_or_leave'; readonly data: HolderTransitionPayload }
  | { readonly kind: 'filing_guide_or_candidate'; readonly data: FilingGuidePayload }
  | {
      readonly kind: 'certification_recount_runoff_cancellation';
      readonly data: CertificationResultPayload;
    }
  | { readonly kind: 'budget_or_salary_action'; readonly data: BudgetSalaryPayload }
  | {
      readonly kind: 'meeting_appointment_minutes_journal';
      readonly data: MeetingMinutesPayload;
    }
  | {
      readonly kind: 'financial_report_disclosure_amendment';
      readonly data: FinancialReportPayload;
    };

export type ObservedChangeEvent = {
  readonly event_kind: ChangeEventKind;
  readonly office_key: string;
  readonly successor_office_keys?: readonly string[];
  readonly prior_office_keys?: readonly string[];
  readonly observed_at: string;
  readonly source_url: string;
  readonly payload?: ChangeEventPayload;
};

export type FieldPropagationPlan = {
  readonly event_kind: ChangeEventKind;
  readonly target_office_keys: readonly string[];
  readonly recheck_fields: readonly OfficeWatchFieldName[];
  readonly unaffected_fields: readonly OfficeWatchFieldName[];
  readonly recheck_aspects: readonly string[];
  readonly field_policies: readonly OfficeWatchFieldPolicy[];
  readonly violations: readonly GuardViolation[];
  readonly disposition: 'accept' | 'hold';
};

/**
 * Classifies a result's vote state strictly while keeping zero_votes, no_vote,
 * missing_totals, and unopposed distinct from one another and from counted races.
 */
export function classifyResultVoteState(input: {
  readonly election_cancelled_or_no_vote: boolean;
  readonly contested: boolean;
  readonly total_votes: number | null;
  readonly has_reported_zero_tally: boolean;
}): ResultVoteState {
  if (input.election_cancelled_or_no_vote) return 'no_vote';
  if (!input.contested && input.total_votes === null) return 'unopposed';
  if (input.total_votes === null) return 'missing_totals';
  if (input.total_votes === 0) {
    return input.has_reported_zero_tally ? 'zero_votes' : 'missing_totals';
  }
  if (!input.contested) return 'unopposed';
  return 'counted';
}

/**
 * Evaluates domain guard rules against an observed change event payload.
 * Returns every violation that would corrupt accepted data if applied.
 */
export function evaluateChangeGuards(event: ObservedChangeEvent): readonly GuardViolation[] {
  const payload = event.payload;
  if (payload === undefined) return [];
  const violations: GuardViolation[] = [];

  switch (payload.kind) {
    case 'charter_map_consolidation_size': {
      const { data } = payload;
      if (data.is_split && data.transfers_officeholders_to_split_children) {
        violations.push({
          code: 'transfer_holder_across_split',
          field: 'office_exists',
          message: 'Cannot transfer officeholders across a split office boundary.',
        });
      }
      if (data.is_split && data.transfers_candidates_to_split_children) {
        violations.push({
          code: 'transfer_candidate_across_split',
          field: 'office_exists',
          message: 'Cannot transfer candidates across a split office boundary.',
        });
      }
      if (data.counts_presiding_role_as_elected_office) {
        violations.push({
          code: 'presiding_role_as_second_office',
          field: 'office_exists',
          message: 'Cannot count an internal presiding role as a second elected office.',
        });
      }
      break;
    }

    case 'holder_start_or_leave': {
      const { data } = payload;
      if (data.copies_predecessor_photo) {
        violations.push({
          code: 'copy_predecessor_photo',
          field: 'photo',
          message: 'Cannot copy a predecessor photo to a successor.',
        });
      }
      if (data.copies_predecessor_personal_links) {
        violations.push({
          code: 'copy_predecessor_personal_links',
          field: 'office_contact',
          message: 'Cannot copy predecessor personal links to a successor.',
        });
      }
      if (data.copies_predecessor_committee_membership) {
        violations.push({
          code: 'copy_predecessor_committee_membership',
          field: 'committees',
          message: 'Cannot copy predecessor committee memberships to a successor.',
        });
      }
      if (data.updates_party_selection && !data.has_independent_party_selection_evidence) {
        violations.push({
          code: 'unverified_party_selection',
          field: 'party_or_nonpartisan',
          message: 'Party selection updates require independent official evidence.',
        });
      }
      break;
    }

    case 'filing_guide_or_candidate': {
      const { data } = payload;
      if (data.treats_campaign_registration_as_ballot_access) {
        violations.push({
          code: 'campaign_registration_as_ballot_access',
          field: 'candidates',
          message: 'Campaign registration must remain distinct from ballot access.',
        });
      }
      if (data.closes_write_in_window_on_regular_filing_end) {
        violations.push({
          code: 'close_write_ins_on_regular_filing_end',
          field: 'how_to_run',
          message: 'Regular filing close must never close a separate write-in window.',
        });
      }
      break;
    }

    case 'certification_recount_runoff_cancellation': {
      const { data } = payload;
      if (
        data.observed_vote_state !== undefined &&
        data.stored_vote_state !== undefined &&
        data.observed_vote_state !== data.stored_vote_state
      ) {
        violations.push({
          code: 'conflated_vote_state',
          field: 'last_result',
          message: `Cannot collapse vote state ${data.observed_vote_state} into ${data.stored_vote_state}.`,
        });
      }
      if (data.ranks_aggregate_write_ins_as_person) {
        violations.push({
          code: 'aggregate_write_ins_as_person',
          field: 'last_result',
          message: 'Cannot rank an aggregate write-in line as a named person.',
        });
      }
      if (data.seats_runoff_qualifier) {
        violations.push({
          code: 'seat_runoff_qualifier',
          field: 'last_result',
          message: 'Cannot seat a runoff qualifier before the runoff is certified.',
        });
      }
      break;
    }

    case 'budget_or_salary_action': {
      const { data } = payload;
      if (data.uses_employee_or_department_payroll) {
        violations.push({
          code: 'employee_pay_as_office_salary',
          field: 'pay',
          message: 'Employee pay or department payroll cannot stand in for elected office salary.',
        });
      }
      if (data.repeats_annual_salary_as_meeting_stipend) {
        violations.push({
          code: 'annual_amount_as_meeting_stipend',
          field: 'pay',
          message: 'Cannot repeat an annual salary amount as a per-meeting stipend.',
        });
      }
      break;
    }

    case 'meeting_appointment_minutes_journal': {
      const { data } = payload;
      if (data.vote_evidence_basis === 'attendance') {
        violations.push({
          code: 'vote_inferred_from_attendance',
          field: 'votes',
          message: 'Cannot infer an individual vote from meeting attendance.',
        });
      } else if (data.vote_evidence_basis === 'silence') {
        violations.push({
          code: 'vote_inferred_from_silence',
          field: 'votes',
          message: 'Cannot infer an individual vote from silence.',
        });
      } else if (data.vote_evidence_basis === 'aggregate_result') {
        violations.push({
          code: 'vote_inferred_from_aggregate_result',
          field: 'votes',
          message: 'Cannot infer an individual vote from an aggregate tally.',
        });
      }
      break;
    }

    case 'financial_report_disclosure_amendment': {
      const { data } = payload;
      if (data.state?.toUpperCase() === 'NC') {
        violations.push({
          code: 'nc_campaign_money_excluded',
          field: 'campaign_money',
          message: 'North Carolina campaign-money sources are excluded from ingestion.',
        });
      } else if (data.source_excluded) {
        violations.push({
          code: 'excluded_source',
          field: 'campaign_money',
          message: 'Source is excluded by source policy.',
        });
      }
      if (
        data.collapses_election_year_into_file_cycle ||
        (data.election_year !== undefined &&
          data.election_year !== null &&
          data.file_cycle !== undefined &&
          data.file_cycle !== null &&
          data.collapses_election_year_into_file_cycle === true)
      ) {
        violations.push({
          code: 'election_year_conflated_with_file_cycle',
          field: 'campaign_money',
          message: 'Election year must remain distinct from campaign finance filing cycle.',
        });
      }
      if (
        data.amendment_id !== undefined &&
        data.amendment_id !== null &&
        (data.existing_amendment_ids ?? []).includes(data.amendment_id)
      ) {
        violations.push({
          code: 'duplicate_amendment',
          field: 'campaign_money',
          message: 'Duplicate financial report amendment rejected.',
        });
      }
      if (
        data.committee_id !== undefined &&
        data.committee_id !== null &&
        data.authorized_committee_ids !== undefined &&
        !data.authorized_committee_ids.includes(data.committee_id)
      ) {
        violations.push({
          code: 'other_committee_totals',
          field: 'campaign_money',
          message: 'Totals from an unauthorized or different committee cannot be attached.',
        });
      }
      if (data.infers_party_from_finance) {
        violations.push({
          code: 'unsupported_party_inference',
          field: 'party_or_nonpartisan',
          message: 'Cannot infer candidate or holder party from campaign finance records.',
        });
      }
      break;
    }
  }

  return violations;
}

/**
 * Computes the minimal field recheck plan for an observed change event.
 * Keeps unaffected fields untouched and puts the event on hold if any guard fails.
 */
export function planFieldPropagation(event: ObservedChangeEvent): FieldPropagationPlan {
  const rule = CHANGE_DEPENDENCY_RULES[event.event_kind];
  const recheckSet = new Set<OfficeWatchFieldName>(rule.recheck_fields);
  const unaffectedFields = OFFICE_WATCH_FIELDS.filter((field) => !recheckSet.has(field));

  const targetKeys = new Set<string>([event.office_key]);
  if (rule.compare_old_and_successor_ids) {
    for (const successor of event.successor_office_keys ?? []) targetKeys.add(successor);
  }
  if (rule.check_prior_and_new_offices) {
    for (const prior of event.prior_office_keys ?? []) targetKeys.add(prior);
    for (const successor of event.successor_office_keys ?? []) targetKeys.add(successor);
  }

  const violations = evaluateChangeGuards(event);
  return {
    event_kind: event.event_kind,
    target_office_keys: [...targetKeys].sort(),
    recheck_fields: [...rule.recheck_fields],
    unaffected_fields: unaffectedFields,
    recheck_aspects: [...rule.recheck_aspects],
    field_policies: rule.recheck_fields.map((field) => FIELD_RULE_BY_NAME[field]),
    violations,
    disposition: violations.length === 0 ? 'accept' : 'hold',
  };
}

export const AcceptedChangeRecordSchema = z.strictObject({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  office_key: z.string().min(1).max(300),
  event_kind: ChangeEventKindSchema,
  field: OfficeWatchFieldNameSchema,
  fact_digest: z.string().min(1).max(128),
  source_key: z.string().min(1).max(600),
  first_observed_at: IsoInstantSchema,
  last_processed_at: IsoInstantSchema,
  readable_in_edition: z.boolean(),
  activity_event_id: z.string().min(1).max(128).nullable(),
  activity_emitted_at: IsoInstantSchema.nullable(),
  observed_day: IsoDateSchema,
});
export type AcceptedChangeRecord = z.infer<typeof AcceptedChangeRecordSchema>;

export type ActivityEvent = {
  readonly event_id: string;
  readonly fingerprint: string;
  readonly office_key: string;
  readonly event_kind: ChangeEventKind;
  readonly field: OfficeWatchFieldName;
  readonly observed_at: string;
  readonly emitted_at: string;
};

export type AcceptedChangeCandidate = {
  readonly office_key: string;
  readonly event_kind: ChangeEventKind;
  readonly field: OfficeWatchFieldName;
  readonly fact_digest: string;
  readonly source_key: string;
  readonly observed_at: string;
  readonly processed_at: string;
  readonly readable_in_edition: boolean;
  readonly violations?: readonly GuardViolation[];
};

export type AcceptedChangeLedger = ReadonlyMap<string, AcceptedChangeRecord>;

export type ReplayReconciliationResult = {
  readonly status: 'accepted' | 'replayed' | 'held';
  readonly fingerprint: string;
  readonly next_ledger: AcceptedChangeLedger;
  readonly activity_events: readonly ActivityEvent[];
  readonly observation_time_advanced: boolean;
  readonly effective_observed_at: string | null;
  readonly record: AcceptedChangeRecord | null;
};

/** Deterministic fingerprint of an accepted fact independent of replay or processing timestamps. */
export function acceptedChangeFingerprint(
  input: Pick<
    AcceptedChangeCandidate,
    'office_key' | 'event_kind' | 'field' | 'fact_digest' | 'source_key'
  >,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.office_key,
        input.event_kind,
        input.field,
        input.fact_digest,
        input.source_key,
      ]),
    )
    .digest('hex');
}

/**
 * Reconciles an accepted field change against the ledger with idempotent replay semantics:
 * - Held candidates (with guard violations) never mutate the ledger or emit activity.
 * - Activity is emitted at most once, and only once the fact is readable in the loaded edition.
 * - Replaying an already-accepted change produces zero duplicate activity events and never
 *   advances `first_observed_at` (only `last_processed_at` reflects replay execution).
 */
export function applyAcceptedChangeReplaySafe(
  ledger: AcceptedChangeLedger,
  candidate: AcceptedChangeCandidate,
): ReplayReconciliationResult {
  const fingerprint = acceptedChangeFingerprint(candidate);
  if ((candidate.violations?.length ?? 0) > 0) {
    return {
      status: 'held',
      fingerprint,
      next_ledger: ledger,
      activity_events: [],
      observation_time_advanced: false,
      effective_observed_at: ledger.get(fingerprint)?.first_observed_at ?? null,
      record: ledger.get(fingerprint) ?? null,
    };
  }

  const existing = ledger.get(fingerprint);
  const next = new Map(ledger);

  if (existing !== undefined) {
    // Replay: never advance first_observed_at; emit activity only if previously deferred pending readability.
    const shouldEmitNow = existing.activity_event_id === null && candidate.readable_in_edition;
    const eventId = shouldEmitNow ? `act_${fingerprint.slice(0, 24)}` : existing.activity_event_id;
    const emittedAt = shouldEmitNow ? candidate.processed_at : existing.activity_emitted_at;
    const updated: AcceptedChangeRecord = {
      ...existing,
      last_processed_at: candidate.processed_at,
      readable_in_edition: existing.readable_in_edition || candidate.readable_in_edition,
      activity_event_id: eventId,
      activity_emitted_at: emittedAt,
    };
    next.set(fingerprint, updated);
    const activityEvents: ActivityEvent[] =
      shouldEmitNow && eventId !== null && emittedAt !== null
        ? [
            {
              event_id: eventId,
              fingerprint,
              office_key: existing.office_key,
              event_kind: existing.event_kind,
              field: existing.field,
              observed_at: existing.first_observed_at,
              emitted_at: emittedAt,
            },
          ]
        : [];
    return {
      status: 'replayed',
      fingerprint,
      next_ledger: next,
      activity_events: activityEvents,
      observation_time_advanced: false,
      effective_observed_at: existing.first_observed_at,
      record: updated,
    };
  }

  const eventId = candidate.readable_in_edition ? `act_${fingerprint.slice(0, 24)}` : null;
  const emittedAt = candidate.readable_in_edition ? candidate.processed_at : null;
  const created: AcceptedChangeRecord = AcceptedChangeRecordSchema.parse({
    fingerprint,
    office_key: candidate.office_key,
    event_kind: candidate.event_kind,
    field: candidate.field,
    fact_digest: candidate.fact_digest,
    source_key: candidate.source_key,
    first_observed_at: candidate.observed_at,
    last_processed_at: candidate.processed_at,
    readable_in_edition: candidate.readable_in_edition,
    activity_event_id: eventId,
    activity_emitted_at: emittedAt,
    observed_day: candidate.observed_at.slice(0, 10),
  });
  next.set(fingerprint, created);
  const activityEvents: ActivityEvent[] =
    eventId !== null && emittedAt !== null
      ? [
          {
            event_id: eventId,
            fingerprint,
            office_key: created.office_key,
            event_kind: created.event_kind,
            field: created.field,
            observed_at: created.first_observed_at,
            emitted_at: emittedAt,
          },
        ]
      : [];
  return {
    status: 'accepted',
    fingerprint,
    next_ledger: next,
    activity_events: activityEvents,
    observation_time_advanced: false,
    effective_observed_at: created.first_observed_at,
    record: created,
  };
}
