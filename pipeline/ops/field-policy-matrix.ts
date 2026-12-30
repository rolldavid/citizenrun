// Canonical policy registry for all 18 office data fields.
// Standalone, schema-validated registry specifying trigger cadence, event triggers, required
// evidence kinds, freshness policy, and readback tables for every canonical office field.
import { FRESHNESS_FAMILIES } from '@citizenrun/shared';
import { z } from 'zod';

/** All 18 canonical office data fields governed by the completeness policy gate. */
export const CANONICAL_OFFICE_FIELDS = [
  'office_exists',
  'holder',
  'party_or_nonpartisan',
  'term_and_next_election',
  'candidates',
  'last_result',
  'office_contact',
  'pay',
  'powers',
  'how_to_run',
  'votes',
  'campaign_money',
  'map',
  'photo',
  'committees',
  'meetings',
  'eligibility',
  'finance_disclosure',
] as const;

export type CanonicalOfficeField = (typeof CANONICAL_OFFICE_FIELDS)[number];

/** Normalized event triggers that force immediate re-evaluation outside routine cadence. */
export const FIELD_EVENT_TRIGGERS = [
  'census_or_boundary_update',
  'charter_or_statute_change',
  'vacancy_or_resignation',
  'appointment_or_oath',
  'election_order_or_cancellation',
  'filing_window_open_or_deadline',
  'candidate_list_or_notice_change',
  'results_or_canvass_release',
  'certification_recount_or_amendment',
  'holder_or_domain_change',
  'budget_or_pay_resolution',
  'session_vote_or_bill_amendment',
  'campaign_finance_deadline_or_amendment',
  'redistricting_or_annexation_order',
  'media_rights_or_source_withdrawal',
  'committee_organization_or_assignment',
  'agenda_minutes_or_executive_order',
  'ethics_or_disclosure_publication',
] as const;

export type FieldEventTrigger = (typeof FIELD_EVENT_TRIGGERS)[number];

export const ROUTINE_CADENCES = [
  'every_2h_in_session',
  'hourly_in_window',
  'hourly_after_poll_close',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'on_publication',
] as const;

export type RoutineCadence = (typeof ROUTINE_CADENCES)[number];

export const FieldPolicySchema = z.strictObject({
  field: z.enum(CANONICAL_OFFICE_FIELDS),
  triggerCadence: z.strictObject({
    routine: z.enum(ROUTINE_CADENCES),
    evaluation: z.enum(['daily', 'event_driven', 'per_release']),
    workflows: z.array(z.string().regex(/^[a-z0-9-]+\.yml$/u)).min(1),
  }),
  eventTriggers: z.array(z.enum(FIELD_EVENT_TRIGGERS)).min(1),
  requiredEvidenceKind: z.array(z.string().min(1).max(80)).min(1),
  targetFreshness: z.strictObject({
    maxAgeHours: z.number().positive().nullable(),
    inWindowMaxAgeHours: z.number().positive().optional(),
    inSessionMaxAgeHours: z.number().positive().optional(),
    postEventMaxAgeHours: z.number().positive().optional(),
    policySummary: z.string().min(10).max(400),
  }),
  freshnessFamily: z.enum(FRESHNESS_FAMILIES),
  readbackTables: z.array(z.string().min(1).max(60)).min(1),
  guardrails: z.array(z.string().min(1).max(160)).min(1),
});

export type FieldPolicy = z.infer<typeof FieldPolicySchema>;

const RAW_POLICIES: Readonly<Record<CanonicalOfficeField, FieldPolicy>> = {
  office_exists: {
    field: 'office_exists',
    triggerCadence: {
      routine: 'monthly',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-local.yml', 'pipeline-ghost-audit.yml'],
    },
    eventTriggers: [
      'census_or_boundary_update',
      'charter_or_statute_change',
      'election_order_or_cancellation',
    ],
    requiredEvidenceKind: [
      'census_unit_or_roster',
      'charter_or_statute_authority',
      'budget_or_ballot_notice',
    ],
    targetFreshness: {
      maxAgeHours: 720,
      postEventMaxAgeHours: 24,
      policySummary:
        'Reconcile Census, state rosters, charters, budgets, mergers, and dissolutions monthly; check change feeds daily and keep unknown-size bodies visible.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices', 'jurisdictions'],
    guardrails: [
      'version_legal_authority_and_seat_count',
      'keep_unknown_size_bodies_visible',
      'never_delete_office_without_dissolution_evidence',
    ],
  },
  holder: {
    field: 'holder',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: [
        'pipeline-base.yml',
        'pipeline-local.yml',
        'pipeline-crawl-daily.yml',
        'pipeline-crawl-registered.yml',
        'pipeline-crawl.yml',
        'pipeline-results.yml',
      ],
    },
    eventTriggers: [
      'vacancy_or_resignation',
      'appointment_or_oath',
      'certification_recount_or_amendment',
      'agenda_minutes_or_executive_order',
    ],
    requiredEvidenceKind: [
      'official_roster_or_directory',
      'oath_or_service_evidence',
      'appointment_or_resignation_record',
    ],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Evaluate daily; recheck active handovers, vacancies, appointments, and recalls daily or at the next published meeting; require service evidence per seat.',
    },
    freshnessFamily: 'holders',
    readbackTables: ['officeholders', 'people'],
    guardrails: [
      'never_infer_holder_from_vote_total_alone',
      'keep_certified_winner_oath_and_vacancy_distinct',
      'pre_start_roster_cannot_close_post_start_watch',
    ],
  },
  party_or_nonpartisan: {
    field: 'party_or_nonpartisan',
    triggerCadence: {
      routine: 'monthly',
      evaluation: 'event_driven',
      workflows: ['pipeline-base.yml', 'pipeline-filings.yml', 'pipeline-results.yml'],
    },
    eventTriggers: [
      'candidate_list_or_notice_change',
      'vacancy_or_resignation',
      'charter_or_statute_change',
      'certification_recount_or_amendment',
    ],
    requiredEvidenceKind: ['certified_ballot_or_candidate_list', 'official_directory_or_statute'],
    targetFreshness: {
      maxAgeHours: 720,
      inWindowMaxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Re-evaluate on qualification, party switch, vacancy, new candidate list, or law change; recheck monthly and prior to ballot publication.',
    },
    freshnessFamily: 'holders',
    readbackTables: ['offices', 'people', 'candidates'],
    guardrails: ['distinguish_ballot_designation_affiliation_endorsement_nonpartisan_unknown'],
  },
  term_and_next_election: {
    field: 'term_and_next_election',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-bundle.yml', 'pipeline-filings.yml'],
    },
    eventTriggers: [
      'election_order_or_cancellation',
      'vacancy_or_resignation',
      'redistricting_or_annexation_order',
      'charter_or_statute_change',
    ],
    requiredEvidenceKind: ['signed_election_order_or_calendar', 'statute_or_charter_term_rule'],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Recompute daily when relevant and immediately on signed order, cancellation, district change, recall, runoff, or stagger amendment.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices', 'elections'],
    guardrails: [
      'preserve_unexpired_and_regular_terms_separately',
      'flag_seat_reaching_term_end_without_verified_path',
    ],
  },
  candidates: {
    field: 'candidates',
    triggerCadence: {
      routine: 'hourly_in_window',
      evaluation: 'daily',
      workflows: ['pipeline-filings.yml', 'pipeline-snapshots.yml', 'pipeline-crawl-daily.yml'],
    },
    eventTriggers: [
      'filing_window_open_or_deadline',
      'candidate_list_or_notice_change',
      'election_order_or_cancellation',
      'certification_recount_or_amendment',
    ],
    requiredEvidenceKind: [
      'official_filing_list_or_ballot_certification',
      'fec_or_state_committee_lead',
      'dated_notice_or_withdrawal_record',
    ],
    targetFreshness: {
      maxAgeHours: 24,
      inWindowMaxAgeHours: 1,
      postEventMaxAgeHours: 24,
      policySummary:
        'Daily outside open windows, hourly during eligible windows and deadline days, with follow-ups through withdrawal, replacement, certification, and runoff.',
    },
    freshnessFamily: 'registrations',
    readbackTables: ['candidates', 'filings', 'filing_tracks'],
    guardrails: [
      'keep_private_contact_data_out',
      'absence_on_partial_list_never_withdraws_candidate',
      'keep_committee_lead_distinct_from_ballot_status',
    ],
  },
  last_result: {
    field: 'last_result',
    triggerCadence: {
      routine: 'hourly_after_poll_close',
      evaluation: 'per_release',
      workflows: ['pipeline-results.yml', 'pipeline-base.yml'],
    },
    eventTriggers: ['results_or_canvass_release', 'certification_recount_or_amendment'],
    requiredEvidenceKind: ['official_state_or_county_export', 'certified_canvass_document'],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Poll allowed sources only after poll close at authorized intervals; track canvass daily through certification, recount, and amended totals.',
    },
    freshnessFamily: 'results',
    readbackTables: ['results'],
    guardrails: [
      'separate_missing_zero_uncontested_and_no_vote',
      'rebuild_turnout_and_lean_only_with_compatible_denominators',
      'track_certification_per_election_issuer_and_reporting_unit',
    ],
  },
  office_contact: {
    field: 'office_contact',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-crawl-daily.yml', 'pipeline-local.yml'],
    },
    eventTriggers: ['holder_or_domain_change', 'vacancy_or_resignation', 'appointment_or_oath'],
    requiredEvidenceKind: ['official_office_directory', 'verified_domain_health_check'],
    targetFreshness: {
      maxAgeHours: 168,
      postEventMaxAgeHours: 24,
      policySummary:
        'Refresh on holder, body, or domain change; verify office channels monthly and link health weekly while retiring former holders personal campaign links.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices', 'jurisdictions'],
    guardrails: [
      'never_expose_home_contact_details',
      'retire_former_holder_personal_campaign_route',
    ],
  },
  pay: {
    field: 'pay',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-local.yml'],
    },
    eventTriggers: ['budget_or_pay_resolution', 'charter_or_statute_change', 'appointment_or_oath'],
    requiredEvidenceKind: [
      'statute_or_appropriation_schedule',
      'adopted_budget_or_salary_ordinance',
    ],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Recheck on budget adoption, term start, new rate, or benefit resolution; keep period, effective dates, range, per diem, benefits, unpaid, and unknown distinct.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices'],
    guardrails: [
      'separate_period_effective_dates_range_per_diem_benefits_unpaid_unknown',
      'respect_midterm_pay_change_restrictions',
    ],
  },
  powers: {
    field: 'powers',
    triggerCadence: {
      routine: 'weekly',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-crawl-daily.yml', 'pipeline-local.yml'],
    },
    eventTriggers: ['charter_or_statute_change', 'agenda_minutes_or_executive_order'],
    requiredEvidenceKind: ['official_statute_or_charter_text', 'official_law_index'],
    targetFreshness: {
      maxAgeHours: 168,
      postEventMaxAgeHours: 24,
      policySummary:
        'Check official law indexes weekly and trigger regrounding on changed text, preemption, or effective date while keeping duties, voting, and appointing powers distinct.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices'],
    guardrails: ['keep_duties_voting_powers_and_appointing_powers_distinct'],
  },
  how_to_run: {
    field: 'how_to_run',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: [
        'pipeline-base.yml',
        'pipeline-filings.yml',
        'pipeline-crawl.yml',
        'pipeline-bundle.yml',
      ],
    },
    eventTriggers: [
      'filing_window_open_or_deadline',
      'charter_or_statute_change',
      'election_order_or_cancellation',
      'candidate_list_or_notice_change',
    ],
    requiredEvidenceKind: ['official_candidate_guide_or_form', 'filing_authority_deadline_page'],
    targetFreshness: {
      maxAgeHours: 24,
      inWindowMaxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Validate guides, fees, petitions, signatures, authority address, method, and local cutoffs daily in season and reopen immediately on form or rule change.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['filing_tracks', 'offices', 'filings'],
    guardrails: ['detect_form_replacement_at_unchanged_url'],
  },
  votes: {
    field: 'votes',
    triggerCadence: {
      routine: 'every_2h_in_session',
      evaluation: 'daily',
      workflows: ['pipeline-records-daily.yml', 'pipeline-records.yml'],
    },
    eventTriggers: ['session_vote_or_bill_amendment'],
    requiredEvidenceKind: ['official_roll_call_or_journal', 'legislative_bill_record'],
    targetFreshness: {
      maxAgeHours: 168,
      inSessionMaxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Poll Congress every two hours and state/local chambers daily in session; re-read corrections at +1, +7, and +30 days and keep attendance, abstention, and roll-call identity distinct.',
    },
    freshnessFamily: 'votes_state',
    readbackTables: ['votes'],
    guardrails: [
      'separate_attendance_absence_abstention_voice_and_roll_call',
      'recompute_issue_links_on_corrected_votes',
    ],
  },
  campaign_money: {
    field: 'campaign_money',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-results.yml', 'pipeline-money.yml', 'pipeline-base.yml'],
    },
    eventTriggers: ['campaign_finance_deadline_or_amendment', 'filing_window_open_or_deadline'],
    requiredEvidenceKind: [
      'official_fec_or_state_finance_filing',
      'committee_registration_or_alias_map',
    ],
    targetFreshness: {
      maxAgeHours: 24,
      inWindowMaxAgeHours: 6,
      postEventMaxAgeHours: 24,
      policySummary:
        'Check calendars daily and due lists every six hours around report deadlines; track amendments, transfers, expenditures, and lobbying independently.',
    },
    freshnessFamily: 'money',
    readbackTables: ['money', 'officeholders'],
    guardrails: [
      'dedupe_repeated_increments',
      'preserve_donor_privacy_and_prohibited_source_rules',
    ],
  },
  map: {
    field: 'map',
    triggerCadence: {
      routine: 'weekly',
      evaluation: 'event_driven',
      workflows: ['pipeline-base.yml'],
    },
    eventTriggers: ['redistricting_or_annexation_order', 'census_or_boundary_update'],
    requiredEvidenceKind: ['adopted_boundary_geometry', 'district_to_contest_crosswalk'],
    targetFreshness: {
      maxAgeHours: 168,
      postEventMaxAgeHours: 24,
      policySummary:
        'Track adopted plans, annexations, splits, and court orders weekly and immediately on change; support current and next electoral vintages together.',
    },
    freshnessFamily: 'reference',
    readbackTables: ['districts', 'jurisdictions'],
    guardrails: ['support_current_and_next_electoral_vintages_around_effective_date'],
  },
  photo: {
    field: 'photo',
    triggerCadence: {
      routine: 'monthly',
      evaluation: 'event_driven',
      workflows: ['pipeline-base.yml', 'pipeline-local.yml'],
    },
    eventTriggers: [
      'holder_or_domain_change',
      'appointment_or_oath',
      'media_rights_or_source_withdrawal',
    ],
    requiredEvidenceKind: ['rights_and_identity_verified_portrait_source'],
    targetFreshness: {
      maxAgeHours: 720,
      postEventMaxAgeHours: 24,
      policySummary:
        'Recheck eligibility, rights, and identity on holder change or source withdrawal and refresh monthly; keep an empty image when identity or rights are unresolved.',
    },
    freshnessFamily: 'holders',
    readbackTables: ['people'],
    guardrails: [
      'keep_empty_image_when_identity_or_rights_unresolved',
      'people_stage_heartbeat_cannot_falsely_refresh_photo_source',
    ],
  },
  committees: {
    field: 'committees',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-records.yml', 'pipeline-base.yml'],
    },
    eventTriggers: [
      'committee_organization_or_assignment',
      'vacancy_or_resignation',
      'appointment_or_oath',
    ],
    requiredEvidenceKind: ['official_committee_membership_roster'],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Refresh daily against people and records and immediately on organizational votes, appointments, or vacancies; track dates, chair roles, and external IDs.',
    },
    freshnessFamily: 'holders',
    readbackTables: ['people', 'officeholders'],
    guardrails: ['new_holder_never_inherits_prior_committee_assignments_automatically'],
  },
  meetings: {
    field: 'meetings',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-local.yml', 'pipeline-records.yml', 'pipeline-records-daily.yml'],
    },
    eventTriggers: ['agenda_minutes_or_executive_order', 'election_order_or_cancellation'],
    requiredEvidenceKind: ['official_agenda_or_minutes', 'executive_action_record'],
    targetFreshness: {
      maxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Check agendas and urgent cancellations daily; revisit missing minutes after meetings and approval and link actions to the exact body and date.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['meetings', 'offices'],
    guardrails: ['link_actions_to_exact_body_and_action_date'],
  },
  eligibility: {
    field: 'eligibility',
    triggerCadence: {
      routine: 'daily',
      evaluation: 'daily',
      workflows: ['pipeline-base.yml', 'pipeline-filings.yml', 'pipeline-crawl-daily.yml'],
    },
    eventTriggers: [
      'charter_or_statute_change',
      'filing_window_open_or_deadline',
      'election_order_or_cancellation',
    ],
    requiredEvidenceKind: ['statute_or_charter_qualification_rule', 'official_filing_guide'],
    targetFreshness: {
      maxAgeHours: 24,
      inWindowMaxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Recheck amendments, court decisions, every new contest, and daily during open windows; route contradictions to review before applying.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['offices', 'filing_tracks'],
    guardrails: [
      'preserve_residency_age_term_limits_elector_and_district_effective_dates',
      'route_contradictions_to_review_before_applying',
    ],
  },
  finance_disclosure: {
    field: 'finance_disclosure',
    triggerCadence: {
      routine: 'on_publication',
      evaluation: 'daily',
      workflows: ['pipeline-records.yml', 'pipeline-base.yml'],
    },
    eventTriggers: ['ethics_or_disclosure_publication', 'appointment_or_oath'],
    requiredEvidenceKind: [
      'official_ethics_or_financial_disclosure',
      'regulatory_or_recusal_filing',
    ],
    targetFreshness: {
      maxAgeHours: 168,
      inWindowMaxAgeHours: 24,
      postEventMaxAgeHours: 24,
      policySummary:
        'Poll on publication and around due dates; track amendments, missing reports, recusals, and ethics records independently of election money.',
    },
    freshnessFamily: 'official_pages',
    readbackTables: ['disclosures'],
    guardrails: [
      'track_disclosures_independently_of_campaign_money',
      'report_applicable_cycles_with_no_source',
      'preserve_sensitive_data_restrictions',
    ],
  },
};

/** Validated, frozen policy registry for all 18 canonical office data fields. */
export const OFFICE_FIELD_POLICY_MATRIX: Readonly<Record<CanonicalOfficeField, FieldPolicy>> =
  Object.freeze(
    Object.fromEntries(
      CANONICAL_OFFICE_FIELDS.map((field) => [field, FieldPolicySchema.parse(RAW_POLICIES[field])]),
    ) as Record<CanonicalOfficeField, FieldPolicy>,
  );

export type FieldPolicyCompletenessResult = {
  readonly complete: boolean;
  readonly expectedCount: number;
  readonly coveredCount: number;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
  readonly invalid: readonly { readonly field: string; readonly issues: readonly string[] }[];
};

/**
 * Verifies 100% policy coverage over `expectedFields` so any field added without a valid policy
 * fails CI.
 */
export function checkFieldPolicyCompleteness(
  expectedFields: readonly string[] = CANONICAL_OFFICE_FIELDS,
  matrix: Readonly<Record<string, unknown>> = OFFICE_FIELD_POLICY_MATRIX,
): FieldPolicyCompletenessResult {
  const expectedSet = new Set(expectedFields);
  const missing: string[] = [];
  const invalid: { field: string; issues: string[] }[] = [];
  let coveredCount = 0;

  for (const field of expectedFields) {
    if (!Object.hasOwn(matrix, field) || matrix[field] === undefined) {
      missing.push(field);
      continue;
    }
    const parsed = FieldPolicySchema.safeParse(matrix[field]);
    if (!parsed.success) {
      invalid.push({
        field,
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      });
      continue;
    }
    if (parsed.data.field !== field) {
      invalid.push({
        field,
        issues: [`field mismatch: expected ${field}, got ${parsed.data.field}`],
      });
      continue;
    }
    coveredCount += 1;
  }

  const extra = Object.keys(matrix)
    .filter((key) => !expectedSet.has(key))
    .sort();

  return {
    complete: missing.length === 0 && extra.length === 0 && invalid.length === 0,
    expectedCount: expectedFields.length,
    coveredCount,
    missing,
    extra,
    invalid,
  };
}

/** Returns the policy for one canonical office field. */
export function policyForField(field: CanonicalOfficeField): FieldPolicy {
  return OFFICE_FIELD_POLICY_MATRIX[field];
}
