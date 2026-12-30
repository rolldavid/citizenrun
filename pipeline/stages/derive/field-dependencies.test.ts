import { describe, expect, it } from 'vitest';
import {
  CHANGE_DEPENDENCY_RULES,
  CHANGE_EVENT_KINDS,
  FIELD_RULE_BY_NAME,
  OFFICE_WATCH_FIELDS,
  OFFICE_WATCH_FIELD_POLICIES,
  RESULT_VOTE_STATES,
  acceptedChangeFingerprint,
  applyAcceptedChangeReplaySafe,
  classifyResultVoteState,
  evaluateChangeGuards,
  planFieldPropagation,
} from './field-dependencies.ts';
import type { AcceptedChangeLedger, ObservedChangeEvent } from './field-dependencies.ts';

const OBSERVED_AT = '2026-12-29T12:00:00.000Z';
const SOURCE_URL = 'https://meadowbrook.example.invalid/official/notice';

describe('18-field catalog and 7 change-event dependency rules', () => {
  it('encodes all 18 tracked office fields with complete policy rules', () => {
    expect(OFFICE_WATCH_FIELDS).toHaveLength(18);
    expect(OFFICE_WATCH_FIELD_POLICIES).toHaveLength(18);
    for (const field of OFFICE_WATCH_FIELDS) {
      const rule = FIELD_RULE_BY_NAME[field];
      expect(rule.field).toBe(field);
      expect(rule.reader.length).toBeGreaterThan(0);
      expect(rule.first_source_rule.length).toBeGreaterThan(0);
      expect(rule.second_source_rule.length).toBeGreaterThan(0);
      expect(rule.trigger.length).toBeGreaterThan(0);
      expect(rule.review_days).toBeGreaterThan(0);
      expect(rule.reject_rule.length).toBeGreaterThan(0);
    }
  });

  it('encodes all 7 change-event categories covering all 18 fields collectively', () => {
    expect(CHANGE_EVENT_KINDS).toHaveLength(7);
    const covered = new Set<string>();
    for (const kind of CHANGE_EVENT_KINDS) {
      const rule = CHANGE_DEPENDENCY_RULES[kind];
      expect(rule.recheck_fields.length).toBeGreaterThan(0);
      expect(rule.recheck_aspects.length).toBeGreaterThan(0);
      for (const field of rule.recheck_fields) covered.add(field);
    }
    expect(covered.size).toBe(18);
    for (const field of OFFICE_WATCH_FIELDS) {
      expect(covered.has(field)).toBe(true);
    }
  });

  it('charter_map_consolidation_size rechecks structural fields and blocks split transfers or presiding double-counting', () => {
    const cleanEvent: ObservedChangeEvent = {
      event_kind: 'charter_map_consolidation_size',
      office_key: 'zz-meadowbrook-council-ward-1',
      successor_office_keys: ['zz-meadowbrook-council-ward-1a', 'zz-meadowbrook-council-ward-1b'],
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'charter_map_consolidation_size',
        data: {
          is_split: true,
          transfers_officeholders_to_split_children: false,
          transfers_candidates_to_split_children: false,
          counts_presiding_role_as_elected_office: false,
        },
      },
    };
    const cleanPlan = planFieldPropagation(cleanEvent);
    expect(cleanPlan.disposition).toBe('accept');
    expect(cleanPlan.recheck_fields).toEqual([
      'office_exists',
      'map',
      'term_and_next_election',
      'powers',
      'eligibility',
    ]);
    expect(cleanPlan.unaffected_fields).toContain('holder');
    expect(cleanPlan.unaffected_fields).toContain('photo');
    expect(cleanPlan.recheck_aspects).toEqual([
      'existence',
      'elective_method',
      'district_geometry',
      'electorate',
      'term',
      'powers',
      'seats',
      'eligibility',
    ]);
    expect(cleanPlan.target_office_keys).toEqual([
      'zz-meadowbrook-council-ward-1',
      'zz-meadowbrook-council-ward-1a',
      'zz-meadowbrook-council-ward-1b',
    ]);

    const unsafePlan = planFieldPropagation({
      ...cleanEvent,
      payload: {
        kind: 'charter_map_consolidation_size',
        data: {
          is_split: true,
          transfers_officeholders_to_split_children: true,
          transfers_candidates_to_split_children: true,
          counts_presiding_role_as_elected_office: true,
        },
      },
    });
    expect(unsafePlan.disposition).toBe('hold');
    expect(unsafePlan.violations.map((v) => v.code)).toEqual([
      'transfer_holder_across_split',
      'transfer_candidate_across_split',
      'presiding_role_as_second_office',
    ]);
  });

  it('holder_start_or_leave rechecks holder domains and blocks predecessor carry-over or unverified party selection', () => {
    const cleanPlan = planFieldPropagation({
      event_kind: 'holder_start_or_leave',
      office_key: 'zz-meadowbrook-mayor',
      prior_office_keys: ['zz-meadowbrook-council-seat-2'],
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'holder_start_or_leave',
        data: {
          copies_predecessor_photo: false,
          copies_predecessor_personal_links: false,
          copies_predecessor_committee_membership: false,
          updates_party_selection: true,
          has_independent_party_selection_evidence: true,
        },
      },
    });
    expect(cleanPlan.disposition).toBe('accept');
    expect(cleanPlan.recheck_fields).toEqual([
      'holder',
      'office_contact',
      'photo',
      'party_or_nonpartisan',
      'committees',
    ]);
    expect(cleanPlan.target_office_keys).toEqual([
      'zz-meadowbrook-council-seat-2',
      'zz-meadowbrook-mayor',
    ]);

    const unsafePlan = planFieldPropagation({
      event_kind: 'holder_start_or_leave',
      office_key: 'zz-meadowbrook-mayor',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'holder_start_or_leave',
        data: {
          copies_predecessor_photo: true,
          copies_predecessor_personal_links: true,
          copies_predecessor_committee_membership: true,
          updates_party_selection: true,
          has_independent_party_selection_evidence: false,
        },
      },
    });
    expect(unsafePlan.disposition).toBe('hold');
    expect(unsafePlan.violations.map((v) => v.code)).toEqual([
      'copy_predecessor_photo',
      'copy_predecessor_personal_links',
      'copy_predecessor_committee_membership',
      'unverified_party_selection',
    ]);
  });

  it('filing_guide_or_candidate keeps campaign registration distinct from ballot access and never closes write-ins early', () => {
    const cleanPlan = planFieldPropagation({
      event_kind: 'filing_guide_or_candidate',
      office_key: 'zz-cedar-county-clerk',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'filing_guide_or_candidate',
        data: {
          treats_campaign_registration_as_ballot_access: false,
          closes_write_in_window_on_regular_filing_end: false,
        },
      },
    });
    expect(cleanPlan.disposition).toBe('accept');
    expect(cleanPlan.recheck_fields).toEqual(['candidates', 'how_to_run', 'eligibility']);
    expect(cleanPlan.recheck_aspects).toEqual([
      'candidates',
      'qualifying_paths',
      'forms',
      'fees',
      'signature_rules',
      'filing_authority',
      'eligibility',
      'filing_location',
    ]);

    const unsafeViolations = evaluateChangeGuards({
      event_kind: 'filing_guide_or_candidate',
      office_key: 'zz-cedar-county-clerk',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'filing_guide_or_candidate',
        data: {
          treats_campaign_registration_as_ballot_access: true,
          closes_write_in_window_on_regular_filing_end: true,
        },
      },
    });
    expect(unsafeViolations.map((v) => v.code)).toEqual([
      'campaign_registration_as_ballot_access',
      'close_write_ins_on_regular_filing_end',
    ]);
  });

  it('certification_recount_runoff_cancellation keeps vote states distinct and blocks aggregate write-in ranking or runoff seating', () => {
    expect(RESULT_VOTE_STATES).toEqual([
      'counted',
      'zero_votes',
      'no_vote',
      'missing_totals',
      'unopposed',
    ]);
    expect(
      classifyResultVoteState({
        election_cancelled_or_no_vote: true,
        contested: false,
        total_votes: null,
        has_reported_zero_tally: false,
      }),
    ).toBe('no_vote');
    expect(
      classifyResultVoteState({
        election_cancelled_or_no_vote: false,
        contested: true,
        total_votes: 0,
        has_reported_zero_tally: true,
      }),
    ).toBe('zero_votes');
    expect(
      classifyResultVoteState({
        election_cancelled_or_no_vote: false,
        contested: true,
        total_votes: 0,
        has_reported_zero_tally: false,
      }),
    ).toBe('missing_totals');
    expect(
      classifyResultVoteState({
        election_cancelled_or_no_vote: false,
        contested: false,
        total_votes: null,
        has_reported_zero_tally: false,
      }),
    ).toBe('unopposed');
    expect(
      classifyResultVoteState({
        election_cancelled_or_no_vote: false,
        contested: true,
        total_votes: 842,
        has_reported_zero_tally: false,
      }),
    ).toBe('counted');

    const unsafePlan = planFieldPropagation({
      event_kind: 'certification_recount_runoff_cancellation',
      office_key: 'zz-meadowbrook-assessor',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'certification_recount_runoff_cancellation',
        data: {
          observed_vote_state: 'no_vote',
          stored_vote_state: 'zero_votes',
          ranks_aggregate_write_ins_as_person: true,
          seats_runoff_qualifier: true,
        },
      },
    });
    expect(unsafePlan.disposition).toBe('hold');
    expect(unsafePlan.recheck_fields).toEqual([
      'last_result',
      'term_and_next_election',
      'candidates',
    ]);
    expect(unsafePlan.violations.map((v) => v.code)).toEqual([
      'conflated_vote_state',
      'aggregate_write_ins_as_person',
      'seat_runoff_qualifier',
    ]);
  });

  it('budget_or_salary_action rechecks pay only and blocks employee payroll or annual-as-stipend errors', () => {
    const cleanPlan = planFieldPropagation({
      event_kind: 'budget_or_salary_action',
      office_key: 'zz-meadowbrook-treasurer',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'budget_or_salary_action',
        data: {
          uses_employee_or_department_payroll: false,
          repeats_annual_salary_as_meeting_stipend: false,
        },
      },
    });
    expect(cleanPlan.disposition).toBe('accept');
    expect(cleanPlan.recheck_fields).toEqual(['pay']);
    expect(cleanPlan.unaffected_fields).toHaveLength(17);

    const unsafePlan = planFieldPropagation({
      event_kind: 'budget_or_salary_action',
      office_key: 'zz-meadowbrook-treasurer',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'budget_or_salary_action',
        data: {
          uses_employee_or_department_payroll: true,
          repeats_annual_salary_as_meeting_stipend: true,
        },
      },
    });
    expect(unsafePlan.disposition).toBe('hold');
    expect(unsafePlan.violations.map((v) => v.code)).toEqual([
      'employee_pay_as_office_salary',
      'annual_amount_as_meeting_stipend',
    ]);
  });

  it('meeting_appointment_minutes_journal blocks inferring votes from attendance, silence, or aggregates', () => {
    const rollCallPlan = planFieldPropagation({
      event_kind: 'meeting_appointment_minutes_journal',
      office_key: 'zz-meadowbrook-council-seat-1',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'meeting_appointment_minutes_journal',
        data: { vote_evidence_basis: 'individual_roll_call' },
      },
    });
    expect(rollCallPlan.disposition).toBe('accept');
    expect(rollCallPlan.recheck_fields).toEqual(['meetings', 'committees', 'votes', 'powers']);

    for (const [basis, expectedCode] of [
      ['attendance', 'vote_inferred_from_attendance'],
      ['silence', 'vote_inferred_from_silence'],
      ['aggregate_result', 'vote_inferred_from_aggregate_result'],
    ] as const) {
      const plan = planFieldPropagation({
        event_kind: 'meeting_appointment_minutes_journal',
        office_key: 'zz-meadowbrook-council-seat-1',
        observed_at: OBSERVED_AT,
        source_url: SOURCE_URL,
        payload: {
          kind: 'meeting_appointment_minutes_journal',
          data: { vote_evidence_basis: basis },
        },
      });
      expect(plan.disposition).toBe('hold');
      expect(plan.violations.map((v) => v.code)).toEqual([expectedCode]);
    }
  });

  it('financial_report_disclosure_amendment enforces NC exclusion, distinct year/cycle, amendment dedupe, and authorized committees', () => {
    const cleanPlan = planFieldPropagation({
      event_kind: 'financial_report_disclosure_amendment',
      office_key: 'zz-cedar-county-sheriff',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'financial_report_disclosure_amendment',
        data: {
          state: 'ZZ',
          election_year: 2026,
          file_cycle: 2025,
          collapses_election_year_into_file_cycle: false,
          amendment_id: 'amd-2026-q4-r2',
          existing_amendment_ids: ['amd-2026-q4-r1'],
          committee_id: 'comm-morgan-avery-2026',
          authorized_committee_ids: ['comm-morgan-avery-2026'],
          infers_party_from_finance: false,
        },
      },
    });
    expect(cleanPlan.disposition).toBe('accept');
    expect(cleanPlan.recheck_fields).toEqual(['campaign_money', 'finance_disclosure']);

    const unsafePlan = planFieldPropagation({
      event_kind: 'financial_report_disclosure_amendment',
      office_key: 'nc-sample-mayor',
      observed_at: OBSERVED_AT,
      source_url: SOURCE_URL,
      payload: {
        kind: 'financial_report_disclosure_amendment',
        data: {
          state: 'NC',
          election_year: 2026,
          file_cycle: 2025,
          collapses_election_year_into_file_cycle: true,
          amendment_id: 'amd-2026-q4-r1',
          existing_amendment_ids: ['amd-2026-q4-r1'],
          committee_id: 'comm-other-pac',
          authorized_committee_ids: ['comm-morgan-avery-2026'],
          infers_party_from_finance: true,
        },
      },
    });
    expect(unsafePlan.disposition).toBe('hold');
    expect(unsafePlan.violations.map((v) => v.code)).toEqual([
      'nc_campaign_money_excluded',
      'election_year_conflated_with_file_cycle',
      'duplicate_amendment',
      'other_committee_totals',
      'unsupported_party_inference',
    ]);
  });
});

describe('idempotent replay and activity emission', () => {
  it('emits activity once after readable and never duplicates activity or advances observation time on replay', () => {
    const emptyLedger: AcceptedChangeLedger = new Map();
    const baseCandidate = {
      office_key: 'zz-meadowbrook-mayor',
      event_kind: 'holder_start_or_leave' as const,
      field: 'holder' as const,
      fact_digest: 'sha256-holder-morgan-avery-2026',
      source_key: 'zz-meadowbrook-roster-2026-12-28',
      observed_at: '2026-12-28T10:00:00.000Z',
      processed_at: '2026-12-28T10:05:00.000Z',
      readable_in_edition: true,
    };

    const first = applyAcceptedChangeReplaySafe(emptyLedger, baseCandidate);
    expect(first.status).toBe('accepted');
    expect(first.activity_events).toHaveLength(1);
    expect(first.activity_events[0]?.observed_at).toBe('2026-12-28T10:00:00.000Z');
    expect(first.effective_observed_at).toBe('2026-12-28T10:00:00.000Z');
    expect(first.observation_time_advanced).toBe(false);

    // Replay the exact same accepted change one day later with newer timestamps.
    const replay = applyAcceptedChangeReplaySafe(first.next_ledger, {
      ...baseCandidate,
      observed_at: '2026-12-29T18:00:00.000Z',
      processed_at: '2026-12-29T18:01:00.000Z',
    });
    expect(replay.status).toBe('replayed');
    expect(replay.fingerprint).toBe(acceptedChangeFingerprint(baseCandidate));
    expect(replay.activity_events).toEqual([]);
    expect(replay.observation_time_advanced).toBe(false);
    expect(replay.effective_observed_at).toBe('2026-12-28T10:00:00.000Z');
    expect(replay.record?.first_observed_at).toBe('2026-12-28T10:00:00.000Z');
    expect(replay.record?.last_processed_at).toBe('2026-12-29T18:01:00.000Z');
  });

  it('defers activity until the fact is readable in the loaded edition, then emits once', () => {
    const candidate = {
      office_key: 'zz-meadowbrook-treasurer',
      event_kind: 'budget_or_salary_action' as const,
      field: 'pay' as const,
      fact_digest: 'sha256-pay-2027-fy',
      source_key: 'zz-meadowbrook-budget-2027',
      observed_at: '2026-12-28T09:00:00.000Z',
      processed_at: '2026-12-28T09:10:00.000Z',
      readable_in_edition: false,
    };

    const acceptedUnreadable = applyAcceptedChangeReplaySafe(new Map(), candidate);
    expect(acceptedUnreadable.status).toBe('accepted');
    expect(acceptedUnreadable.activity_events).toEqual([]);
    expect(acceptedUnreadable.record?.activity_event_id).toBeNull();

    const onceReadable = applyAcceptedChangeReplaySafe(acceptedUnreadable.next_ledger, {
      ...candidate,
      observed_at: '2026-12-29T09:00:00.000Z',
      processed_at: '2026-12-29T09:05:00.000Z',
      readable_in_edition: true,
    });
    expect(onceReadable.status).toBe('replayed');
    expect(onceReadable.activity_events).toHaveLength(1);
    expect(onceReadable.activity_events[0]?.observed_at).toBe('2026-12-28T09:00:00.000Z');
    expect(onceReadable.effective_observed_at).toBe('2026-12-28T09:00:00.000Z');

    const secondReplay = applyAcceptedChangeReplaySafe(onceReadable.next_ledger, {
      ...candidate,
      observed_at: '2026-12-30T09:00:00.000Z',
      processed_at: '2026-12-30T09:05:00.000Z',
      readable_in_edition: true,
    });
    expect(secondReplay.activity_events).toEqual([]);
    expect(secondReplay.effective_observed_at).toBe('2026-12-28T09:00:00.000Z');
  });

  it('refuses held candidates with guard violations without mutating the ledger or emitting activity', () => {
    const ledger: AcceptedChangeLedger = new Map();
    const held = applyAcceptedChangeReplaySafe(ledger, {
      office_key: 'zz-meadowbrook-mayor',
      event_kind: 'holder_start_or_leave',
      field: 'photo',
      fact_digest: 'sha256-copied-photo',
      source_key: 'zz-meadowbrook-photo',
      observed_at: OBSERVED_AT,
      processed_at: OBSERVED_AT,
      readable_in_edition: true,
      violations: [
        {
          code: 'copy_predecessor_photo',
          field: 'photo',
          message: 'Cannot copy a predecessor photo to a successor.',
        },
      ],
    });
    expect(held.status).toBe('held');
    expect(held.activity_events).toEqual([]);
    expect(held.next_ledger.size).toBe(0);
    expect(held.record).toBeNull();
  });
});
