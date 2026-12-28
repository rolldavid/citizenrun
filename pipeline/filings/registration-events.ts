// Verifiable per-race registration, early-candidacy evidence, and status-event ledger (shadow mode):
// turns changed candidate pages, election notices, and new baselines into scoped per-race work
// through the office contest coverage index; records early candidacy evidence and explicit dated
// status events in strictly separate append-only logs; enforces zero-PII and refusal rules; and
// reconciles first published appearance and missing observations after the next complete edition.
import { createHash } from 'node:crypto';
import {
  ElectionKindSchema,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  looksPersonal,
} from '@citizenrun/shared';
import type { ElectionKind } from '@citizenrun/shared';
import { z } from 'zod';
import { CRAWL_CATEGORIES } from '../crawl/change-events.ts';
import { PartialIsoDateSchema, RouteUrlSchema } from '../stages/derive/office-watch.ts';
import { byteOrder } from '../stages/derive/output.ts';
import { CoverageAuthoritySchema, SeatStructureSchema, TermKindSchema } from './office-coverage.ts';
import type { OfficeCoverageRecord, SeatStructure, TermKind } from './office-coverage.ts';
import { WatchedSnapshotPointerSchema, resolvePublicPageChanges } from './watched.ts';
import type {
  DiscoveryPageKind,
  RegistrationPageChange,
  WatchedSnapshotPointer,
} from './watched.ts';

/** Shadow-mode output file names for registration page work, event logs, and reconciliation. */
export const REGISTRATION_EVENTS_FILES = {
  pageWork: 'registration_page_work',
  earlyEvidence: 'candidacy_early_evidence',
  statusEvents: 'candidacy_status_events',
  reconciliation: 'candidacy_reconciliation',
  reviews: 'registration_event_reviews',
} as const;

/** Default maximum hours after observation before absence from a complete edition is overdue. */
export const DEFAULT_MISSING_OBSERVATION_SLA_HOURS = 24;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanText(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !hasControlChar(value), 'control character');
}

function sha256Hex(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex');
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(byteOrder);
}

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function normalizedUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '');
    }
    return parsed.href;
  } catch {
    return url;
  }
}

/** True when any string inside a nested value looks like personal contact data. */
export function containsPersonalContact(value: unknown): boolean {
  if (typeof value === 'string') {
    return looksPersonal(value);
  }
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.some(containsPersonalContact);
  }
  if (value !== null && typeof value === 'object') {
    const values: unknown[] = Object.values(value);
    return values.some(containsPersonalContact);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Policy decision engine

/** Every authoritative decision produced by the candidate, holder, and field evidence policy. */
export const REGISTRATION_POLICY_DECISIONS = [
  'stop host and switch publisher',
  'quarantine',
  'retain proof and inspect',
  'lead only',
  'separate early signal',
  'hold for comparison',
  'resolve conflict',
  'resolve contest',
  'open separate candidacy',
  'append candidate observation',
  'record vacancy',
  'hold',
  'winner pending',
  'renew term',
  'change only this seat',
  'compare field proof',
] as const;

export const RegistrationPolicyDecisionSchema = z.enum(REGISTRATION_POLICY_DECISIONS);
export type RegistrationPolicyDecision = z.infer<typeof RegistrationPolicyDecisionSchema>;

export type RegistrationPolicyPrior = {
  readonly unit?: string | null | undefined;
  readonly office?: string | null | undefined;
  readonly division?: string | null | undefined;
  readonly type?: string | null | undefined;
  readonly election?: string | null | undefined;
  readonly term?: string | null | undefined;
  readonly phase?: string | null | undefined;
  readonly partyTrack?: string | null | undefined;
  readonly actor?: string | null | undefined;
  readonly value?: string | null | undefined;
  readonly printedAt?: number | null | undefined;
  readonly track?: string | null | undefined;
};

export type RegistrationPolicyFact = {
  readonly unit?: string | null | undefined;
  readonly office?: string | null | undefined;
  readonly division?: string | null | undefined;
  readonly type?: string | null | undefined;
  readonly election?: string | null | undefined;
  readonly term?: string | null | undefined;
  readonly phase?: string | null | undefined;
  readonly partyTrack?: string | null | undefined;
  readonly actor?: string | null | undefined;
  readonly value?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly campaign?: string | null | undefined;
  readonly cycle?: string | number | null | undefined;
  readonly official?: boolean | null | undefined;
  readonly rights?: boolean | null | undefined;
  readonly evidence?: boolean | null | undefined;
  readonly match?: boolean | null | undefined;
  readonly scopeChecked?: boolean | null | undefined;
  readonly observedAt?: number | null | undefined;
  readonly printedAt?: number | null | undefined;
  readonly effective?: number | null | undefined;
  readonly track?: string | null | undefined;
  readonly event?: string | null | undefined;
  readonly explicit?: boolean | null | undefined;
  readonly certified?: boolean | null | undefined;
  readonly electedOffice?: boolean | null | undefined;
  readonly seatResolved?: boolean | null | undefined;
  readonly qualified?: boolean | null | undefined;
};

const RETAIN_AND_INSPECT_POLICY_EVENTS: ReadonlySet<string> = new Set([
  'partial',
  'missing',
  'gone',
  'empty',
  'unchanged',
  'redacted',
  'pagination_failed',
]);

const EARLY_SIGNAL_POLICY_EVENTS: ReadonlySet<string> = new Set([
  'intent',
  'committee',
  'finance registration',
  'finance_registration',
  'registered',
]);

const LEAD_ONLY_POLICY_EVENTS: ReadonlySet<string> = new Set(['announced', 'committee_renewal']);

const CANDIDATE_STATUS_POLICY_EVENTS: ReadonlySet<string> = new Set([
  'filed',
  'qualified',
  'ballot',
  'ballot_listed',
  'write-in',
  'write_in',
  'amended',
  'withdrawn',
  'withdrew',
  'removed',
  'disqualified',
  'reinstated',
  'cancelled',
]);

/**
 * Pure policy decision engine governing host refusals, scope/rights quarantine, incomplete-read
 * retention, early finance/committee signal separation, printed-date ordering and conflict checks,
 * candidate observation appending, and holder/vacancy qualification gates.
 */
export function evaluateRegistrationPolicy(
  prior: RegistrationPolicyPrior,
  fact: RegistrationPolicyFact,
  now: number,
): RegistrationPolicyDecision {
  if (fact.event === 'refused') {
    return 'stop host and switch publisher';
  }
  if (
    !fact.official ||
    !fact.rights ||
    !fact.evidence ||
    !fact.match ||
    fact.office !== prior.office ||
    !fact.scopeChecked ||
    fact.division !== prior.division ||
    fact.type !== prior.type ||
    fact.unit !== prior.unit ||
    !fact.office ||
    !fact.unit ||
    !fact.type
  ) {
    return 'quarantine';
  }
  if (
    !fact.observedAt ||
    fact.observedAt > now ||
    (fact.printedAt !== null && fact.printedAt !== undefined && fact.printedAt > now)
  ) {
    return 'quarantine';
  }
  if (fact.event && RETAIN_AND_INSPECT_POLICY_EVENTS.has(fact.event)) {
    return 'retain proof and inspect';
  }
  if (fact.track === 'candidate' && fact.event && LEAD_ONLY_POLICY_EVENTS.has(fact.event)) {
    return 'lead only';
  }
  if (fact.track === 'candidate' && fact.event && EARLY_SIGNAL_POLICY_EVENTS.has(fact.event)) {
    if (!fact.explicit || !fact.source || !fact.campaign || !fact.cycle) {
      return 'lead only';
    }
    return 'separate early signal';
  }
  if (prior.printedAt && (!fact.printedAt || fact.printedAt < prior.printedAt)) {
    return 'hold for comparison';
  }
  if (prior.printedAt && fact.printedAt === prior.printedAt && prior.value !== fact.value) {
    return 'resolve conflict';
  }
  if (fact.track === 'candidate') {
    if (
      !fact.election ||
      fact.election !== prior.election ||
      !fact.actor ||
      !fact.phase ||
      fact.phase !== prior.phase ||
      fact.partyTrack !== prior.partyTrack ||
      fact.term !== prior.term ||
      !fact.term
    ) {
      return 'resolve contest';
    }
    if (!fact.explicit) {
      return 'lead only';
    }
    if (prior.actor !== fact.actor) {
      return fact.event === 'filed' ? 'open separate candidacy' : 'resolve contest';
    }
    if (fact.event && CANDIDATE_STATUS_POLICY_EVENTS.has(fact.event)) {
      return fact.printedAt || !prior.value
        ? 'append candidate observation'
        : 'hold for comparison';
    }
    return 'quarantine';
  }
  if (fact.track === 'holder') {
    if (!fact.electedOffice || !fact.seatResolved || !fact.explicit) {
      return 'quarantine';
    }
    if (fact.event === 'vacancy') {
      return fact.effective && fact.effective <= now && fact.printedAt ? 'record vacancy' : 'hold';
    }
    if (
      fact.event !== 'winner' ||
      !fact.certified ||
      !fact.actor ||
      !fact.election ||
      prior.election !== fact.election ||
      !fact.effective ||
      !fact.printedAt
    ) {
      return 'hold';
    }
    if (fact.effective > now || !fact.qualified) {
      return 'winner pending';
    }
    return prior.actor === fact.actor ? 'renew term' : 'change only this seat';
  }
  return fact.track === prior.track && fact.explicit && fact.printedAt
    ? 'compare field proof'
    : 'quarantine';
}

// ---------------------------------------------------------------------------------------------
// Strict event vocabularies & schemas

/** Early candidacy evidence kinds — strictly separate from official ballot/filing status events. */
export const EARLY_EVIDENCE_KINDS = [
  'registered',
  'announced',
  'intent',
  'committee_renewal',
  'finance_registration',
] as const;
export const EarlyEvidenceKindSchema = z.enum(EARLY_EVIDENCE_KINDS);
export type EarlyEvidenceKind = z.infer<typeof EarlyEvidenceKindSchema>;

/** Explicit dated election-authority candidacy status event kinds. */
export const EXPLICIT_STATUS_EVENT_KINDS = [
  'filed',
  'qualified',
  'ballot_listed',
  'amended',
  'withdrew',
  'disqualified',
  'write_in',
  'reinstated',
  'cancelled',
] as const;
export const ExplicitStatusEventKindSchema = z.enum(EXPLICIT_STATUS_EVENT_KINDS);
export type ExplicitStatusEventKind = z.infer<typeof ExplicitStatusEventKindSchema>;

/** All candidate lifecycle event names tracked across the separated early and status logs. */
export const ALL_CANDIDACY_EVENT_KINDS = [
  'registered',
  'announced',
  'filed',
  'qualified',
  'ballot_listed',
  'amended',
  'withdrew',
  'disqualified',
  'write_in',
  'reinstated',
  'cancelled',
] as const;
export const CandidacyEventKindSchema = z.enum(ALL_CANDIDACY_EVENT_KINDS);
export type CandidacyEventKind = z.infer<typeof CandidacyEventKindSchema>;

/** Observation failure/absence kinds that must always retain prior evidence without mutating status. */
export const INCOMPLETE_OBSERVATION_KINDS = [
  'partial',
  'redacted',
  'pagination_failed',
  'gone',
  'missing',
  'empty',
  'unchanged',
] as const;
export const IncompleteObservationKindSchema = z.enum(INCOMPLETE_OBSERVATION_KINDS);
export type IncompleteObservationKind = z.infer<typeof IncompleteObservationKindSchema>;

export const SourceChannelSchema = z.enum([
  'election_authority',
  'clerk_register',
  'court_order',
  'party_certificate',
  'finance_registry',
  'committee_filing',
  'public_announcement',
]);
export type SourceChannel = z.infer<typeof SourceChannelSchema>;

const NON_BALLOT_CHANNELS: ReadonlySet<SourceChannel> = new Set([
  'finance_registry',
  'committee_filing',
  'public_announcement',
]);

const EARLY_KIND_SET: ReadonlySet<string> = new Set(EARLY_EVIDENCE_KINDS);
const EXPLICIT_STATUS_KIND_SET: ReadonlySet<string> = new Set(EXPLICIT_STATUS_EVENT_KINDS);
const INCOMPLETE_KIND_SET: ReadonlySet<string> = new Set(INCOMPLETE_OBSERVATION_KINDS);
const EXIT_STATUS_KINDS: ReadonlySet<ExplicitStatusEventKind> = new Set([
  'withdrew',
  'disqualified',
  'cancelled',
]);

const CountyGeoidSchema = z.string().regex(/^\d{5}$/u);

/** Scoped binding of a crawled site/document to jurisdictions, counties, adapters, and rights. */
export const WatchedSiteScopeBindingSchema = z.strictObject({
  state: StateCodeSchema,
  site_key: cleanText(300).optional(),
  host: cleanText(253).optional(),
  url: SafeUrlSchema.optional(),
  rights_status: z.enum(['allowed', 'refused', 'closed', 'unverified']).default('allowed'),
  jurisdiction_keys: z.array(SourceKeySchema).optional(),
  county_geoids: z.array(CountyGeoidSchema).optional(),
  office_types: z.array(cleanText(120)).optional(),
  watch_keys: z.array(cleanText(900)).optional(),
  adapter_ids: z.array(cleanText(120)).optional(),
  authority: CoverageAuthoritySchema.optional(),
});
export type WatchedSiteScopeBinding = z.infer<typeof WatchedSiteScopeBindingSchema>;

export const PerRaceWorkActionSchema = z.enum([
  'extract_baseline',
  'extract_race_updates',
  'extract_early_evidence',
  'retain_proof_and_inspect',
]);
export type PerRaceWorkAction = z.infer<typeof PerRaceWorkActionSchema>;

export const WorkAssignmentStatusSchema = z.enum([
  'adapter_assigned',
  'scope_review_required',
  'missing_adapter',
]);
export type WorkAssignmentStatus = z.infer<typeof WorkAssignmentStatusSchema>;

/**
 * One verifiable per-race extraction or inspection work item fanned out from a changed candidate
 * page, election notice, or new baseline through the scoped contest coverage index.
 */
export const PerRaceExtractionWorkItemSchema = z
  .strictObject({
    work_id: Hex64Schema,
    pointer_id: Hex64Schema,
    state: StateCodeSchema,
    day: IsoDateSchema,
    observed_at: IsoInstantSchema,
    site_key: cleanText(300),
    category: z.enum(CRAWL_CATEGORIES),
    host: cleanText(253),
    url: SafeUrlSchema,
    page_kind: z.enum(['candidate_list_page', 'finance', 'notice']),
    event_kind: z.enum(['new', 'changed', 'gone']),
    change_sha256: Hex64Schema.nullable(),
    text_sha256: Hex64Schema.nullable(),
    text_cache_key: cleanText(200).nullable(),
    watch_key: cleanText(900).nullable(),
    slug: SlugSchema.nullable(),
    contest_anchor_key: cleanText(1000).nullable(),
    election_date: IsoDateSchema.nullable(),
    election_kind: ElectionKindSchema.nullable(),
    work_action: PerRaceWorkActionSchema,
    assignment_status: WorkAssignmentStatusSchema,
    assigned_adapter_id: cleanText(120).nullable(),
    requires_adapter_build: z.boolean(),
    unmapped_scope_review: z.boolean(),
    is_baseline: z.boolean(),
    early_evidence_only: z.boolean(),
    mutates_ballot_status: z.boolean(),
    infers_withdrawal: z.literal(false),
    infers_vacancy: z.literal(false),
    verify_year_stage_scope_headers: z.boolean(),
    created_at: IsoInstantSchema,
    reasons: z.array(cleanText(240)).min(1),
  })
  .refine(
    (item) =>
      item.page_kind !== 'finance' || (!item.mutates_ballot_status && item.early_evidence_only),
    'finance pages must remain early-evidence only and never mutate ballot status',
  )
  .refine(
    (item) =>
      item.event_kind !== 'gone' ||
      (item.work_action === 'retain_proof_and_inspect' && !item.mutates_ballot_status),
    'page disappearance must only retain proof and inspect, never mutate ballot status',
  )
  .refine(
    (item) =>
      item.assignment_status !== 'missing_adapter' ||
      (item.assigned_adapter_id === null && item.requires_adapter_build),
    'missing_adapter work items must remain explicitly assigned for adapter follow-up',
  );
export type PerRaceExtractionWorkItem = z.infer<typeof PerRaceExtractionWorkItemSchema>;

/**
 * Append-only early candidacy evidence record (campaign registration, intent, finance filing,
 * public announcement, or committee renewal). Strictly separated from ballot status events.
 */
export const EarlyCandidacyEvidenceRecordSchema = z
  .strictObject({
    record_class: z.literal('early_candidacy_evidence'),
    event_id: Hex64Schema,
    candidacy_key: cleanText(600),
    authority_id: cleanText(120),
    state: StateCodeSchema,
    cycle: cleanText(40),
    candidacy_id: cleanText(160),
    person_key: cleanText(200).nullable(),
    watch_key: cleanText(900).nullable(),
    possible_watch_keys: z.array(cleanText(900)),
    requires_position_proof: z.boolean(),
    contest_anchor_key: cleanText(1000).nullable(),
    target_fingerprint: cleanText(600).nullable(),
    event_kind: EarlyEvidenceKindSchema,
    source_channel: SourceChannelSchema,
    source_id: cleanText(120),
    source_record_id: cleanText(200).nullable(),
    source_url: RouteUrlSchema.nullable(),
    snapshot_pointer_id: Hex64Schema.nullable(),
    edition_id: cleanText(120).nullable(),
    event_date: IsoDateSchema.nullable(),
    printed_on: PartialIsoDateSchema.nullable(),
    observed_at: IsoInstantSchema,
    status_label: cleanText(200).nullable(),
    candidate_label: cleanText(200).nullable(),
    is_lead_only: z.boolean(),
    creates_ballot_status: z.literal(false),
    counts_as_filed: z.literal(false),
    policy_decision: z.enum(['separate early signal', 'lead only']),
  })
  .refine(
    (row) =>
      (row.event_kind !== 'announced' && row.event_kind !== 'committee_renewal') ||
      (row.is_lead_only && row.policy_decision === 'lead only'),
    'public announcements and committee renewals must always remain lead-only',
  )
  .refine(
    (row) =>
      row.watch_key !== null || (row.possible_watch_keys.length > 0 && row.requires_position_proof),
    'unplaced early evidence must retain possible_watch_keys with requires_position_proof',
  );
export type EarlyCandidacyEvidenceRecord = z.infer<typeof EarlyCandidacyEvidenceRecordSchema>;

/**
 * Append-only explicit election-authority candidacy status event. Only explicit, applicable dated
 * actions from an election authority, clerk register, court order, or statutory party certificate
 * may enter this log.
 */
export const CandidacyStatusEventRecordSchema = z
  .strictObject({
    record_class: z.literal('explicit_status_event'),
    event_id: Hex64Schema,
    candidacy_key: cleanText(600),
    authority_id: cleanText(120),
    state: StateCodeSchema,
    cycle: cleanText(40),
    candidacy_id: cleanText(160),
    person_key: cleanText(200).nullable(),
    watch_key: cleanText(900),
    contest_anchor_key: cleanText(1000),
    election_date: IsoDateSchema,
    election_kind: ElectionKindSchema,
    party_track: cleanText(60).nullable(),
    term_kind: TermKindSchema,
    seat_structure: SeatStructureSchema,
    division_key: cleanText(200).nullable(),
    event_kind: ExplicitStatusEventKindSchema,
    source_channel: z.enum([
      'election_authority',
      'clerk_register',
      'court_order',
      'party_certificate',
    ]),
    source_id: cleanText(120),
    source_record_id: cleanText(200).nullable(),
    source_url: RouteUrlSchema.nullable(),
    snapshot_pointer_id: Hex64Schema.nullable(),
    edition_id: cleanText(120).nullable(),
    event_date: IsoDateSchema.nullable(),
    printed_on: PartialIsoDateSchema.nullable(),
    effective_on: IsoDateSchema.nullable(),
    observed_at: IsoInstantSchema,
    status_label: cleanText(200).nullable(),
    candidate_label: cleanText(200).nullable(),
    explicit_action: z.literal(true),
    policy_decision: z.enum(['append candidate observation', 'open separate candidacy']),
  })
  .refine(
    (row) => row.event_date !== null || row.printed_on !== null,
    'explicit status events must carry a source event date or printed date',
  );
export type CandidacyStatusEventRecord = z.infer<typeof CandidacyStatusEventRecordSchema>;

export const RegistrationReviewKindSchema = z.enum([
  'stop_host_and_switch_publisher',
  'snapshot_pointer_missing',
  'retain_proof_and_inspect',
  'non_ballot_source_blocked',
  'personal_data_rejected',
  'unverified_scope_or_rights',
  'future_timestamp_quarantined',
  'reassignment_review',
  'date_correction_review',
  'undated_exit_review',
  'hold_for_comparison',
  'resolve_conflict',
  'resolve_contest',
  'missing_published_observation',
  'duplicate_entrant_review',
  'winner_pending_review',
  'empty_source_list_review',
  'incomplete_edition_deferred',
]);
export type RegistrationReviewKind = z.infer<typeof RegistrationReviewKindSchema>;

export const RegistrationEventReviewItemSchema = z
  .strictObject({
    review_id: Hex64Schema,
    kind: RegistrationReviewKindSchema,
    state: StateCodeSchema,
    host: cleanText(253).nullable(),
    site_key: cleanText(300).nullable(),
    url: SafeUrlSchema.nullable(),
    pointer_id: Hex64Schema.nullable(),
    watch_key: cleanText(900).nullable(),
    contest_anchor_key: cleanText(1000).nullable(),
    authority_id: cleanText(120).nullable(),
    candidacy_id: cleanText(160).nullable(),
    edition_id: cleanText(120).nullable(),
    observed_at: IsoInstantSchema,
    overdue: z.boolean(),
    retry_via_archive: z.literal(false),
    retained_prior_evidence: z.boolean(),
    reason: cleanText(400),
  })
  .refine(
    (item) => item.kind !== 'stop_host_and_switch_publisher' || !item.retry_via_archive,
    'refused hosts must never retry through an archive',
  );
export type RegistrationEventReviewItem = z.infer<typeof RegistrationEventReviewItemSchema>;

export const ReconciliationStatusSchema = z.enum([
  'published_matched',
  'early_signal_matched_to_ballot',
  'early_signal_unplaced',
  'explicit_exit_reconciled',
  'missing_from_edition',
  'missing_from_edition_overdue',
  'deferred_incomplete_edition',
  'winner_pending',
  'published_without_prior_event',
]);
export type ReconciliationStatus = z.infer<typeof ReconciliationStatusSchema>;

export const CandidacyReconciliationRecordSchema = z
  .strictObject({
    reconciliation_key: cleanText(1200),
    state: StateCodeSchema,
    watch_key: cleanText(900).nullable(),
    possible_watch_keys: z.array(cleanText(900)),
    contest_anchor_key: cleanText(1000).nullable(),
    authority_id: cleanText(120),
    cycle: cleanText(40),
    candidacy_id: cleanText(160),
    earliest_observed_at: IsoInstantSchema,
    latest_observed_at: IsoInstantSchema,
    latest_early_kind: EarlyEvidenceKindSchema.nullable(),
    latest_explicit_status: ExplicitStatusEventKindSchema.nullable(),
    published_status: cleanText(80).nullable(),
    first_published_edition_id: cleanText(120).nullable(),
    first_published_at: IsoInstantSchema.nullable(),
    latest_published_edition_id: cleanText(120).nullable(),
    latest_published_at: IsoInstantSchema.nullable(),
    publication_latency_seconds: z.int().min(0).nullable(),
    status: ReconciliationStatusSchema,
    retained_in_evidence: z.literal(true),
    silent_deletion_blocked: z.boolean(),
    promoted_to_ballot: z.boolean(),
    promoted_to_holder: z.boolean(),
    midnight_promotion_blocked: z.boolean(),
    unopposed_inferred: z.literal(false),
  })
  .refine(
    (row) => !row.midnight_promotion_blocked || !row.promoted_to_holder,
    'a blocked midnight promotion must never promote a winner to holder',
  )
  .refine(
    (row) =>
      row.latest_explicit_status !== null ||
      row.status === 'published_without_prior_event' ||
      row.status === 'winner_pending' ||
      !row.promoted_to_ballot,
    'early evidence alone must never auto-promote a candidacy to ballot status',
  );
export type CandidacyReconciliationRecord = z.infer<typeof CandidacyReconciliationRecordSchema>;

export const EmptyContestReconciliationSchema = z.strictObject({
  state: StateCodeSchema,
  watch_key: cleanText(900),
  contest_anchor_key: cleanText(1000),
  edition_id: cleanText(120),
  observed_at: IsoInstantSchema,
  all_tracks_closed: z.boolean(),
  no_filing_certificate_present: z.boolean(),
  no_filing_certificate_date: IsoDateSchema.nullable(),
  inferred_vacancy: z.literal(false),
  status: z.enum(['explicit_no_filing_certified', 'empty_list_retained_for_review']),
});
export type EmptyContestReconciliation = z.infer<typeof EmptyContestReconciliationSchema>;

// ---------------------------------------------------------------------------------------------
// Input & result types

export type FanOutWatchedPagesInput = {
  readonly now: string;
  readonly coverageRecords: readonly OfficeCoverageRecord[];
  readonly snapshots?: readonly WatchedSnapshotPointer[];
  readonly publicReportChanges?: readonly RegistrationPageChange[];
  readonly siteScopes?: readonly WatchedSiteScopeBinding[];
  readonly existingWork?: readonly PerRaceExtractionWorkItem[];
  readonly existingReviews?: readonly RegistrationEventReviewItem[];
};

export type FanOutWatchedPagesResult = {
  readonly workItems: readonly PerRaceExtractionWorkItem[];
  readonly reviews: readonly RegistrationEventReviewItem[];
  readonly resolvedPointers: readonly WatchedSnapshotPointer[];
  readonly counts: {
    readonly resolvedPointers: number;
    readonly unresolvedHostReports: number;
    readonly addedWork: number;
    readonly skippedDuplicateWork: number;
    readonly missingAdapterWork: number;
    readonly stoppedRefusedHosts: number;
    readonly addedReviews: number;
  };
};

export type CandidacyObservationInput = {
  readonly authority_id: string;
  readonly state: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly person_key?: string | null | undefined;
  readonly watch_key?: string | null | undefined;
  readonly possible_watch_keys?: readonly string[] | undefined;
  readonly contest_anchor_key?: string | null | undefined;
  readonly election_date?: string | null | undefined;
  readonly election_kind?: ElectionKind | null | undefined;
  readonly party_track?: string | null | undefined;
  readonly term_kind?: TermKind | undefined;
  readonly seat_structure?: SeatStructure | undefined;
  readonly division_key?: string | null | undefined;
  readonly target_fingerprint?: string | null | undefined;
  readonly observation_kind:
    EarlyEvidenceKind | ExplicitStatusEventKind | IncompleteObservationKind | 'refused';
  readonly source_channel: SourceChannel;
  readonly source_id: string;
  readonly source_record_id?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly snapshot_pointer_id?: string | null | undefined;
  readonly edition_id?: string | null | undefined;
  readonly event_date?: string | null | undefined;
  readonly printed_on?: string | null | undefined;
  readonly effective_on?: string | null | undefined;
  readonly observed_at: string;
  readonly status_label?: string | null | undefined;
  readonly candidate_label?: string | null | undefined;
  readonly metadata_notes?: string | null | undefined;
  readonly official: boolean;
  readonly rights_verified: boolean;
  readonly scope_checked: boolean;
  readonly explicit_action: boolean;
  readonly host_refused?: boolean | undefined;
  readonly host?: string | null | undefined;
  readonly site_key?: string | null | undefined;
};

export type AppendCandidacyObservationsInput = {
  readonly now: string;
  readonly observations: readonly CandidacyObservationInput[];
  readonly existingEarlyEvidence?: readonly EarlyCandidacyEvidenceRecord[];
  readonly existingStatusEvents?: readonly CandidacyStatusEventRecord[];
  readonly existingReviews?: readonly RegistrationEventReviewItem[];
};

export type AppendCandidacyObservationsResult = {
  readonly earlyEvidence: readonly EarlyCandidacyEvidenceRecord[];
  readonly statusEvents: readonly CandidacyStatusEventRecord[];
  readonly reviews: readonly RegistrationEventReviewItem[];
  readonly counts: {
    readonly addedEarly: number;
    readonly addedStatus: number;
    readonly addedReviews: number;
    readonly skippedDuplicates: number;
    readonly rejectedPersonalData: number;
    readonly retainedOnIncomplete: number;
    readonly blockedNonBallotSources: number;
  };
};

export type PublishedEditionCandidate = {
  readonly state: string;
  readonly watch_key: string;
  readonly contest_anchor_key: string;
  readonly authority_id: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly published_status: string;
  readonly effective_on?: string | null | undefined;
  readonly qualified?: boolean | null | undefined;
  readonly certified?: boolean | null | undefined;
  readonly is_winner_claim?: boolean | undefined;
  readonly seats_up?: number | null | undefined;
  readonly vote_limit?: number | null | undefined;
  readonly printed_on?: string | null | undefined;
  readonly source_url?: string | null | undefined;
};

export type EmptySourceContestObservation = {
  readonly state: string;
  readonly watch_key: string;
  readonly contest_anchor_key: string;
  readonly all_tracks_closed: boolean;
  readonly no_filing_certificate_present: boolean;
  readonly no_filing_certificate_date?: string | null | undefined;
};

export type ReconcileCandidacyEditionInput = {
  readonly now: string;
  readonly edition_id: string;
  readonly edition_published_at: string;
  readonly edition_complete: boolean;
  readonly earlyEvidence: readonly EarlyCandidacyEvidenceRecord[];
  readonly statusEvents: readonly CandidacyStatusEventRecord[];
  readonly publishedCandidates: readonly PublishedEditionCandidate[];
  readonly emptySourceContests?: readonly EmptySourceContestObservation[];
  readonly previousReconciliation?: readonly CandidacyReconciliationRecord[];
  readonly existingReviews?: readonly RegistrationEventReviewItem[];
  readonly missingObservationSlaHours?: number;
};

export type ReconcileCandidacyEditionResult = {
  readonly records: readonly CandidacyReconciliationRecord[];
  readonly emptyContests: readonly EmptyContestReconciliation[];
  readonly reviews: readonly RegistrationEventReviewItem[];
  readonly counts: {
    readonly total: number;
    readonly newlyPublished: number;
    readonly publishedMatched: number;
    readonly earlyUnplaced: number;
    readonly missingFromEdition: number;
    readonly missingOverdue: number;
    readonly deferredIncomplete: number;
    readonly duplicateEntrants: number;
    readonly midnightPromotionsBlocked: number;
    readonly emptyContestsRetained: number;
  };
};

export type RegistrationEventsSummary = {
  readonly work_items: number;
  readonly missing_adapter_work: number;
  readonly baseline_work: number;
  readonly disappearance_inspection_work: number;
  readonly early_evidence_records: number;
  readonly explicit_status_events: number;
  readonly reconciliation_records: number;
  readonly missing_from_edition_records: number;
  readonly review_items: number;
};

export type RegistrationEventsAuditResult = {
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly summary: RegistrationEventsSummary;
};

// ---------------------------------------------------------------------------------------------
// Deterministic comparators and key builders

function compareWorkItems(a: PerRaceExtractionWorkItem, b: PerRaceExtractionWorkItem): number {
  return (
    byteOrder(a.state, b.state) ||
    byteOrder(a.day, b.day) ||
    byteOrder(a.host, b.host) ||
    byteOrder(a.url, b.url) ||
    byteOrder(a.watch_key ?? '', b.watch_key ?? '') ||
    byteOrder(a.contest_anchor_key ?? '', b.contest_anchor_key ?? '') ||
    byteOrder(a.work_action, b.work_action) ||
    byteOrder(a.work_id, b.work_id)
  );
}

function compareEarlyEvidence(
  a: EarlyCandidacyEvidenceRecord,
  b: EarlyCandidacyEvidenceRecord,
): number {
  return (
    byteOrder(a.state, b.state) ||
    byteOrder(a.authority_id, b.authority_id) ||
    byteOrder(a.cycle, b.cycle) ||
    byteOrder(a.candidacy_id, b.candidacy_id) ||
    byteOrder(a.event_kind, b.event_kind) ||
    byteOrder(a.event_date ?? '', b.event_date ?? '') ||
    byteOrder(a.observed_at, b.observed_at) ||
    byteOrder(a.event_id, b.event_id)
  );
}

function compareStatusEvents(a: CandidacyStatusEventRecord, b: CandidacyStatusEventRecord): number {
  return (
    byteOrder(a.state, b.state) ||
    byteOrder(a.watch_key, b.watch_key) ||
    byteOrder(a.contest_anchor_key, b.contest_anchor_key) ||
    byteOrder(a.candidacy_id, b.candidacy_id) ||
    byteOrder(a.printed_on ?? a.event_date ?? '', b.printed_on ?? b.event_date ?? '') ||
    byteOrder(a.observed_at, b.observed_at) ||
    byteOrder(a.event_kind, b.event_kind) ||
    byteOrder(a.event_id, b.event_id)
  );
}

function compareReviews(a: RegistrationEventReviewItem, b: RegistrationEventReviewItem): number {
  return (
    byteOrder(a.state, b.state) ||
    byteOrder(a.kind, b.kind) ||
    byteOrder(a.watch_key ?? '', b.watch_key ?? '') ||
    byteOrder(a.contest_anchor_key ?? '', b.contest_anchor_key ?? '') ||
    byteOrder(a.candidacy_id ?? '', b.candidacy_id ?? '') ||
    byteOrder(a.host ?? '', b.host ?? '') ||
    byteOrder(a.review_id, b.review_id)
  );
}

function compareReconciliation(
  a: CandidacyReconciliationRecord,
  b: CandidacyReconciliationRecord,
): number {
  return (
    byteOrder(a.state, b.state) ||
    byteOrder(a.watch_key ?? '', b.watch_key ?? '') ||
    byteOrder(a.contest_anchor_key ?? '', b.contest_anchor_key ?? '') ||
    byteOrder(a.authority_id, b.authority_id) ||
    byteOrder(a.cycle, b.cycle) ||
    byteOrder(a.candidacy_id, b.candidacy_id) ||
    byteOrder(a.reconciliation_key, b.reconciliation_key)
  );
}

/** Durable candidacy identity anchored to authority, state, cycle, candidacy ID, and contest scope. */
export function buildCandidacyKey(input: {
  readonly authority_id: string;
  readonly state: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly contest_anchor_key?: string | null | undefined;
}): string {
  return [
    input.authority_id,
    input.state,
    input.cycle,
    input.candidacy_id,
    input.contest_anchor_key ?? 'early',
  ].join('|');
}

function makeReviewItem(input: {
  readonly kind: RegistrationEventReviewItem['kind'];
  readonly state: string;
  readonly host?: string | null | undefined;
  readonly site_key?: string | null | undefined;
  readonly url?: string | null | undefined;
  readonly pointer_id?: string | null | undefined;
  readonly watch_key?: string | null | undefined;
  readonly contest_anchor_key?: string | null | undefined;
  readonly authority_id?: string | null | undefined;
  readonly candidacy_id?: string | null | undefined;
  readonly edition_id?: string | null | undefined;
  readonly observed_at: string;
  readonly overdue?: boolean | undefined;
  readonly retained_prior_evidence: boolean;
  readonly reason: string;
  readonly discriminator?: string | undefined;
}): RegistrationEventReviewItem {
  const reviewId = sha256Hex([
    input.kind,
    input.state,
    input.host ?? '',
    input.site_key ?? '',
    input.url ?? '',
    input.pointer_id ?? '',
    input.watch_key ?? '',
    input.contest_anchor_key ?? '',
    input.authority_id ?? '',
    input.candidacy_id ?? '',
    input.edition_id ?? '',
    input.discriminator ?? input.reason,
  ]);
  return RegistrationEventReviewItemSchema.parse({
    review_id: reviewId,
    kind: input.kind,
    state: input.state,
    host: input.host ?? null,
    site_key: input.site_key ?? null,
    url: input.url ?? null,
    pointer_id: input.pointer_id ?? null,
    watch_key: input.watch_key ?? null,
    contest_anchor_key: input.contest_anchor_key ?? null,
    authority_id: input.authority_id ?? null,
    candidacy_id: input.candidacy_id ?? null,
    edition_id: input.edition_id ?? null,
    observed_at: input.observed_at,
    overdue: input.overdue ?? false,
    retry_via_archive: false,
    retained_prior_evidence: input.retained_prior_evidence,
    reason: input.reason,
  });
}

function mergeReviews(
  existing: readonly RegistrationEventReviewItem[],
  incoming: readonly RegistrationEventReviewItem[],
): { readonly reviews: RegistrationEventReviewItem[]; readonly added: number } {
  const byId = new Map<string, RegistrationEventReviewItem>();
  for (const item of existing) {
    const valid = RegistrationEventReviewItemSchema.parse(item);
    byId.set(valid.review_id, valid);
  }
  let added = 0;
  for (const item of incoming) {
    const seen = byId.get(item.review_id);
    if (seen === undefined) {
      byId.set(item.review_id, item);
      added += 1;
    } else if (item.overdue && !seen.overdue) {
      byId.set(item.review_id, { ...seen, overdue: true });
    }
  }
  return {
    reviews: [...byId.values()].sort(compareReviews),
    added,
  };
}

// ---------------------------------------------------------------------------------------------
// 1. Scoped fan-out of changed candidate pages, notices, and new baselines

function bindingMatchesPointer(
  binding: WatchedSiteScopeBinding,
  pointer: WatchedSnapshotPointer,
): boolean {
  if (binding.state !== pointer.state && binding.state !== 'US') {
    return false;
  }
  if (binding.url !== undefined && normalizedUrl(binding.url) !== normalizedUrl(pointer.url)) {
    return false;
  }
  if (binding.site_key !== undefined && binding.site_key !== pointer.site_key) {
    return false;
  }
  if (binding.host !== undefined && binding.host.toLowerCase() !== pointer.host.toLowerCase()) {
    return false;
  }
  return binding.url !== undefined || binding.site_key !== undefined || binding.host !== undefined;
}

function bindingMatchesCoverageRecord(
  binding: WatchedSiteScopeBinding,
  record: OfficeCoverageRecord,
): boolean {
  if (binding.state !== 'US' && binding.state !== record.state) {
    return false;
  }
  if (binding.state === 'US' && record.authority !== 'federal') {
    return false;
  }
  if (binding.authority !== undefined && binding.authority !== record.authority) {
    return false;
  }
  if (binding.watch_keys !== undefined && binding.watch_keys.length > 0) {
    if (!binding.watch_keys.includes(record.watch_key)) {
      return false;
    }
  }
  if (binding.jurisdiction_keys !== undefined && binding.jurisdiction_keys.length > 0) {
    const matchesUnit =
      binding.jurisdiction_keys.includes(record.identity.jurisdiction_key) ||
      (record.parent_jurisdiction_key !== null &&
        binding.jurisdiction_keys.includes(record.parent_jurisdiction_key));
    if (!matchesUnit) {
      return false;
    }
  }
  if (binding.county_geoids !== undefined && binding.county_geoids.length > 0) {
    const sharesCounty = record.administering_county_geoids.some((geoid) =>
      binding.county_geoids?.includes(geoid),
    );
    if (!sharesCounty) {
      return false;
    }
  }
  if (binding.office_types !== undefined && binding.office_types.length > 0) {
    if (!binding.office_types.includes(record.identity.office_type_id)) {
      return false;
    }
  }
  if (binding.adapter_ids !== undefined && binding.adapter_ids.length > 0) {
    const hasScopedAdapter = record.adapter_evaluations.some(
      (ev) =>
        binding.adapter_ids?.includes(ev.adapter_id) &&
        ev.verdict !== 'excluded_by_policy' &&
        ev.verdict !== 'inherited_county_unit_mismatch' &&
        ev.verdict !== 'not_applicable',
    );
    if (!hasScopedAdapter) {
      return false;
    }
  }
  return true;
}

function isFinanceExcludedForOffice(
  record: OfficeCoverageRecord,
  pageKind: DiscoveryPageKind,
): boolean {
  if (pageKind !== 'finance') {
    return false;
  }
  return record.field_policies.some(
    (policy) => policy.field === 'campaign_money' && policy.action === 'exclude',
  );
}

function directCoverageMatch(
  pointer: WatchedSnapshotPointer,
  record: OfficeCoverageRecord,
): {
  readonly matched: boolean;
  readonly adapterId: string | null;
  readonly assignment: WorkAssignmentStatus;
  readonly reason: string | null;
} {
  if (pointer.state !== 'US' && pointer.state !== record.state) {
    return { matched: false, adapterId: null, assignment: 'missing_adapter', reason: null };
  }
  if (pointer.state === 'US' && record.authority !== 'federal') {
    return { matched: false, adapterId: null, assignment: 'missing_adapter', reason: null };
  }
  if (isFinanceExcludedForOffice(record, pointer.page_kind)) {
    return { matched: false, adapterId: null, assignment: 'missing_adapter', reason: null };
  }

  const pointerHost = pointer.host.toLowerCase();
  const pointerNormUrl = normalizedUrl(pointer.url);

  // 1. Check verified or scope-review adapters whose address matches the page URL or host.
  const matchingAdapters = record.adapter_evaluations.filter((ev) => {
    if (
      ev.verdict === 'excluded_by_policy' ||
      ev.verdict === 'inherited_county_unit_mismatch' ||
      ev.verdict === 'not_applicable' ||
      ev.address === null
    ) {
      return false;
    }
    return normalizedUrl(ev.address) === pointerNormUrl || hostOfUrl(ev.address) === pointerHost;
  });

  const verifiedAdapter = matchingAdapters.find((ev) => ev.verdict === 'covered');
  if (verifiedAdapter !== undefined) {
    return {
      matched: true,
      adapterId: verifiedAdapter.adapter_id,
      assignment: 'adapter_assigned',
      reason: `matched verified adapter ${verifiedAdapter.adapter_id}`,
    };
  }
  const partialOrReviewAdapter = matchingAdapters.find(
    (ev) => ev.verdict === 'partial_county_coverage' || ev.verdict === 'scope_review',
  );
  if (partialOrReviewAdapter !== undefined) {
    return {
      matched: true,
      adapterId: partialOrReviewAdapter.adapter_id,
      assignment: 'scope_review_required',
      reason: `matched adapter ${partialOrReviewAdapter.adapter_id} requiring scope review`,
    };
  }

  // 2. Check bound contest track URLs and dated clerk leads (often lack a coded adapter).
  for (const contest of record.contests) {
    for (const track of contest.tracks) {
      if (
        track.source_url !== null &&
        (normalizedUrl(track.source_url) === pointerNormUrl ||
          hostOfUrl(track.source_url) === pointerHost)
      ) {
        return {
          matched: true,
          adapterId: null,
          assignment: 'missing_adapter',
          reason: 'matched filing track source URL with no verified adapter',
        };
      }
    }
  }
  for (const lead of record.clerk_leads) {
    if (
      lead.source_url !== null &&
      (normalizedUrl(lead.source_url) === pointerNormUrl ||
        hostOfUrl(lead.source_url) === pointerHost)
    ) {
      return {
        matched: true,
        adapterId: null,
        assignment: 'missing_adapter',
        reason: 'matched clerk lead source URL with no verified adapter',
      };
    }
  }

  // 3. Check state/federal daily signal lead URLs (finance portals & candidate intake sites).
  for (const signal of record.daily_signals) {
    if (
      signal.lead_url !== null &&
      (normalizedUrl(signal.lead_url) === pointerNormUrl ||
        hostOfUrl(signal.lead_url) === pointerHost)
    ) {
      const verifiedSignalAdapter = record.adapter_evaluations.find(
        (ev) => signal.adapter_ids.includes(ev.adapter_id) && ev.verdict === 'covered',
      );
      if (verifiedSignalAdapter !== undefined) {
        return {
          matched: true,
          adapterId: verifiedSignalAdapter.adapter_id,
          assignment: 'adapter_assigned',
          reason: `matched daily signal host with verified adapter ${verifiedSignalAdapter.adapter_id}`,
        };
      }
      return {
        matched: true,
        adapterId: null,
        assignment: 'missing_adapter',
        reason: 'matched daily signal host with no verified adapter',
      };
    }
  }

  return { matched: false, adapterId: null, assignment: 'missing_adapter', reason: null };
}

function workActionForPointer(pointer: WatchedSnapshotPointer): {
  readonly action: PerRaceWorkAction;
  readonly earlyOnly: boolean;
  readonly mutatesBallot: boolean;
} {
  if (pointer.event_kind === 'gone') {
    return { action: 'retain_proof_and_inspect', earlyOnly: false, mutatesBallot: false };
  }
  if (pointer.page_kind === 'finance') {
    return { action: 'extract_early_evidence', earlyOnly: true, mutatesBallot: false };
  }
  if (pointer.event_kind === 'new') {
    return { action: 'extract_baseline', earlyOnly: false, mutatesBallot: false };
  }
  return { action: 'extract_race_updates', earlyOnly: false, mutatesBallot: false };
}

/**
 * Fans out changed candidate pages, election notices, new baselines, and host-only public report
 * notices through the scoped office contest coverage index into verifiable per-race work items.
 *
 * Guarantees:
 * - Host-only public report entries are resolved internally via stored snapshot pointers to the
 *   exact site key and document URL; unresolved host entries stay queued as reviews.
 * - Refused or closed hosts are stopped immediately and never retried through an archive.
 * - One changed page fans out to all dependent offices in scope (including offices without a
 *   modeled future contest).
 * - Two distinct events on the same host on the same day both survive.
 * - Identical replay is a strict no-op (zero duplicate work items).
 * - A changed page with no adapter stays explicitly assigned (`missing_adapter`), never dropped.
 */
export function fanOutWatchedPageChanges(input: FanOutWatchedPagesInput): FanOutWatchedPagesResult {
  const validNow = IsoInstantSchema.parse(input.now);
  const bindings = (input.siteScopes ?? []).map((binding) =>
    WatchedSiteScopeBindingSchema.parse(binding),
  );
  const pointerById = new Map<string, WatchedSnapshotPointer>();

  for (const raw of input.snapshots ?? []) {
    const pointer = WatchedSnapshotPointerSchema.parse(raw);
    const seen = pointerById.get(pointer.pointer_id);
    if (seen === undefined || pointer.observed_at < seen.observed_at) {
      pointerById.set(pointer.pointer_id, pointer);
    }
  }

  const newReviews: RegistrationEventReviewItem[] = [];
  let unresolvedHostReports = 0;

  if (input.publicReportChanges !== undefined && input.publicReportChanges.length > 0) {
    const resolution = resolvePublicPageChanges(input.publicReportChanges, [
      ...pointerById.values(),
    ]);
    for (const pointer of resolution.resolved) {
      const seen = pointerById.get(pointer.pointer_id);
      if (seen === undefined || pointer.observed_at < seen.observed_at) {
        pointerById.set(pointer.pointer_id, pointer);
      }
    }
    unresolvedHostReports = resolution.unresolved.length;
    for (const missing of resolution.unresolved) {
      newReviews.push(
        makeReviewItem({
          kind: 'snapshot_pointer_missing',
          state: missing.state,
          host: missing.host,
          site_key: missing.site_key,
          observed_at: missing.observed_at,
          retained_prior_evidence: true,
          reason: `host-only report notice (${missing.page_kind}/${missing.kind}) on ${missing.day} has no stored snapshot pointer`,
          discriminator: `${missing.day}|${missing.page_kind}|${missing.kind}`,
        }),
      );
    }
  }

  const resolvedPointers = [...pointerById.values()].sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.day, b.day) ||
      byteOrder(a.host, b.host) ||
      byteOrder(a.url, b.url) ||
      byteOrder(a.pointer_id, b.pointer_id),
  );

  const workById = new Map<string, PerRaceExtractionWorkItem>();
  for (const existing of input.existingWork ?? []) {
    const valid = PerRaceExtractionWorkItemSchema.parse(existing);
    workById.set(valid.work_id, valid);
  }

  let addedWork = 0;
  let skippedDuplicateWork = 0;
  let stoppedRefusedHosts = 0;

  const enqueueWork = (item: PerRaceExtractionWorkItem): void => {
    if (workById.has(item.work_id)) {
      skippedDuplicateWork += 1;
      return;
    }
    workById.set(item.work_id, item);
    addedWork += 1;
  };

  for (const pointer of resolvedPointers) {
    const matchingBindings = bindings.filter((binding) => bindingMatchesPointer(binding, pointer));
    const refusedBinding = matchingBindings.find(
      (binding) => binding.rights_status === 'refused' || binding.rights_status === 'closed',
    );
    if (refusedBinding !== undefined) {
      stoppedRefusedHosts += 1;
      newReviews.push(
        makeReviewItem({
          kind: 'stop_host_and_switch_publisher',
          state: pointer.state,
          host: pointer.host,
          site_key: pointer.site_key,
          url: pointer.url,
          pointer_id: pointer.pointer_id,
          observed_at: pointer.observed_at,
          retained_prior_evidence: true,
          reason: `host rights status is ${refusedBinding.rights_status}; stop host and switch publisher without archive retry`,
        }),
      );
      continue;
    }

    const { action, earlyOnly, mutatesBallot } = workActionForPointer(pointer);

    if (pointer.event_kind === 'gone') {
      newReviews.push(
        makeReviewItem({
          kind: 'retain_proof_and_inspect',
          state: pointer.state,
          host: pointer.host,
          site_key: pointer.site_key,
          url: pointer.url,
          pointer_id: pointer.pointer_id,
          observed_at: pointer.observed_at,
          retained_prior_evidence: true,
          reason:
            'watched page disappeared (gone); retain all prior evidence and inspect without inferring withdrawal or vacancy',
        }),
      );
    }

    const matchedTargets: {
      readonly record: OfficeCoverageRecord;
      readonly adapterId: string | null;
      readonly assignment: WorkAssignmentStatus;
      readonly reasons: string[];
    }[] = [];

    for (const record of input.coverageRecords) {
      if (isFinanceExcludedForOffice(record, pointer.page_kind)) {
        continue;
      }

      const bindingMatches = matchingBindings.filter((binding) =>
        bindingMatchesCoverageRecord(binding, record),
      );
      const direct = directCoverageMatch(pointer, record);

      if (bindingMatches.length === 0 && !direct.matched) {
        continue;
      }

      let adapterId: string | null = direct.adapterId;
      let assignment: WorkAssignmentStatus = direct.assignment;
      const reasons: string[] = [];

      if (direct.reason !== null) {
        reasons.push(direct.reason);
      }

      if (bindingMatches.length > 0) {
        const scopeAdapterIds = uniqueSorted(
          bindingMatches.flatMap((binding) => binding.adapter_ids ?? []),
        );
        if (adapterId === null && scopeAdapterIds.length > 0) {
          const verified = record.adapter_evaluations.find(
            (ev) => scopeAdapterIds.includes(ev.adapter_id) && ev.verdict === 'covered',
          );
          if (verified !== undefined) {
            adapterId = verified.adapter_id;
            assignment = 'adapter_assigned';
          } else {
            const scoped = record.adapter_evaluations.find(
              (ev) =>
                scopeAdapterIds.includes(ev.adapter_id) &&
                (ev.verdict === 'partial_county_coverage' || ev.verdict === 'scope_review'),
            );
            if (scoped !== undefined) {
              adapterId = scoped.adapter_id;
              assignment = 'scope_review_required';
            }
          }
        }
        reasons.push(`matched scoped site binding for ${pointer.site_key}`);
      }

      if (assignment === 'missing_adapter') {
        reasons.push('no verified adapter covers this changed page; kept explicitly assigned');
      }
      if (pointer.is_baseline) {
        reasons.push('new page baseline captured for initial extraction');
      }
      if (pointer.page_kind === 'finance') {
        reasons.push('finance portal update routed to early candidacy evidence only');
      }

      matchedTargets.push({
        record,
        adapterId,
        assignment,
        reasons: uniqueSorted(reasons),
      });
    }

    if (matchedTargets.length === 0) {
      // Never silently drop a changed page with no matched office or adapter.
      const workId = sha256Hex([pointer.pointer_id, 'unmapped', 'no_contest', action]);
      enqueueWork(
        PerRaceExtractionWorkItemSchema.parse({
          work_id: workId,
          pointer_id: pointer.pointer_id,
          state: pointer.state,
          day: pointer.day,
          observed_at: pointer.observed_at,
          site_key: pointer.site_key,
          category: pointer.category,
          host: pointer.host,
          url: pointer.url,
          page_kind: pointer.page_kind,
          event_kind: pointer.event_kind,
          change_sha256: pointer.change_sha256,
          text_sha256: pointer.text_sha256,
          text_cache_key: pointer.text_cache_key,
          watch_key: null,
          slug: null,
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          work_action: action,
          assignment_status: 'missing_adapter',
          assigned_adapter_id: null,
          requires_adapter_build: true,
          unmapped_scope_review: true,
          is_baseline: pointer.is_baseline,
          early_evidence_only: earlyOnly,
          mutates_ballot_status: mutatesBallot,
          infers_withdrawal: false,
          infers_vacancy: false,
          verify_year_stage_scope_headers: pointer.event_kind !== 'gone',
          created_at: validNow,
          reasons: [
            pointer.is_baseline
              ? 'new baseline page has no bound office or adapter yet; retained for assignment'
              : 'changed page has no bound office or adapter yet; retained as missing_adapter',
          ],
        }),
      );
      continue;
    }

    for (const target of matchedTargets) {
      const contests = target.record.contests;
      if (contests.length === 0) {
        const workId = sha256Hex([
          pointer.pointer_id,
          target.record.watch_key,
          'no_contest',
          action,
        ]);
        enqueueWork(
          PerRaceExtractionWorkItemSchema.parse({
            work_id: workId,
            pointer_id: pointer.pointer_id,
            state: target.record.state,
            day: pointer.day,
            observed_at: pointer.observed_at,
            site_key: pointer.site_key,
            category: pointer.category,
            host: pointer.host,
            url: pointer.url,
            page_kind: pointer.page_kind,
            event_kind: pointer.event_kind,
            change_sha256: pointer.change_sha256,
            text_sha256: pointer.text_sha256,
            text_cache_key: pointer.text_cache_key,
            watch_key: target.record.watch_key,
            slug: target.record.slug,
            contest_anchor_key: null,
            election_date: null,
            election_kind: null,
            work_action: action,
            assignment_status: target.assignment,
            assigned_adapter_id: target.adapterId,
            requires_adapter_build: target.assignment === 'missing_adapter',
            unmapped_scope_review: false,
            is_baseline: pointer.is_baseline,
            early_evidence_only: earlyOnly || pointer.page_kind === 'finance',
            mutates_ballot_status: mutatesBallot,
            infers_withdrawal: false,
            infers_vacancy: false,
            verify_year_stage_scope_headers: pointer.event_kind !== 'gone',
            created_at: validNow,
            reasons: uniqueSorted([
              ...target.reasons,
              'office lacks a modeled future contest; discovery kept active',
            ]),
          }),
        );
        continue;
      }

      for (const contest of contests) {
        const workId = sha256Hex([
          pointer.pointer_id,
          target.record.watch_key,
          contest.contest_anchor_key,
          action,
        ]);
        enqueueWork(
          PerRaceExtractionWorkItemSchema.parse({
            work_id: workId,
            pointer_id: pointer.pointer_id,
            state: target.record.state,
            day: pointer.day,
            observed_at: pointer.observed_at,
            site_key: pointer.site_key,
            category: pointer.category,
            host: pointer.host,
            url: pointer.url,
            page_kind: pointer.page_kind,
            event_kind: pointer.event_kind,
            change_sha256: pointer.change_sha256,
            text_sha256: pointer.text_sha256,
            text_cache_key: pointer.text_cache_key,
            watch_key: target.record.watch_key,
            slug: target.record.slug,
            contest_anchor_key: contest.contest_anchor_key,
            election_date: contest.election_date,
            election_kind: contest.election_kind,
            work_action: action,
            assignment_status: target.assignment,
            assigned_adapter_id: target.adapterId,
            requires_adapter_build: target.assignment === 'missing_adapter',
            unmapped_scope_review: false,
            is_baseline: pointer.is_baseline,
            early_evidence_only: earlyOnly,
            mutates_ballot_status: mutatesBallot,
            infers_withdrawal: false,
            infers_vacancy: false,
            verify_year_stage_scope_headers: pointer.event_kind !== 'gone',
            created_at: validNow,
            reasons: target.reasons,
          }),
        );
      }
    }
  }

  const workItems = [...workById.values()].sort(compareWorkItems);
  const mergedReviews = mergeReviews(input.existingReviews ?? [], newReviews);

  return {
    workItems,
    reviews: mergedReviews.reviews,
    resolvedPointers,
    counts: {
      resolvedPointers: resolvedPointers.length,
      unresolvedHostReports,
      addedWork,
      skippedDuplicateWork,
      missingAdapterWork: workItems.filter((item) => item.assignment_status === 'missing_adapter')
        .length,
      stoppedRefusedHosts,
      addedReviews: mergedReviews.added,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Append-only early candidacy evidence & explicit status events

function comparePartialDates(a: string, b: string): number {
  return byteOrder(a, b);
}

function isFuturePartialDate(partialDate: string, nowDay: string): boolean {
  const prefix = nowDay.slice(0, partialDate.length);
  return partialDate > prefix;
}

function observationPiiDetected(obs: CandidacyObservationInput): boolean {
  return containsPersonalContact([
    obs.candidacy_id,
    obs.person_key ?? '',
    obs.source_record_id ?? '',
    obs.status_label ?? '',
    obs.candidate_label ?? '',
    obs.metadata_notes ?? '',
    obs.target_fingerprint ?? '',
  ]);
}

function earlyEventId(input: {
  readonly authority_id: string;
  readonly state: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly watch_key: string | null;
  readonly possible_watch_keys: readonly string[];
  readonly event_kind: EarlyEvidenceKind;
  readonly event_date: string | null;
  readonly printed_on: string | null;
  readonly source_id: string;
  readonly source_record_id: string | null;
  readonly status_label: string | null;
}): string {
  return sha256Hex([
    'early',
    input.authority_id,
    input.state,
    input.cycle,
    input.candidacy_id,
    input.watch_key ?? '',
    input.possible_watch_keys.join('|'),
    input.event_kind,
    input.event_date ?? '',
    input.printed_on ?? '',
    input.source_id,
    input.source_record_id ?? '',
    input.status_label ?? '',
  ]);
}

function statusEventId(input: {
  readonly authority_id: string;
  readonly state: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly watch_key: string;
  readonly contest_anchor_key: string;
  readonly event_kind: ExplicitStatusEventKind;
  readonly event_date: string | null;
  readonly printed_on: string | null;
  readonly effective_on: string | null;
  readonly source_id: string;
  readonly source_record_id: string | null;
}): string {
  return sha256Hex([
    'status',
    input.authority_id,
    input.state,
    input.cycle,
    input.candidacy_id,
    input.watch_key,
    input.contest_anchor_key,
    input.event_kind,
    input.event_date ?? '',
    input.printed_on ?? '',
    input.effective_on ?? '',
    input.source_id,
    input.source_record_id ?? '',
  ]);
}

/**
 * Appends early candidacy evidence and explicit dated status events into strictly separated
 * append-only logs while enforcing policy guards:
 * - Campaign finance registrations, committee renewals, and public announcements NEVER enter the
 *   explicit status log or set ballot status.
 * - Partial reads, redactions, pagination failures, and page disappearances retain all prior
 *   evidence intact and queue inspection reviews without inferring withdrawal or deletion.
 * - Undated explicit exits are queued for review without inventing a date from `observed_at`.
 * - Out-of-order observations never roll back newer printed proof; same-date conflicts open a
 *   conflict review; target changes on an existing campaign open a reassignment review.
 * - Personal contact strings are rejected before persistence.
 * - Identical replay is a strict no-op (zero duplicates).
 */
export function appendCandidacyObservations(
  input: AppendCandidacyObservationsInput,
): AppendCandidacyObservationsResult {
  const validNow = IsoInstantSchema.parse(input.now);
  const nowDay = validNow.slice(0, 10);

  const earlyById = new Map<string, EarlyCandidacyEvidenceRecord>();
  for (const row of input.existingEarlyEvidence ?? []) {
    const valid = EarlyCandidacyEvidenceRecordSchema.parse(row);
    earlyById.set(valid.event_id, valid);
  }

  const statusById = new Map<string, CandidacyStatusEventRecord>();
  for (const row of input.existingStatusEvents ?? []) {
    const valid = CandidacyStatusEventRecordSchema.parse(row);
    statusById.set(valid.event_id, valid);
  }

  const newReviews: RegistrationEventReviewItem[] = [];
  let addedEarly = 0;
  let addedStatus = 0;
  let skippedDuplicates = 0;
  let rejectedPersonalData = 0;
  let retainedOnIncomplete = 0;
  let blockedNonBallotSources = 0;

  for (const obs of input.observations) {
    const validState = StateCodeSchema.parse(obs.state);
    const validObservedAt = IsoInstantSchema.parse(obs.observed_at);

    // 1. Host refusal always stops the host immediately without archive retry.
    if (obs.host_refused || obs.observation_kind === 'refused') {
      newReviews.push(
        makeReviewItem({
          kind: 'stop_host_and_switch_publisher',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: 'publisher refused access; stop host and switch to an authorized second source',
        }),
      );
      continue;
    }

    // 2. Zero-PII gate: reject observations carrying personal contact details before storage.
    if (observationPiiDetected(obs)) {
      rejectedPersonalData += 1;
      newReviews.push(
        makeReviewItem({
          kind: 'personal_data_rejected',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: null,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: 'observation rejected because a field contained personal contact data',
          discriminator: `${obs.source_id}|${obs.watch_key ?? ''}|${validObservedAt}`,
        }),
      );
      continue;
    }

    // 3. Temporal sanity check.
    const printedOn = obs.printed_on ?? null;
    const eventDate = obs.event_date ?? null;
    if (
      validObservedAt > validNow ||
      (printedOn !== null && isFuturePartialDate(printedOn, nowDay))
    ) {
      newReviews.push(
        makeReviewItem({
          kind: 'future_timestamp_quarantined',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: 'observation timestamp or printed date is in the future; quarantined',
        }),
      );
      continue;
    }

    // 4. Authority, rights, and scope verification.
    if (!obs.official || !obs.rights_verified || !obs.scope_checked) {
      newReviews.push(
        makeReviewItem({
          kind: 'unverified_scope_or_rights',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason:
            'observation lacks official authority, rights verification, or scope verification; quarantined',
        }),
      );
      continue;
    }

    // 5. Incomplete read / redaction / failed pagination / disappearance: retain ALL prior proof!
    if (INCOMPLETE_KIND_SET.has(obs.observation_kind)) {
      retainedOnIncomplete += 1;
      newReviews.push(
        makeReviewItem({
          kind: 'retain_proof_and_inspect',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: `incomplete or absent observation (${obs.observation_kind}); retained all prior evidence intact`,
          discriminator: `${obs.observation_kind}|${obs.source_id}|${obs.snapshot_pointer_id ?? ''}`,
        }),
      );
      continue;
    }

    // 6. Strict separation: early evidence or non-ballot source channels NEVER mutate ballot status.
    const isEarlyKind = EARLY_KIND_SET.has(obs.observation_kind);
    const isNonBallotChannel = NON_BALLOT_CHANNELS.has(obs.source_channel);

    if (isEarlyKind || isNonBallotChannel) {
      if (!isEarlyKind && isNonBallotChannel) {
        blockedNonBallotSources += 1;
        newReviews.push(
          makeReviewItem({
            kind: 'non_ballot_source_blocked',
            state: validState,
            host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
            site_key: obs.site_key ?? null,
            url: obs.source_url ?? null,
            pointer_id: obs.snapshot_pointer_id ?? null,
            watch_key: obs.watch_key ?? null,
            contest_anchor_key: obs.contest_anchor_key ?? null,
            authority_id: obs.authority_id,
            candidacy_id: obs.candidacy_id,
            edition_id: obs.edition_id ?? null,
            observed_at: validObservedAt,
            retained_prior_evidence: true,
            reason: `channel ${obs.source_channel} cannot emit explicit ballot status (${obs.observation_kind})`,
            discriminator: `${obs.source_channel}|${obs.observation_kind}|${obs.source_record_id ?? ''}`,
          }),
        );
        continue;
      }

      const earlyKind = EarlyEvidenceKindSchema.parse(obs.observation_kind);
      const possibleWatchKeys = uniqueSorted(obs.possible_watch_keys ?? []);
      const watchKey = obs.watch_key ?? null;
      const requiresPositionProof = watchKey === null || possibleWatchKeys.length > 1;

      if (watchKey === null && possibleWatchKeys.length === 0) {
        newReviews.push(
          makeReviewItem({
            kind: 'resolve_contest',
            state: validState,
            host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
            site_key: obs.site_key ?? null,
            url: obs.source_url ?? null,
            pointer_id: obs.snapshot_pointer_id ?? null,
            authority_id: obs.authority_id,
            candidacy_id: obs.candidacy_id,
            edition_id: obs.edition_id ?? null,
            observed_at: validObservedAt,
            retained_prior_evidence: true,
            reason: 'early candidacy observation has no resolved watch_key or possible_watch_keys',
            discriminator: `${earlyKind}|${obs.source_record_id ?? ''}`,
          }),
        );
        continue;
      }

      // Check campaign reassignment & date correction against existing records for the same campaign.
      const priorCampaignRows = [...earlyById.values()].filter(
        (row) =>
          row.authority_id === obs.authority_id &&
          row.state === validState &&
          row.cycle === obs.cycle &&
          row.candidacy_id === obs.candidacy_id,
      );

      const incomingTarget = obs.target_fingerprint ?? null;
      const targetConflict =
        incomingTarget !== null
          ? priorCampaignRows.find(
              (row) => row.target_fingerprint !== null && row.target_fingerprint !== incomingTarget,
            )
          : undefined;

      if (targetConflict !== undefined) {
        newReviews.push(
          makeReviewItem({
            kind: 'reassignment_review',
            state: validState,
            host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
            site_key: obs.site_key ?? null,
            url: obs.source_url ?? null,
            pointer_id: obs.snapshot_pointer_id ?? null,
            watch_key: watchKey ?? targetConflict.watch_key,
            contest_anchor_key: obs.contest_anchor_key ?? null,
            authority_id: obs.authority_id,
            candidacy_id: obs.candidacy_id,
            edition_id: obs.edition_id ?? null,
            observed_at: validObservedAt,
            retained_prior_evidence: true,
            reason:
              'existing campaign changed target office or jurisdiction; held for reassignment review without moving across offices',
            discriminator: `${targetConflict.target_fingerprint ?? ''}=>${incomingTarget ?? ''}`,
          }),
        );
        continue;
      }

      const dateConflict =
        eventDate !== null
          ? priorCampaignRows.find(
              (row) =>
                row.event_kind === earlyKind &&
                row.event_date !== null &&
                row.event_date !== eventDate,
            )
          : undefined;
      if (dateConflict !== undefined && eventDate !== null) {
        newReviews.push(
          makeReviewItem({
            kind: 'date_correction_review',
            state: validState,
            host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
            site_key: obs.site_key ?? null,
            url: obs.source_url ?? null,
            pointer_id: obs.snapshot_pointer_id ?? null,
            watch_key: watchKey ?? dateConflict.watch_key,
            contest_anchor_key: obs.contest_anchor_key ?? null,
            authority_id: obs.authority_id,
            candidacy_id: obs.candidacy_id,
            edition_id: obs.edition_id ?? null,
            observed_at: validObservedAt,
            retained_prior_evidence: true,
            reason: `conflicting ${earlyKind} date (${dateConflict.event_date ?? 'null'} vs ${eventDate}); held for correction review`,
            discriminator: `${earlyKind}|${dateConflict.event_date ?? ''}|${eventDate}`,
          }),
        );
        continue;
      }

      const isLeadOnly =
        earlyKind === 'announced' ||
        earlyKind === 'committee_renewal' ||
        !obs.explicit_action ||
        obs.source_channel === 'public_announcement' ||
        obs.source_channel === 'committee_filing';
      const policyDecision: 'separate early signal' | 'lead only' = isLeadOnly
        ? 'lead only'
        : 'separate early signal';

      const eventId = earlyEventId({
        authority_id: obs.authority_id,
        state: validState,
        cycle: obs.cycle,
        candidacy_id: obs.candidacy_id,
        watch_key: watchKey,
        possible_watch_keys: possibleWatchKeys,
        event_kind: earlyKind,
        event_date: eventDate,
        printed_on: printedOn,
        source_id: obs.source_id,
        source_record_id: obs.source_record_id ?? null,
        status_label: obs.status_label ?? null,
      });

      if (earlyById.has(eventId)) {
        skippedDuplicates += 1;
        continue;
      }

      const record = EarlyCandidacyEvidenceRecordSchema.parse({
        record_class: 'early_candidacy_evidence',
        event_id: eventId,
        candidacy_key: buildCandidacyKey({
          authority_id: obs.authority_id,
          state: validState,
          cycle: obs.cycle,
          candidacy_id: obs.candidacy_id,
          contest_anchor_key: obs.contest_anchor_key ?? null,
        }),
        authority_id: obs.authority_id,
        state: validState,
        cycle: obs.cycle,
        candidacy_id: obs.candidacy_id,
        person_key: obs.person_key ?? null,
        watch_key: watchKey,
        possible_watch_keys: possibleWatchKeys,
        requires_position_proof: requiresPositionProof,
        contest_anchor_key: obs.contest_anchor_key ?? null,
        target_fingerprint: incomingTarget,
        event_kind: earlyKind,
        source_channel: obs.source_channel,
        source_id: obs.source_id,
        source_record_id: obs.source_record_id ?? null,
        source_url: obs.source_url ?? null,
        snapshot_pointer_id: obs.snapshot_pointer_id ?? null,
        edition_id: obs.edition_id ?? null,
        event_date: eventDate,
        printed_on: printedOn,
        observed_at: validObservedAt,
        status_label: obs.status_label ?? null,
        candidate_label: obs.candidate_label ?? null,
        is_lead_only: isLeadOnly,
        creates_ballot_status: false,
        counts_as_filed: false,
        policy_decision: policyDecision,
      });

      earlyById.set(record.event_id, record);
      addedEarly += 1;
      continue;
    }

    // 7. Explicit election-authority status events.
    if (!EXPLICIT_STATUS_KIND_SET.has(obs.observation_kind)) {
      continue;
    }
    const statusKind = ExplicitStatusEventKindSchema.parse(obs.observation_kind);

    if (!obs.explicit_action) {
      newReviews.push(
        makeReviewItem({
          kind: 'hold_for_comparison',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: `non-explicit ${statusKind} observation stays lead-only and cannot change ballot status`,
          discriminator: `${statusKind}|non_explicit`,
        }),
      );
      continue;
    }

    if (!obs.watch_key || !obs.contest_anchor_key || !obs.election_date || !obs.election_kind) {
      newReviews.push(
        makeReviewItem({
          kind: 'resolve_contest',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key ?? null,
          contest_anchor_key: obs.contest_anchor_key ?? null,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: `explicit status event (${statusKind}) is missing exact watch_key, contest_anchor_key, election_date, or election_kind`,
          discriminator: `${statusKind}|missing_contest`,
        }),
      );
      continue;
    }

    // Only an explicit, applicable dated action may change a prior status.
    if (eventDate === null && printedOn === null) {
      newReviews.push(
        makeReviewItem({
          kind: EXIT_STATUS_KINDS.has(statusKind) ? 'undated_exit_review' : 'hold_for_comparison',
          state: validState,
          host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
          site_key: obs.site_key ?? null,
          url: obs.source_url ?? null,
          pointer_id: obs.snapshot_pointer_id ?? null,
          watch_key: obs.watch_key,
          contest_anchor_key: obs.contest_anchor_key,
          authority_id: obs.authority_id,
          candidacy_id: obs.candidacy_id,
          edition_id: obs.edition_id ?? null,
          observed_at: validObservedAt,
          retained_prior_evidence: true,
          reason: EXIT_STATUS_KINDS.has(statusKind)
            ? `undated explicit ${statusKind} retained for review without inventing a date or overriding prior status`
            : `undated ${statusKind} observation held for comparison`,
          discriminator: `${statusKind}|undated|${obs.status_label ?? ''}`,
        }),
      );
      continue;
    }

    const eventId = statusEventId({
      authority_id: obs.authority_id,
      state: validState,
      cycle: obs.cycle,
      candidacy_id: obs.candidacy_id,
      watch_key: obs.watch_key,
      contest_anchor_key: obs.contest_anchor_key,
      event_kind: statusKind,
      event_date: eventDate,
      printed_on: printedOn,
      effective_on: obs.effective_on ?? null,
      source_id: obs.source_id,
      source_record_id: obs.source_record_id ?? null,
    });

    if (statusById.has(eventId)) {
      skippedDuplicates += 1;
      continue;
    }

    // Check prior status events for this exact (watch_key, contest_anchor_key, candidacy_id).
    const priorForCandidacy = [...statusById.values()]
      .filter(
        (row) =>
          row.watch_key === obs.watch_key &&
          row.contest_anchor_key === obs.contest_anchor_key &&
          row.candidacy_id === obs.candidacy_id,
      )
      .sort(compareStatusEvents);

    const incomingPrinted = printedOn ?? eventDate;
    const latestPrior = priorForCandidacy[priorForCandidacy.length - 1];
    if (latestPrior !== undefined && incomingPrinted !== null) {
      const priorPrinted = latestPrior.printed_on ?? latestPrior.event_date;
      if (priorPrinted !== null) {
        const cmp = comparePartialDates(incomingPrinted, priorPrinted);
        if (cmp < 0) {
          newReviews.push(
            makeReviewItem({
              kind: 'hold_for_comparison',
              state: validState,
              host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
              site_key: obs.site_key ?? null,
              url: obs.source_url ?? null,
              pointer_id: obs.snapshot_pointer_id ?? null,
              watch_key: obs.watch_key,
              contest_anchor_key: obs.contest_anchor_key,
              authority_id: obs.authority_id,
              candidacy_id: obs.candidacy_id,
              edition_id: obs.edition_id ?? null,
              observed_at: validObservedAt,
              retained_prior_evidence: true,
              reason: `incoming ${statusKind} printed date (${incomingPrinted}) precedes latest recorded proof (${priorPrinted}); held for comparison`,
              discriminator: `${statusKind}|older|${incomingPrinted}|${priorPrinted}`,
            }),
          );
          continue;
        }
        if (cmp === 0 && latestPrior.event_kind !== statusKind) {
          newReviews.push(
            makeReviewItem({
              kind: 'resolve_conflict',
              state: validState,
              host: obs.host ?? (obs.source_url ? hostOfUrl(obs.source_url) : null),
              site_key: obs.site_key ?? null,
              url: obs.source_url ?? null,
              pointer_id: obs.snapshot_pointer_id ?? null,
              watch_key: obs.watch_key,
              contest_anchor_key: obs.contest_anchor_key,
              authority_id: obs.authority_id,
              candidacy_id: obs.candidacy_id,
              edition_id: obs.edition_id ?? null,
              observed_at: validObservedAt,
              retained_prior_evidence: true,
              reason: `same-day printed conflict on ${incomingPrinted}: prior ${latestPrior.event_kind} vs incoming ${statusKind}`,
              discriminator: `${incomingPrinted}|${latestPrior.event_kind}|${statusKind}`,
            }),
          );
          continue;
        }
      }
    }

    // Check if another candidate already exists in this contest (separate candidacy, never merge!).
    const otherContestCandidacyExists = [...statusById.values()].some(
      (row) =>
        row.watch_key === obs.watch_key &&
        row.contest_anchor_key === obs.contest_anchor_key &&
        row.candidacy_id !== obs.candidacy_id,
    );
    const decision: 'append candidate observation' | 'open separate candidacy' =
      priorForCandidacy.length === 0 && otherContestCandidacyExists && statusKind === 'filed'
        ? 'open separate candidacy'
        : 'append candidate observation';

    const statusRecord = CandidacyStatusEventRecordSchema.parse({
      record_class: 'explicit_status_event',
      event_id: eventId,
      candidacy_key: buildCandidacyKey({
        authority_id: obs.authority_id,
        state: validState,
        cycle: obs.cycle,
        candidacy_id: obs.candidacy_id,
        contest_anchor_key: obs.contest_anchor_key,
      }),
      authority_id: obs.authority_id,
      state: validState,
      cycle: obs.cycle,
      candidacy_id: obs.candidacy_id,
      person_key: obs.person_key ?? null,
      watch_key: obs.watch_key,
      contest_anchor_key: obs.contest_anchor_key,
      election_date: obs.election_date,
      election_kind: obs.election_kind,
      party_track: obs.party_track ?? null,
      term_kind: obs.term_kind ?? 'full',
      seat_structure: obs.seat_structure ?? 'at_large_pool',
      division_key: obs.division_key ?? null,
      event_kind: statusKind,
      source_channel: obs.source_channel,
      source_id: obs.source_id,
      source_record_id: obs.source_record_id ?? null,
      source_url: obs.source_url ?? null,
      snapshot_pointer_id: obs.snapshot_pointer_id ?? null,
      edition_id: obs.edition_id ?? null,
      event_date: eventDate,
      printed_on: printedOn,
      effective_on: obs.effective_on ?? null,
      observed_at: validObservedAt,
      status_label: obs.status_label ?? null,
      candidate_label: obs.candidate_label ?? null,
      explicit_action: true,
      policy_decision: decision,
    });

    statusById.set(statusRecord.event_id, statusRecord);
    addedStatus += 1;
  }

  const mergedReviews = mergeReviews(input.existingReviews ?? [], newReviews);

  return {
    earlyEvidence: [...earlyById.values()].sort(compareEarlyEvidence),
    statusEvents: [...statusById.values()].sort(compareStatusEvents),
    reviews: mergedReviews.reviews,
    counts: {
      addedEarly,
      addedStatus,
      addedReviews: mergedReviews.added,
      skippedDuplicates,
      rejectedPersonalData,
      retainedOnIncomplete,
      blockedNonBallotSources,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Reconcile first published appearance & missing observations after the next complete edition

function reconciliationKeyFor(input: {
  readonly authority_id: string;
  readonly state: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly watch_key: string | null;
  readonly contest_anchor_key: string | null;
}): string {
  return [
    input.state,
    input.watch_key ?? 'unplaced',
    input.contest_anchor_key ?? 'no_contest',
    input.authority_id,
    input.cycle,
    input.candidacy_id,
  ].join('|');
}

/**
 * Reconciles observed early candidacy evidence and explicit status events against the next
 * published edition:
 * - Records monotonic `first_published_edition_id`, `first_published_at`, and publication latency
 *   on first appearance (preserved unchanged on replay or later editions).
 * - Defers missing-observation marking whenever `edition_complete === false` (retaining all prior
 *   evidence with zero silent deletion).
 * - Flags active candidacies absent from a complete next edition (and marks them overdue beyond
 *   `missingObservationSlaHours`, default 24 hours) while retaining all prior evidence.
 * - Flags duplicate entrants in published edition rows without duplicating reconciliation records.
 * - Blocks midnight promotion when a winner claim is uncertified, unqualified, or has a future
 *   effective date.
 * - Never infers vacancy from an empty source list.
 */
export function reconcileCandidacyEdition(
  input: ReconcileCandidacyEditionInput,
): ReconcileCandidacyEditionResult {
  const validNow = IsoInstantSchema.parse(input.now);
  const nowDay = validNow.slice(0, 10);
  const validPublishedAt = IsoInstantSchema.parse(input.edition_published_at);
  const slaMs =
    (input.missingObservationSlaHours ?? DEFAULT_MISSING_OBSERVATION_SLA_HOURS) * 3_600_000;

  const previousByKey = new Map<string, CandidacyReconciliationRecord>();
  for (const prev of input.previousReconciliation ?? []) {
    const valid = CandidacyReconciliationRecordSchema.parse(prev);
    previousByKey.set(valid.reconciliation_key, valid);
  }

  const newReviews: RegistrationEventReviewItem[] = [];

  if (!input.edition_complete) {
    newReviews.push(
      makeReviewItem({
        kind: 'incomplete_edition_deferred',
        state:
          input.statusEvents[0]?.state ??
          input.earlyEvidence[0]?.state ??
          input.publishedCandidates[0]?.state ??
          'US',
        edition_id: input.edition_id,
        observed_at: validPublishedAt,
        retained_prior_evidence: true,
        reason:
          'edition is incomplete (partial read, failed pagination, or redaction); retained all prior evidence and deferred missing-observation checks',
        discriminator: input.edition_id,
      }),
    );
  }

  // Group published candidates and detect duplicate entrants.
  const publishedByKey = new Map<string, PublishedEditionCandidate>();
  const publishedByCampaign = new Map<string, PublishedEditionCandidate>();
  let duplicateEntrants = 0;

  for (const pub of input.publishedCandidates) {
    const validState = StateCodeSchema.parse(pub.state);
    const key = reconciliationKeyFor({
      authority_id: pub.authority_id,
      state: validState,
      cycle: pub.cycle,
      candidacy_id: pub.candidacy_id,
      watch_key: pub.watch_key,
      contest_anchor_key: pub.contest_anchor_key,
    });
    if (publishedByKey.has(key)) {
      duplicateEntrants += 1;
      newReviews.push(
        makeReviewItem({
          kind: 'duplicate_entrant_review',
          state: validState,
          watch_key: pub.watch_key,
          contest_anchor_key: pub.contest_anchor_key,
          authority_id: pub.authority_id,
          candidacy_id: pub.candidacy_id,
          edition_id: input.edition_id,
          observed_at: validPublishedAt,
          retained_prior_evidence: true,
          reason: `duplicate published entrant detected for candidacy ${pub.candidacy_id} in edition ${input.edition_id}`,
          discriminator: `${input.edition_id}|duplicate`,
        }),
      );
      continue;
    }
    publishedByKey.set(key, pub);
    publishedByCampaign.set(
      `${validState}|${pub.authority_id}|${pub.cycle}|${pub.candidacy_id}`,
      pub,
    );
  }

  // Group all known candidacies from statusEvents, earlyEvidence, and publishedCandidates.
  type CandidacyAggregate = {
    readonly key: string;
    readonly state: string;
    readonly watch_key: string | null;
    readonly possible_watch_keys: string[];
    readonly contest_anchor_key: string | null;
    readonly authority_id: string;
    readonly cycle: string;
    readonly candidacy_id: string;
    readonly earlyRows: EarlyCandidacyEvidenceRecord[];
    readonly statusRows: CandidacyStatusEventRecord[];
  };

  const aggregates = new Map<string, CandidacyAggregate>();

  const ensureAggregate = (meta: {
    readonly state: string;
    readonly watch_key: string | null;
    readonly possible_watch_keys?: readonly string[];
    readonly contest_anchor_key: string | null;
    readonly authority_id: string;
    readonly cycle: string;
    readonly candidacy_id: string;
  }): CandidacyAggregate => {
    const key = reconciliationKeyFor(meta);
    let agg = aggregates.get(key);
    if (agg === undefined) {
      agg = {
        key,
        state: meta.state,
        watch_key: meta.watch_key,
        possible_watch_keys: uniqueSorted(meta.possible_watch_keys ?? []),
        contest_anchor_key: meta.contest_anchor_key,
        authority_id: meta.authority_id,
        cycle: meta.cycle,
        candidacy_id: meta.candidacy_id,
        earlyRows: [],
        statusRows: [],
      };
      aggregates.set(key, agg);
    } else if (meta.possible_watch_keys && meta.possible_watch_keys.length > 0) {
      agg.possible_watch_keys.splice(
        0,
        agg.possible_watch_keys.length,
        ...uniqueSorted([...agg.possible_watch_keys, ...meta.possible_watch_keys]),
      );
    }
    return agg;
  };

  for (const row of input.statusEvents) {
    const valid = CandidacyStatusEventRecordSchema.parse(row);
    const agg = ensureAggregate({
      state: valid.state,
      watch_key: valid.watch_key,
      contest_anchor_key: valid.contest_anchor_key,
      authority_id: valid.authority_id,
      cycle: valid.cycle,
      candidacy_id: valid.candidacy_id,
    });
    agg.statusRows.push(valid);
  }

  for (const row of input.earlyEvidence) {
    const valid = EarlyCandidacyEvidenceRecordSchema.parse(row);
    // Attach early evidence to an existing status aggregate for the same (authority, cycle, candidacy, watch_key) if present.
    const existingStatusAgg = [...aggregates.values()].find(
      (agg) =>
        agg.state === valid.state &&
        agg.authority_id === valid.authority_id &&
        agg.cycle === valid.cycle &&
        agg.candidacy_id === valid.candidacy_id &&
        (valid.contest_anchor_key === null ||
          agg.contest_anchor_key === valid.contest_anchor_key) &&
        (valid.watch_key === null || agg.watch_key === valid.watch_key),
    );
    if (existingStatusAgg !== undefined) {
      existingStatusAgg.earlyRows.push(valid);
    } else {
      const agg = ensureAggregate({
        state: valid.state,
        watch_key: valid.watch_key,
        possible_watch_keys: valid.possible_watch_keys,
        contest_anchor_key: valid.contest_anchor_key,
        authority_id: valid.authority_id,
        cycle: valid.cycle,
        candidacy_id: valid.candidacy_id,
      });
      agg.earlyRows.push(valid);
    }
  }

  for (const pub of publishedByKey.values()) {
    const key = reconciliationKeyFor({
      authority_id: pub.authority_id,
      state: pub.state,
      cycle: pub.cycle,
      candidacy_id: pub.candidacy_id,
      watch_key: pub.watch_key,
      contest_anchor_key: pub.contest_anchor_key,
    });
    if (!aggregates.has(key)) {
      ensureAggregate({
        state: pub.state,
        watch_key: pub.watch_key,
        contest_anchor_key: pub.contest_anchor_key,
        authority_id: pub.authority_id,
        cycle: pub.cycle,
        candidacy_id: pub.candidacy_id,
      });
    }
  }

  const records: CandidacyReconciliationRecord[] = [];
  let newlyPublished = 0;
  let publishedMatched = 0;
  let earlyUnplaced = 0;
  let missingFromEdition = 0;
  let missingOverdue = 0;
  let deferredIncomplete = 0;
  let midnightPromotionsBlocked = 0;

  for (const agg of aggregates.values()) {
    agg.earlyRows.sort(compareEarlyEvidence);
    agg.statusRows.sort(compareStatusEvents);

    const prev = previousByKey.get(agg.key);
    const latestEarly = agg.earlyRows[agg.earlyRows.length - 1] ?? null;
    const latestStatus = agg.statusRows[agg.statusRows.length - 1] ?? null;

    const observedTimes = [
      ...agg.earlyRows.map((row) => row.observed_at),
      ...agg.statusRows.map((row) => row.observed_at),
      ...(prev !== undefined ? [prev.earliest_observed_at, prev.latest_observed_at] : []),
    ].sort(byteOrder);

    const earliestObservedAt = observedTimes[0] ?? validPublishedAt;
    const latestObservedAt = observedTimes[observedTimes.length - 1] ?? validPublishedAt;

    const exactPub = publishedByKey.get(agg.key);
    const campaignPub =
      exactPub ??
      (agg.contest_anchor_key === null
        ? publishedByCampaign.get(
            `${agg.state}|${agg.authority_id}|${agg.cycle}|${agg.candidacy_id}`,
          )
        : undefined);

    const isExplicitExit = latestStatus !== null && EXIT_STATUS_KINDS.has(latestStatus.event_kind);

    let firstPublishedEditionId = prev?.first_published_edition_id ?? null;
    let firstPublishedAt = prev?.first_published_at ?? null;
    let latestPublishedEditionId = prev?.latest_published_edition_id ?? null;
    let latestPublishedAt = prev?.latest_published_at ?? null;
    let publishedStatus: string | null = prev?.published_status ?? null;
    let status: CandidacyReconciliationRecord['status'];
    let silentDeletionBlocked = false;
    let promotedToBallot = false;
    let promotedToHolder = false;
    let midnightPromotionBlocked = false;

    if (campaignPub !== undefined) {
      publishedStatus = campaignPub.published_status;
      latestPublishedEditionId = input.edition_id;
      latestPublishedAt = validPublishedAt;
      if (firstPublishedEditionId === null) {
        firstPublishedEditionId = input.edition_id;
        firstPublishedAt = validPublishedAt;
        newlyPublished += 1;
      }

      // Check midnight-promotion guard on any winner claim.
      const isWinnerClaim =
        campaignPub.is_winner_claim === true ||
        campaignPub.published_status === 'winner' ||
        campaignPub.published_status === 'elected';
      const futureEffective =
        campaignPub.effective_on !== undefined &&
        campaignPub.effective_on !== null &&
        campaignPub.effective_on > nowDay;
      const unqualifiedOrUncertified =
        campaignPub.qualified === false || campaignPub.certified === false;

      if (
        isWinnerClaim &&
        (futureEffective || unqualifiedOrUncertified || !campaignPub.effective_on)
      ) {
        status = 'winner_pending';
        promotedToHolder = false;
        midnightPromotionBlocked = true;
        midnightPromotionsBlocked += 1;
        newReviews.push(
          makeReviewItem({
            kind: 'winner_pending_review',
            state: agg.state,
            watch_key: agg.watch_key,
            contest_anchor_key: agg.contest_anchor_key,
            authority_id: agg.authority_id,
            candidacy_id: agg.candidacy_id,
            edition_id: input.edition_id,
            observed_at: validPublishedAt,
            retained_prior_evidence: true,
            reason:
              'winner claim held as winner_pending until certification, qualification, and effective date are met',
            discriminator: `${input.edition_id}|winner_pending`,
          }),
        );
      } else if (isWinnerClaim) {
        status = 'published_matched';
        promotedToBallot = true;
        promotedToHolder = true;
        publishedMatched += 1;
      } else if (latestStatus !== null) {
        status = 'published_matched';
        promotedToBallot = !isExplicitExit;
        publishedMatched += 1;
      } else if (latestEarly !== null) {
        status = 'early_signal_matched_to_ballot';
        promotedToBallot = false;
        publishedMatched += 1;
      } else {
        status = 'published_without_prior_event';
        promotedToBallot = true;
      }
    } else if (!input.edition_complete) {
      status = 'deferred_incomplete_edition';
      silentDeletionBlocked = latestStatus !== null && !isExplicitExit;
      deferredIncomplete += 1;
    } else if (isExplicitExit) {
      status = 'explicit_exit_reconciled';
    } else if (latestStatus !== null) {
      // Active explicit candidacy missing from a complete edition: retain evidence, never silently delete!
      const elapsedMs = Date.parse(validNow) - Date.parse(latestObservedAt);
      const isOverdue = !Number.isNaN(elapsedMs) && elapsedMs > slaMs;
      status = isOverdue ? 'missing_from_edition_overdue' : 'missing_from_edition';
      silentDeletionBlocked = true;
      missingFromEdition += 1;
      if (isOverdue) {
        missingOverdue += 1;
      }
      newReviews.push(
        makeReviewItem({
          kind: 'missing_published_observation',
          state: agg.state,
          watch_key: agg.watch_key,
          contest_anchor_key: agg.contest_anchor_key,
          authority_id: agg.authority_id,
          candidacy_id: agg.candidacy_id,
          edition_id: input.edition_id,
          observed_at: validPublishedAt,
          overdue: isOverdue,
          retained_prior_evidence: true,
          reason: isOverdue
            ? `active candidacy (${latestStatus.event_kind}) absent from complete edition ${input.edition_id} beyond SLA; retained without deletion`
            : `active candidacy (${latestStatus.event_kind}) absent from complete edition ${input.edition_id}; retained without deletion`,
          discriminator: `${input.edition_id}|missing`,
        }),
      );
    } else {
      // Early signal only (never auto-promoted to ballot status).
      status = 'early_signal_unplaced';
      earlyUnplaced += 1;
    }

    const latencySeconds =
      firstPublishedAt !== null && firstPublishedAt >= earliestObservedAt
        ? Math.max(
            0,
            Math.round((Date.parse(firstPublishedAt) - Date.parse(earliestObservedAt)) / 1000),
          )
        : null;

    records.push(
      CandidacyReconciliationRecordSchema.parse({
        reconciliation_key: agg.key,
        state: agg.state,
        watch_key: agg.watch_key,
        possible_watch_keys: agg.possible_watch_keys,
        contest_anchor_key: agg.contest_anchor_key,
        authority_id: agg.authority_id,
        cycle: agg.cycle,
        candidacy_id: agg.candidacy_id,
        earliest_observed_at: earliestObservedAt,
        latest_observed_at: latestObservedAt,
        latest_early_kind: latestEarly?.event_kind ?? null,
        latest_explicit_status: latestStatus?.event_kind ?? null,
        published_status: publishedStatus,
        first_published_edition_id: firstPublishedEditionId,
        first_published_at: firstPublishedAt,
        latest_published_edition_id: latestPublishedEditionId,
        latest_published_at: latestPublishedAt,
        publication_latency_seconds: latencySeconds,
        status,
        retained_in_evidence: true,
        silent_deletion_blocked: silentDeletionBlocked,
        promoted_to_ballot: promotedToBallot,
        promoted_to_holder: promotedToHolder,
        midnight_promotion_blocked: midnightPromotionBlocked,
        unopposed_inferred: false,
      }),
    );
  }

  // Reconcile empty source lists without ever inferring vacancy.
  const emptyContests: EmptyContestReconciliation[] = [];
  for (const empty of input.emptySourceContests ?? []) {
    const validState = StateCodeSchema.parse(empty.state);
    const certifiedNoFiling =
      empty.all_tracks_closed &&
      empty.no_filing_certificate_present &&
      empty.no_filing_certificate_date !== undefined &&
      empty.no_filing_certificate_date !== null;
    const item = EmptyContestReconciliationSchema.parse({
      state: validState,
      watch_key: empty.watch_key,
      contest_anchor_key: empty.contest_anchor_key,
      edition_id: input.edition_id,
      observed_at: validPublishedAt,
      all_tracks_closed: empty.all_tracks_closed,
      no_filing_certificate_present: empty.no_filing_certificate_present,
      no_filing_certificate_date: empty.no_filing_certificate_date ?? null,
      inferred_vacancy: false,
      status: certifiedNoFiling ? 'explicit_no_filing_certified' : 'empty_list_retained_for_review',
    });
    emptyContests.push(item);
    if (!certifiedNoFiling) {
      newReviews.push(
        makeReviewItem({
          kind: 'empty_source_list_review',
          state: validState,
          watch_key: empty.watch_key,
          contest_anchor_key: empty.contest_anchor_key,
          edition_id: input.edition_id,
          observed_at: validPublishedAt,
          retained_prior_evidence: true,
          reason:
            'empty source candidate list never proves nobody filed and never asserts vacancy; retained for review',
          discriminator: `${input.edition_id}|empty_source`,
        }),
      );
    }
  }

  emptyContests.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.watch_key, b.watch_key) ||
      byteOrder(a.contest_anchor_key, b.contest_anchor_key),
  );

  const sortedRecords = records.sort(compareReconciliation);
  const mergedReviews = mergeReviews(input.existingReviews ?? [], newReviews);

  return {
    records: sortedRecords,
    emptyContests,
    reviews: mergedReviews.reviews,
    counts: {
      total: sortedRecords.length,
      newlyPublished,
      publishedMatched,
      earlyUnplaced,
      missingFromEdition,
      missingOverdue,
      deferredIncomplete,
      duplicateEntrants,
      midnightPromotionsBlocked,
      emptyContestsRetained: emptyContests.length,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Summary & invariant verification

export function summarizeRegistrationEvents(state: {
  readonly workItems: readonly PerRaceExtractionWorkItem[];
  readonly earlyEvidence: readonly EarlyCandidacyEvidenceRecord[];
  readonly statusEvents: readonly CandidacyStatusEventRecord[];
  readonly reconciliation: readonly CandidacyReconciliationRecord[];
  readonly reviews: readonly RegistrationEventReviewItem[];
}): RegistrationEventsSummary {
  return {
    work_items: state.workItems.length,
    missing_adapter_work: state.workItems.filter(
      (item) => item.assignment_status === 'missing_adapter',
    ).length,
    baseline_work: state.workItems.filter((item) => item.is_baseline).length,
    disappearance_inspection_work: state.workItems.filter(
      (item) => item.work_action === 'retain_proof_and_inspect',
    ).length,
    early_evidence_records: state.earlyEvidence.length,
    explicit_status_events: state.statusEvents.length,
    reconciliation_records: state.reconciliation.length,
    missing_from_edition_records: state.reconciliation.filter(
      (row) =>
        row.status === 'missing_from_edition' || row.status === 'missing_from_edition_overdue',
    ).length,
    review_items: state.reviews.length,
  };
}

/** Verifies every structural, separation, zero-PII, idempotency, and policy invariant. */
export function verifyRegistrationEventsInvariants(state: {
  readonly workItems: readonly PerRaceExtractionWorkItem[];
  readonly earlyEvidence: readonly EarlyCandidacyEvidenceRecord[];
  readonly statusEvents: readonly CandidacyStatusEventRecord[];
  readonly reconciliation: readonly CandidacyReconciliationRecord[];
  readonly emptyContests?: readonly EmptyContestReconciliation[];
  readonly reviews: readonly RegistrationEventReviewItem[];
}): RegistrationEventsAuditResult {
  const failures: string[] = [];

  const seenWorkIds = new Set<string>();
  const refusedHosts = new Set(
    state.reviews
      .filter((review) => review.kind === 'stop_host_and_switch_publisher' && review.host !== null)
      .map((review) => `${review.state}\n${review.host ?? ''}`),
  );

  for (const item of state.workItems) {
    const parsed = PerRaceExtractionWorkItemSchema.safeParse(item);
    if (!parsed.success) {
      failures.push(`invalid work item ${item.work_id}: ${parsed.error.issues[0]?.message ?? ''}`);
    }
    if (seenWorkIds.has(item.work_id)) {
      failures.push(`duplicate work_id: ${item.work_id}`);
    }
    seenWorkIds.add(item.work_id);
    if (refusedHosts.has(`${item.state}\n${item.host}`)) {
      failures.push(`refused host still has queued work: ${item.host}`);
    }
    if (containsPersonalContact(item)) {
      failures.push(`personal contact leaked into work item: ${item.work_id}`);
    }
  }

  const seenEarlyIds = new Set<string>();
  for (const row of state.earlyEvidence) {
    const parsed = EarlyCandidacyEvidenceRecordSchema.safeParse(row);
    if (!parsed.success) {
      failures.push(
        `invalid early evidence ${row.event_id}: ${parsed.error.issues[0]?.message ?? ''}`,
      );
    }
    if (seenEarlyIds.has(row.event_id)) {
      failures.push(`duplicate early event_id: ${row.event_id}`);
    }
    seenEarlyIds.add(row.event_id);
    if (containsPersonalContact(row)) {
      failures.push(`personal contact leaked into early evidence: ${row.event_id}`);
    }
  }

  const seenStatusIds = new Set<string>();
  for (const row of state.statusEvents) {
    const parsed = CandidacyStatusEventRecordSchema.safeParse(row);
    if (!parsed.success) {
      failures.push(
        `invalid status event ${row.event_id}: ${parsed.error.issues[0]?.message ?? ''}`,
      );
    }
    if (seenStatusIds.has(row.event_id)) {
      failures.push(`duplicate status event_id: ${row.event_id}`);
    }
    seenStatusIds.add(row.event_id);
    if (containsPersonalContact(row)) {
      failures.push(`personal contact leaked into status event: ${row.event_id}`);
    }
  }

  const seenReconcileKeys = new Set<string>();
  for (const row of state.reconciliation) {
    const parsed = CandidacyReconciliationRecordSchema.safeParse(row);
    if (!parsed.success) {
      failures.push(
        `invalid reconciliation record ${row.reconciliation_key}: ${parsed.error.issues[0]?.message ?? ''}`,
      );
    }
    if (seenReconcileKeys.has(row.reconciliation_key)) {
      failures.push(`duplicate reconciliation_key: ${row.reconciliation_key}`);
    }
    seenReconcileKeys.add(row.reconciliation_key);
    if (containsPersonalContact(row)) {
      failures.push(`personal contact leaked into reconciliation: ${row.reconciliation_key}`);
    }
  }

  for (const empty of state.emptyContests ?? []) {
    const parsed = EmptyContestReconciliationSchema.safeParse(empty);
    if (!parsed.success) {
      failures.push(
        `invalid empty contest reconciliation ${empty.contest_anchor_key}: ${parsed.error.issues[0]?.message ?? ''}`,
      );
    }
  }

  const seenReviewIds = new Set<string>();
  for (const review of state.reviews) {
    const parsed = RegistrationEventReviewItemSchema.safeParse(review);
    if (!parsed.success) {
      failures.push(
        `invalid review item ${review.review_id}: ${parsed.error.issues[0]?.message ?? ''}`,
      );
    }
    if (seenReviewIds.has(review.review_id)) {
      failures.push(`duplicate review_id: ${review.review_id}`);
    }
    seenReviewIds.add(review.review_id);
    if (containsPersonalContact(review)) {
      failures.push(`personal contact leaked into review item: ${review.review_id}`);
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary: summarizeRegistrationEvents(state),
  };
}
