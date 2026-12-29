// Serving-boundary verification for durable office watch records (shadow mode): attaches the
// earliest due source and accepted edition to each monitored field watch, computes strict edition
// latency (leaving missing timestamps or missing page receipts strictly unknown/null), compares
// evidence, placement, accepted edition, and served public page separately by durable office
// identity, guards multi-seat boards, oath timing, returning incumbents, and within-term
// vacancies, and emits structured operator silence cases when evidence stalls despite HTTP reads.
import {
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  SlugSchema,
  SourceKeySchema,
  looksPersonal,
} from '@citizenrun/shared';
import { z } from 'zod';
import {
  OFFICE_WATCH_FIELDS,
  OfficeWatchFieldNameSchema,
  PartialIsoDateSchema,
  RouteUrlSchema,
  WatchProofSchema,
  buildSlugLookup,
  effectiveFieldReviewDays,
  emptyWatchProof,
  mergeWatchProof,
  normalizePublisher,
  normalizeWatchProof,
} from '../stages/derive/office-watch.ts';
import type {
  FieldWatch,
  OfficeWatchFieldName,
  OfficeWatchRecord,
  WatchProof,
} from '../stages/derive/office-watch.ts';
import { byteOrder } from '../stages/derive/output.ts';
import type { CheckResult } from './checks.ts';

/** Check name exposed when converting a boundary verification report into a bundle CheckResult. */
export const OFFICE_WATCH_BOUNDARY_CHECK = 'office_watch_serving_boundary';

/** Shadow-mode output file names for boundary verification reports and operator review cases. */
export const OFFICE_WATCH_CHECK_FILES = {
  report: 'office_watch_boundary_report',
  operatorCases: 'office_watch_operator_cases',
} as const;

const DETAIL_MAX = 2000;
const FIRST_REPORTED = 5;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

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

function cut(detail: string): string {
  const text = detail === '' ? 'none' : detail;
  return text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 3)}...`;
}

function roundHours(ms: number): number {
  return Math.round((ms / MS_PER_HOUR) * 100) / 100;
}

function roundDays(ms: number): number {
  return Math.round((ms / MS_PER_DAY) * 100) / 100;
}

function addDaysIso(instant: string, days: number): string {
  const ms = Date.parse(instant);
  return new Date(ms + days * MS_PER_DAY).toISOString();
}

function isExactIsoDay(value: string | null | undefined): value is string {
  if (value === null || value === undefined) return false;
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.test(value);
}

/** Current holder representation at any pipeline or serving layer. */
export const HolderFactSchema = z.strictObject({
  person_key: SourceKeySchema,
  seat_id: cleanText(100).nullable(),
  since: IsoDateSchema.nullable(),
  term_end: PartialIsoDateSchema.nullable(),
  term_ended_on: IsoDateSchema.nullable(),
  re_elected: z.boolean(),
  status: z.enum(['current', 'holdover', 'stale_holdover']),
  transition_hold_active: z.boolean(),
});
export type HolderFact = z.infer<typeof HolderFactSchema>;

/** Historical holder fact preserved with an explicit end date after departure or replacement. */
export const HistoricalHolderFactSchema = z.strictObject({
  person_key: SourceKeySchema,
  seat_id: cleanText(100).nullable(),
  since: IsoDateSchema.nullable(),
  term_ended_on: IsoDateSchema.nullable(),
  reason: z.enum(['term_expired', 'vacated', 'replaced', 'other']).nullable(),
});
export type HistoricalHolderFact = z.infer<typeof HistoricalHolderFactSchema>;

/** Vacancy observation at a layer; `vacant_since === null` represents an undated vacancy claim. */
export const VacancyFactSchema = z.strictObject({
  seat_id: cleanText(100).nullable(),
  vacant_since: IsoDateSchema.nullable(),
  authority: cleanText(200).nullable(),
});
export type VacancyFact = z.infer<typeof VacancyFactSchema>;

/** Incoming certified winner tracked separately from current officeholders until effective/sworn. */
export const PendingWinnerFactSchema = z.strictObject({
  person_key: SourceKeySchema,
  result_key: SourceKeySchema,
  election_date: IsoDateSchema,
  takes_office_on: IsoDateSchema.nullable(),
  oath_required: z.boolean(),
  oath_recorded_on: IsoDateSchema.nullable(),
  oath_recorded_local_at: cleanText(40).nullable(),
  roll_observed_local_at: cleanText(40).nullable(),
  seat_id: cleanText(100).nullable(),
  re_elected: z.boolean(),
});
export type PendingWinnerFact = z.infer<typeof PendingWinnerFactSchema>;

/** Normalized claim value observed at one of the four verification layers. */
export const LayerFactValueSchema = z.strictObject({
  value_digest: cleanText(500).nullable(),
  holders: z.array(HolderFactSchema),
  historical_holders: z.array(HistoricalHolderFactSchema),
  vacancies: z.array(VacancyFactSchema),
  pending_winners: z.array(PendingWinnerFactSchema),
  suppressed_current_service: z.boolean(),
  unknown_state_preserved: z.boolean(),
  is_partial_list: z.boolean(),
  undated_disappearance: z.boolean(),
});
export type LayerFactValue = z.infer<typeof LayerFactValueSchema>;

export type HolderFactInput = {
  readonly person_key: string;
  readonly seat_id?: string | null | undefined;
  readonly since?: string | null | undefined;
  readonly term_end?: string | null | undefined;
  readonly term_ended_on?: string | null | undefined;
  readonly re_elected?: boolean | undefined;
  readonly status?: 'current' | 'holdover' | 'stale_holdover' | undefined;
  readonly transition_hold_active?: boolean | undefined;
};

export type HistoricalHolderFactInput = {
  readonly person_key: string;
  readonly seat_id?: string | null | undefined;
  readonly since?: string | null | undefined;
  readonly term_ended_on?: string | null | undefined;
  readonly reason?: 'term_expired' | 'vacated' | 'replaced' | 'other' | null | undefined;
};

export type VacancyFactInput = {
  readonly seat_id?: string | null | undefined;
  readonly vacant_since?: string | null | undefined;
  readonly authority?: string | null | undefined;
};

export type PendingWinnerFactInput = {
  readonly person_key: string;
  readonly result_key: string;
  readonly election_date: string;
  readonly takes_office_on: string | null;
  readonly oath_required?: boolean | undefined;
  readonly oath_recorded_on?: string | null | undefined;
  readonly oath_recorded_local_at?: string | null | undefined;
  readonly roll_observed_local_at?: string | null | undefined;
  readonly seat_id?: string | null | undefined;
  readonly re_elected?: boolean | undefined;
};

export type LayerFactValueInput = {
  readonly value_digest?: string | null | undefined;
  readonly holders?: readonly HolderFactInput[] | undefined;
  readonly historical_holders?: readonly HistoricalHolderFactInput[] | undefined;
  readonly vacancies?: readonly VacancyFactInput[] | undefined;
  readonly pending_winners?: readonly PendingWinnerFactInput[] | undefined;
  readonly suppressed_current_service?: boolean | undefined;
  readonly unknown_state_preserved?: boolean | undefined;
  readonly is_partial_list?: boolean | undefined;
  readonly undated_disappearance?: boolean | undefined;
};

/** Layer 1: source evidence observation captured from an official publisher or register. */
export type SourceEvidenceObservation = {
  readonly office_lookup: string;
  readonly field: OfficeWatchFieldName;
  readonly source_url?: string | null | undefined;
  readonly route_key?: string | null | undefined;
  readonly publisher?: string | null | undefined;
  readonly content_hash?: string | null | undefined;
  readonly http_status?: number | null | undefined;
  readonly fetched_at?: string | null | undefined;
  readonly seen_at?: string | null | undefined;
  /** Claim-block printed date; never renewed by an unchanged content hash or fetched date. */
  readonly printed_on?: string | null | undefined;
  /** Exact ISO instant of source publication when available. */
  readonly source_published_at?: string | null | undefined;
  readonly effective_on?: string | null | undefined;
  readonly certified_on?: string | null | undefined;
  readonly oath_recorded_on?: string | null | undefined;
  readonly oath_recorded_local_at?: string | null | undefined;
  readonly roll_observed_local_at?: string | null | undefined;
  readonly extraction_succeeded?: boolean | undefined;
  readonly last_successful_extraction_at?: string | null | undefined;
  readonly competing_source_url?: string | null | undefined;
  readonly successful_read_count?: number | undefined;
  readonly quote?: string | null | undefined;
  readonly rule_citation?: string | null | undefined;
  readonly printed_on_derived_from_fetch?: boolean | undefined;
  readonly baseline_holders?: readonly HolderFactInput[] | undefined;
  readonly fact?: LayerFactValueInput | undefined;
};

/** Layer 2: placement output from stage 9 / stage 10. */
export type PlacementObservation = {
  readonly office_lookup: string;
  readonly field: OfficeWatchFieldName;
  readonly placed_at: string | null;
  readonly stage?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly printed_on?: string | null | undefined;
  readonly content_hash?: string | null | undefined;
  readonly held_reason?: string | null | undefined;
  readonly fact?: LayerFactValueInput | undefined;
};

/** Layer 3: accepted bundle edition observation. */
export type AcceptedEditionObservation = {
  readonly office_lookup: string;
  readonly field: OfficeWatchFieldName;
  readonly edition_version: string | null;
  readonly published_at: string | null;
  readonly accepted?: boolean | undefined;
  readonly source_url?: string | null | undefined;
  readonly printed_on?: string | null | undefined;
  readonly content_hash?: string | null | undefined;
  readonly fact?: LayerFactValueInput | undefined;
};

/** Layer 4: serving receipt observed directly from the public page. */
export type ServedPageReceipt = {
  readonly office_lookup: string;
  readonly field: OfficeWatchFieldName;
  readonly slug?: string | null | undefined;
  readonly page_url?: string | null | undefined;
  readonly edition_version: string | null;
  readonly page_observed_at: string | null;
  readonly http_status?: number | null | undefined;
  readonly fact?: LayerFactValueInput | undefined;
};

export const BoundaryDiscrepancyCodeSchema = z.enum([
  'evidence_unplaced',
  'placement_unbundled',
  'bundle_unserved',
  'served_stale_after_edition',
  'missing_page_receipt',
  'edition_not_accepted',
  'edition_target_overdue',
  'unchanged_download_printed_proof_attempt',
  'undated_evidence_review',
  'evidence_stalled_despite_successful_reads',
  'silence_threshold_exceeded',
  'whole_board_replaced_for_single_winner',
  'unaffected_seats_dropped',
  'premature_midnight_promotion',
  'promoted_before_oath',
  'pending_winner_dropped',
  'returning_member_misclassified_as_holdover',
  'duplicate_returning_identity',
  'returning_member_dropped',
  'outgoing_holder_not_cleared',
  'unsupported_current_service_after_vacancy',
  'historical_fact_erased_on_vacancy',
  'historical_fact_undated',
  'inferred_vacancy_from_undated_disappearance',
  'unknown_state_erased',
]);
export type BoundaryDiscrepancyCode = z.infer<typeof BoundaryDiscrepancyCodeSchema>;

export const VerificationLayerSchema = z.enum([
  'evidence',
  'placement',
  'accepted_edition',
  'served_page',
]);
export type VerificationLayer = z.infer<typeof VerificationLayerSchema>;

export const BoundaryDiscrepancySchema = z.strictObject({
  code: BoundaryDiscrepancyCodeSchema,
  watch_key: cleanText(900),
  slug: SlugSchema.nullable(),
  field: OfficeWatchFieldNameSchema,
  layer: VerificationLayerSchema,
  detail: cleanText(500),
});
export type BoundaryDiscrepancy = z.infer<typeof BoundaryDiscrepancySchema>;

export const LatencyUnknownReasonSchema = z.enum([
  'missing_source_publication_time',
  'partial_source_date_precision',
  'missing_accepted_edition',
  'missing_edition_published_at',
  'missing_page_receipt',
  'edition_unmatched_to_evidence',
  'edition_predates_source',
  'served_unmatched_to_edition',
  'receipt_predates_edition',
]);
export type LatencyUnknownReason = z.infer<typeof LatencyUnknownReasonSchema>;

/**
 * Serving-boundary edition latency. Missing source timestamps, missing accepted editions, or
 * missing serving page receipts strictly leave `status: 'unknown'` and affected durations `null`
 * — never `0` or fabricated.
 */
export const EditionLatencySchema = z
  .strictObject({
    status: z.enum(['measured', 'unknown']),
    unknown_reason: LatencyUnknownReasonSchema.nullable(),
    source_published_at: IsoInstantSchema.nullable(),
    edition_published_at: IsoInstantSchema.nullable(),
    page_observed_at: IsoInstantSchema.nullable(),
    source_to_edition_hours: z.number().nonnegative().nullable(),
    source_to_edition_days: z.number().nonnegative().nullable(),
    edition_to_served_hours: z.number().nonnegative().nullable(),
    source_to_served_hours: z.number().nonnegative().nullable(),
    verified_latency_hours: z.number().nonnegative().nullable(),
    target_days: z.int().min(1).max(30),
    exceeds_target: z.boolean().nullable(),
    serving_exceeds_target: z.boolean().nullable(),
  })
  .refine(
    (latency) =>
      latency.status === 'measured'
        ? latency.unknown_reason === null &&
          latency.source_to_edition_hours !== null &&
          latency.edition_to_served_hours !== null &&
          latency.source_to_served_hours !== null &&
          latency.verified_latency_hours !== null &&
          latency.exceeds_target !== null &&
          latency.serving_exceeds_target !== null
        : latency.unknown_reason !== null && latency.verified_latency_hours === null,
    'measured latency requires all timestamps and durations; unknown latency must leave verified_latency_hours null',
  );
export type EditionLatency = z.infer<typeof EditionLatencySchema>;

export const OperatorSilenceReasonSchema = z.enum([
  'stalled_despite_successful_reads',
  'undated_evidence',
  'silence_threshold_exceeded',
  'unchanged_download_printed_proof_attempt',
]);
export type OperatorSilenceReason = z.infer<typeof OperatorSilenceReasonSchema>;

/** Structured review case assigned to a data operator when evidence stalls or arrives undated. */
export const OperatorSilenceCaseSchema = z.strictObject({
  case_id: cleanText(1200),
  watch_key: cleanText(900),
  slug: SlugSchema.nullable(),
  field: OfficeWatchFieldNameSchema,
  reason: OperatorSilenceReasonSchema,
  immediate: z.boolean(),
  old_proof: WatchProofSchema,
  competing_source: RouteUrlSchema.nullable(),
  last_successful_extraction_at: IsoInstantSchema.nullable(),
  next_attempt_at: IsoInstantSchema,
  deadline_at: IsoInstantSchema,
  successful_read_count: z.int().min(0),
  days_since_printed_proof: z.number().nonnegative().nullable(),
  effective_review_days: z.int().min(1).max(365),
  silence_days: z.int().min(1).max(90),
  overdue_override: z.boolean(),
});
export type OperatorSilenceCase = z.infer<typeof OperatorSilenceCaseSchema>;

export const BoundaryIdentityCheckSchema = z.strictObject({
  role: z.enum(['old', 'new', 're_elected']),
  person_key: SourceKeySchema,
  seat_id: cleanText(100).nullable(),
  passed: z.boolean(),
  issue: BoundaryDiscrepancyCodeSchema.nullable(),
  detail: cleanText(400),
});
export type BoundaryIdentityCheck = z.infer<typeof BoundaryIdentityCheckSchema>;

export const AttachedDueSourceSchema = z.strictObject({
  source_url: RouteUrlSchema.nullable(),
  route_key: cleanText(1200).nullable(),
  publisher: cleanText(255).nullable(),
  content_hash: Hex64Schema.nullable(),
  printed_on: PartialIsoDateSchema.nullable(),
  source_published_at: IsoInstantSchema.nullable(),
  seen_at: IsoInstantSchema.nullable(),
  fetched_at: IsoInstantSchema.nullable(),
  http_status: z.int().min(100).max(599).nullable(),
  unchanged_download: z.boolean(),
  printed_proof_renewal_blocked: z.boolean(),
});
export type AttachedDueSource = z.infer<typeof AttachedDueSourceSchema>;

export const AttachedEditionSchema = z.strictObject({
  edition_version: cleanText(120).nullable(),
  published_at: IsoInstantSchema.nullable(),
  accepted: z.boolean(),
});
export type AttachedEdition = z.infer<typeof AttachedEditionSchema>;

export const AttachedPageReceiptSchema = z.strictObject({
  slug: SlugSchema.nullable(),
  page_url: RouteUrlSchema.nullable(),
  edition_version: cleanText(120).nullable(),
  page_observed_at: IsoInstantSchema.nullable(),
  http_status: z.int().min(100).max(599).nullable(),
});
export type AttachedPageReceipt = z.infer<typeof AttachedPageReceiptSchema>;

export const LayerComparisonSummarySchema = z.strictObject({
  evidence_vs_placement: z.enum([
    'match',
    'drift',
    'held_pending',
    'missing_evidence',
    'missing_placement',
    'not_applicable',
  ]),
  placement_vs_edition: z.enum([
    'match',
    'drift',
    'missing_placement',
    'missing_edition',
    'edition_not_accepted',
    'not_applicable',
  ]),
  edition_vs_served: z.enum([
    'match',
    'drift',
    'stale_after_edition',
    'missing_edition',
    'missing_page_receipt',
    'not_applicable',
  ]),
  served_matches_edition: z.boolean().nullable(),
  serving_boundary_verified: z.boolean(),
});
export type LayerComparisonSummary = z.infer<typeof LayerComparisonSummarySchema>;

export const FieldBoundaryVerificationSchema = z.strictObject({
  watch_key: cleanText(900),
  slug: SlugSchema.nullable(),
  field: OfficeWatchFieldNameSchema,
  field_status: z.enum(['active', 'excluded', 'not_applicable']),
  due: z.boolean(),
  passed: z.boolean(),
  earliest_due_source: AttachedDueSourceSchema.nullable(),
  attached_edition: AttachedEditionSchema.nullable(),
  attached_page_receipt: AttachedPageReceiptSchema.nullable(),
  edition_latency: EditionLatencySchema,
  comparisons: LayerComparisonSummarySchema,
  boundary_identities: z.array(BoundaryIdentityCheckSchema),
  discrepancies: z.array(BoundaryDiscrepancySchema),
  operator_case: OperatorSilenceCaseSchema.nullable(),
  effective_review_days: z.int().min(1).max(365),
  silence_days: z.int().min(1).max(90),
  overdue_override: z.boolean(),
  effective_proof: WatchProofSchema,
});
export type FieldBoundaryVerification = z.infer<typeof FieldBoundaryVerificationSchema>;

export const UnmatchedObservationSchema = z.strictObject({
  layer: VerificationLayerSchema,
  office_lookup: cleanText(900),
  field: OfficeWatchFieldNameSchema,
  reason: cleanText(200),
});
export type UnmatchedObservation = z.infer<typeof UnmatchedObservationSchema>;

export type OfficeWatchBoundarySummary = {
  readonly offices_checked: number;
  readonly fields_evaluated: number;
  readonly due_fields_checked: number;
  readonly passed_fields: number;
  readonly failed_fields: number;
  readonly excluded_fields: number;
  readonly verified_serving_boundaries: number;
  readonly missing_page_receipts: number;
  readonly measured_latencies: number;
  readonly unknown_latencies: number;
  readonly operator_cases_total: number;
  readonly immediate_review_cases: number;
  readonly total_discrepancies: number;
  readonly discrepancies_by_code: Readonly<Record<string, number>>;
  readonly boundary_identities_tested: {
    readonly old: number;
    readonly new: number;
    readonly re_elected: number;
  };
  readonly unmatched_observations: number;
};

export type OfficeWatchBoundaryReport = {
  readonly checked_at: string;
  readonly today: string;
  readonly passed: boolean;
  readonly verifications: readonly FieldBoundaryVerification[];
  readonly discrepancies: readonly BoundaryDiscrepancy[];
  readonly operator_cases: readonly OperatorSilenceCase[];
  readonly unmatched_observations: readonly UnmatchedObservation[];
  readonly summary: OfficeWatchBoundarySummary;
};

export type VerifyOfficeWatchBoundaryInput = {
  readonly now: string;
  readonly today: string;
  readonly records: readonly OfficeWatchRecord[];
  readonly baselineRecords?: readonly OfficeWatchRecord[] | undefined;
  readonly previousReport?: OfficeWatchBoundaryReport | undefined;
  readonly sourceEvidence?: readonly SourceEvidenceObservation[] | undefined;
  readonly placements?: readonly PlacementObservation[] | undefined;
  readonly acceptedEditions?: readonly AcceptedEditionObservation[] | undefined;
  readonly pageReceipts?: readonly ServedPageReceipt[] | undefined;
  readonly fields?: readonly OfficeWatchFieldName[] | undefined;
  readonly localNowByWatchKey?: ReadonlyMap<string, string> | undefined;
  readonly requirePageReceiptForActiveEdition?: boolean | undefined;
};

function sanitizeUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return RouteUrlSchema.safeParse(trimmed).success ? trimmed : null;
}

function normalizeHolderFact(input: HolderFactInput): HolderFact {
  return HolderFactSchema.parse({
    person_key: input.person_key.trim(),
    seat_id: input.seat_id?.trim() ? input.seat_id.trim() : null,
    since: input.since ?? null,
    term_end: input.term_end ?? null,
    term_ended_on: input.term_ended_on ?? null,
    re_elected: input.re_elected === true,
    status: input.status ?? 'current',
    transition_hold_active: input.transition_hold_active === true,
  });
}

function normalizeHistoricalHolderFact(input: HistoricalHolderFactInput): HistoricalHolderFact {
  return HistoricalHolderFactSchema.parse({
    person_key: input.person_key.trim(),
    seat_id: input.seat_id?.trim() ? input.seat_id.trim() : null,
    since: input.since ?? null,
    term_ended_on: input.term_ended_on ?? null,
    reason: input.reason ?? null,
  });
}

function normalizeVacancyFact(input: VacancyFactInput): VacancyFact {
  return VacancyFactSchema.parse({
    seat_id: input.seat_id?.trim() ? input.seat_id.trim() : null,
    vacant_since: input.vacant_since ?? null,
    authority: input.authority?.trim() ? input.authority.trim() : null,
  });
}

function normalizePendingWinnerFact(input: PendingWinnerFactInput): PendingWinnerFact {
  return PendingWinnerFactSchema.parse({
    person_key: input.person_key.trim(),
    result_key: input.result_key.trim(),
    election_date: input.election_date,
    takes_office_on: input.takes_office_on,
    oath_required: input.oath_required === true,
    oath_recorded_on: input.oath_recorded_on ?? null,
    oath_recorded_local_at: input.oath_recorded_local_at?.trim()
      ? input.oath_recorded_local_at.trim()
      : null,
    roll_observed_local_at: input.roll_observed_local_at?.trim()
      ? input.roll_observed_local_at.trim()
      : null,
    seat_id: input.seat_id?.trim() ? input.seat_id.trim() : null,
    re_elected: input.re_elected === true,
  });
}

function sortHolders(holders: readonly HolderFact[]): HolderFact[] {
  return [...holders].sort(
    (a, b) =>
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.person_key, b.person_key) ||
      byteOrder(a.since ?? '', b.since ?? ''),
  );
}

function sortHistoricalHolders(rows: readonly HistoricalHolderFact[]): HistoricalHolderFact[] {
  return [...rows].sort(
    (a, b) =>
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.person_key, b.person_key) ||
      byteOrder(a.term_ended_on ?? '', b.term_ended_on ?? ''),
  );
}

function sortVacancies(rows: readonly VacancyFact[]): VacancyFact[] {
  return [...rows].sort(
    (a, b) =>
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.vacant_since ?? '', b.vacant_since ?? ''),
  );
}

function sortPendingWinners(rows: readonly PendingWinnerFact[]): PendingWinnerFact[] {
  return [...rows].sort(
    (a, b) =>
      byteOrder(a.election_date, b.election_date) ||
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.person_key, b.person_key),
  );
}

/** Normalizes any layer's claim value into a deterministic, Zod-validated structure. */
export function normalizeLayerFactValue(input: LayerFactValueInput | undefined): LayerFactValue {
  if (input === undefined) {
    return {
      value_digest: null,
      holders: [],
      historical_holders: [],
      vacancies: [],
      pending_winners: [],
      suppressed_current_service: false,
      unknown_state_preserved: false,
      is_partial_list: false,
      undated_disappearance: false,
    };
  }
  return LayerFactValueSchema.parse({
    value_digest: input.value_digest?.trim() ? input.value_digest.trim() : null,
    holders: sortHolders((input.holders ?? []).map(normalizeHolderFact)),
    historical_holders: sortHistoricalHolders(
      (input.historical_holders ?? []).map(normalizeHistoricalHolderFact),
    ),
    vacancies: sortVacancies((input.vacancies ?? []).map(normalizeVacancyFact)),
    pending_winners: sortPendingWinners(
      (input.pending_winners ?? []).map(normalizePendingWinnerFact),
    ),
    suppressed_current_service: input.suppressed_current_service === true,
    unknown_state_preserved: input.unknown_state_preserved === true,
    is_partial_list: input.is_partial_list === true,
    undated_disappearance: input.undated_disappearance === true,
  });
}

function hasFactContent(fact: LayerFactValue): boolean {
  return (
    fact.value_digest !== null ||
    fact.holders.length > 0 ||
    fact.historical_holders.length > 0 ||
    fact.vacancies.length > 0 ||
    fact.pending_winners.length > 0 ||
    fact.suppressed_current_service ||
    fact.unknown_state_preserved
  );
}

/** Canonical comparison signature for a normalized fact value at a layer. */
export function canonicalFactSignature(field: OfficeWatchFieldName, fact: LayerFactValue): string {
  if (field !== 'holder') {
    return JSON.stringify({
      value_digest: fact.value_digest,
      unknown_state_preserved: fact.unknown_state_preserved,
    });
  }
  return JSON.stringify({
    value_digest: fact.value_digest,
    holders: fact.holders.map((h) => ({
      person_key: h.person_key,
      seat_id: h.seat_id,
      since: h.since,
      term_end: h.term_end,
      status: h.status,
      transition_hold_active: h.transition_hold_active,
    })),
    vacancies: fact.vacancies
      .filter((v) => v.vacant_since !== null)
      .map((v) => ({
        seat_id: v.seat_id,
        vacant_since: v.vacant_since,
      })),
    pending_winners: fact.pending_winners.map((p) => ({
      person_key: p.person_key,
      election_date: p.election_date,
      takes_office_on: p.takes_office_on,
      seat_id: p.seat_id,
    })),
    suppressed_current_service: fact.suppressed_current_service,
    unknown_state_preserved: fact.unknown_state_preserved,
  });
}

export type PrintedProofEvaluation = {
  readonly effective_proof: WatchProof;
  readonly unchanged_download: boolean;
  readonly printed_proof_renewal_blocked: boolean;
  readonly undated_evidence: boolean;
};

/**
 * Evaluates an incoming source evidence read against the prior proof:
 * - An unchanged download (`source_url` and `content_hash` identical) NEVER renews `printed_on`.
 * - A fetched/seen timestamp NEVER substitutes for `printed_on`.
 * - A source read without a printed date is flagged for immediate undated-evidence review.
 */
export function evaluatePrintedProofUpdate(
  previousProof: WatchProof | null,
  incoming: SourceEvidenceObservation,
): PrintedProofEvaluation {
  const incomingUrl = sanitizeUrl(incoming.source_url);
  const incomingHash =
    incoming.content_hash !== undefined &&
    incoming.content_hash !== null &&
    Hex64Schema.safeParse(incoming.content_hash).success
      ? incoming.content_hash
      : null;

  const sameUnchangedDownload =
    previousProof !== null &&
    previousProof.source_url !== null &&
    incomingUrl === previousProof.source_url &&
    previousProof.content_hash !== null &&
    incomingHash !== null &&
    incomingHash === previousProof.content_hash;

  const incomingPrinted =
    incoming.printed_on !== undefined &&
    incoming.printed_on !== null &&
    PartialIsoDateSchema.safeParse(incoming.printed_on).success
      ? incoming.printed_on
      : null;

  const incomingPublishedDay =
    incoming.source_published_at !== undefined &&
    incoming.source_published_at !== null &&
    IsoInstantSchema.safeParse(incoming.source_published_at).success
      ? incoming.source_published_at.slice(0, 10)
      : null;

  const attemptedPrinted = incomingPrinted ?? incomingPublishedDay;
  const fetchedDay =
    incoming.fetched_at !== undefined &&
    incoming.fetched_at !== null &&
    IsoInstantSchema.safeParse(incoming.fetched_at).success
      ? incoming.fetched_at.slice(0, 10)
      : null;

  const renewalBlockedByHash =
    sameUnchangedDownload &&
    attemptedPrinted !== null &&
    attemptedPrinted !== previousProof.timestamps.printed_on;

  const renewalBlockedByFetchFlag =
    incoming.printed_on_derived_from_fetch === true &&
    attemptedPrinted !== null &&
    (sameUnchangedDownload || fetchedDay === attemptedPrinted);

  const printedProofRenewalBlocked = renewalBlockedByHash || renewalBlockedByFetchFlag;

  const sanitizedPrintedOn = printedProofRenewalBlocked
    ? (previousProof?.timestamps.printed_on ?? null)
    : sameUnchangedDownload
      ? previousProof.timestamps.printed_on
      : attemptedPrinted;

  const incomingProof = normalizeWatchProof({
    source_url: incomingUrl,
    quote: incoming.quote ?? null,
    rule_citation: incoming.rule_citation ?? null,
    content_hash: incomingHash,
    timestamps: {
      seen_at: incoming.seen_at ?? incoming.fetched_at ?? null,
      printed_on: sanitizedPrintedOn,
      effective_on: incoming.effective_on ?? null,
      certified_on: incoming.certified_on ?? null,
    },
  });

  const effectiveProof = mergeWatchProof(previousProof, incomingProof);
  const hasSourceRead =
    incomingUrl !== null || (incoming.http_status !== undefined && incoming.http_status !== null);
  const undatedEvidence = hasSourceRead && effectiveProof.timestamps.printed_on === null;

  return {
    effective_proof: effectiveProof,
    unchanged_download: sameUnchangedDownload,
    printed_proof_renewal_blocked: printedProofRenewalBlocked,
    undated_evidence: undatedEvidence,
  };
}

type ResolvedSourcePublicationTime = {
  readonly instant: string | null;
  readonly precision: 'instant' | 'day' | 'partial' | 'missing';
};

function resolveSourcePublicationTime(
  sourcePublishedAt: string | null,
  printedOn: string | null,
  printedProofRenewalBlocked: boolean,
): ResolvedSourcePublicationTime {
  if (
    !printedProofRenewalBlocked &&
    sourcePublishedAt !== null &&
    IsoInstantSchema.safeParse(sourcePublishedAt).success &&
    (printedOn === null || sourcePublishedAt.slice(0, 10) === printedOn)
  ) {
    return { instant: sourcePublishedAt, precision: 'instant' };
  }
  if (printedOn === null) {
    return { instant: null, precision: 'missing' };
  }
  if (isExactIsoDay(printedOn)) {
    return { instant: `${printedOn}T00:00:00.000Z`, precision: 'day' };
  }
  return { instant: null, precision: 'partial' };
}

/**
 * Computes serving-boundary edition latency without ever fabricating `0` or using fetched dates.
 * Returns `status: 'unknown'` whenever source publication precision, accepted edition timing,
 * layer agreement, or the serving page receipt is missing.
 */
export function computeEditionLatency(input: {
  readonly sourcePublishedAt: string | null;
  readonly printedOn: string | null;
  readonly printedProofRenewalBlocked: boolean;
  readonly unchangedDownload: boolean;
  readonly acceptedEdition: AttachedEdition | null;
  readonly pageReceipt: AttachedPageReceipt | null;
  readonly editionMatchesEvidence: boolean;
  readonly servedMatchesEdition: boolean | null;
  readonly targetDays: number;
}): EditionLatency {
  const sourceTime = resolveSourcePublicationTime(
    input.sourcePublishedAt,
    input.printedOn,
    input.printedProofRenewalBlocked,
  );
  const editionPublishedAt = input.acceptedEdition?.published_at ?? null;
  const pageObservedAt = input.pageReceipt?.page_observed_at ?? null;

  const makeUnknown = (
    reason: LatencyUnknownReason,
    partial: {
      readonly sourceToEditionHours?: number | null;
      readonly sourceToEditionDays?: number | null;
    } = {},
  ): EditionLatency =>
    EditionLatencySchema.parse({
      status: 'unknown',
      unknown_reason: reason,
      source_published_at: sourceTime.instant,
      edition_published_at: editionPublishedAt,
      page_observed_at: pageObservedAt,
      source_to_edition_hours: partial.sourceToEditionHours ?? null,
      source_to_edition_days: partial.sourceToEditionDays ?? null,
      edition_to_served_hours: null,
      source_to_served_hours: null,
      verified_latency_hours: null,
      target_days: input.targetDays,
      exceeds_target: null,
      serving_exceeds_target: null,
    });

  if (sourceTime.precision === 'missing') {
    return makeUnknown('missing_source_publication_time');
  }
  if (sourceTime.precision === 'partial' || sourceTime.instant === null) {
    return makeUnknown('partial_source_date_precision');
  }
  if (input.acceptedEdition === null || !input.acceptedEdition.accepted) {
    return makeUnknown('missing_accepted_edition');
  }
  if (editionPublishedAt === null) {
    return makeUnknown('missing_edition_published_at');
  }
  if (!input.editionMatchesEvidence) {
    return makeUnknown('edition_unmatched_to_evidence');
  }

  const sourceMs = Date.parse(sourceTime.instant);
  const editionMs = Date.parse(editionPublishedAt);
  if (editionMs < sourceMs) {
    return makeUnknown('edition_predates_source');
  }

  const sourceToEditionMs = editionMs - sourceMs;
  const sourceToEditionHours = roundHours(sourceToEditionMs);
  const sourceToEditionDays = roundDays(sourceToEditionMs);

  if (input.pageReceipt === null || pageObservedAt === null) {
    return makeUnknown('missing_page_receipt', {
      sourceToEditionHours,
      sourceToEditionDays,
    });
  }

  const servedMs = Date.parse(pageObservedAt);
  if (servedMs < editionMs) {
    return makeUnknown('receipt_predates_edition', {
      sourceToEditionHours,
      sourceToEditionDays,
    });
  }

  if (input.servedMatchesEdition !== true) {
    return makeUnknown('served_unmatched_to_edition', {
      sourceToEditionHours,
      sourceToEditionDays,
    });
  }

  const editionToServedMs = servedMs - editionMs;
  const sourceToServedMs = servedMs - sourceMs;
  const editionToServedHours = roundHours(editionToServedMs);
  const sourceToServedHours = roundHours(sourceToServedMs);
  const targetHours = input.targetDays * 24;

  return EditionLatencySchema.parse({
    status: 'measured',
    unknown_reason: null,
    source_published_at: sourceTime.instant,
    edition_published_at: editionPublishedAt,
    page_observed_at: pageObservedAt,
    source_to_edition_hours: sourceToEditionHours,
    source_to_edition_days: sourceToEditionDays,
    edition_to_served_hours: editionToServedHours,
    source_to_served_hours: sourceToServedHours,
    verified_latency_hours: sourceToServedHours,
    target_days: input.targetDays,
    exceeds_target: sourceToEditionHours > targetHours,
    serving_exceeds_target: sourceToServedHours > targetHours,
  });
}

function buildLookupToWatchKey(records: readonly OfficeWatchRecord[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const slugLookup = buildSlugLookup(records);
  for (const record of records) {
    map.set(record.watch_key, record.watch_key);
    if (!map.has(record.legacy_identity)) {
      map.set(record.legacy_identity, record.watch_key);
    }
    if (record.slug !== null && !map.has(record.slug)) {
      map.set(record.slug, record.watch_key);
    }
  }
  for (const [slug, watchKey] of slugLookup) {
    if (!map.has(slug)) {
      map.set(slug, watchKey);
    }
  }
  return map;
}

function isPendingWinnerQualified(
  winner: PendingWinnerFact,
  today: string,
  localNow: string | null,
): {
  readonly qualified: boolean;
  readonly blockReason: 'before_effective_date' | 'before_oath' | null;
} {
  if (winner.takes_office_on === null) {
    return { qualified: false, blockReason: 'before_effective_date' };
  }
  if (today < winner.takes_office_on) {
    return { qualified: false, blockReason: 'before_effective_date' };
  }
  if (winner.oath_required) {
    if (winner.oath_recorded_on === null) {
      return { qualified: false, blockReason: 'before_oath' };
    }
    if (today < winner.oath_recorded_on) {
      return { qualified: false, blockReason: 'before_oath' };
    }
    if (
      winner.oath_recorded_local_at !== null &&
      winner.roll_observed_local_at !== null &&
      winner.roll_observed_local_at < winner.oath_recorded_local_at
    ) {
      return { qualified: false, blockReason: 'before_oath' };
    }
    if (
      winner.oath_recorded_local_at !== null &&
      localNow !== null &&
      localNow < winner.oath_recorded_local_at
    ) {
      return { qualified: false, blockReason: 'before_oath' };
    }
  } else if (
    winner.roll_observed_local_at !== null &&
    winner.oath_recorded_local_at !== null &&
    winner.roll_observed_local_at < winner.oath_recorded_local_at
  ) {
    return { qualified: false, blockReason: 'before_oath' };
  }
  return { qualified: true, blockReason: null };
}

function baselineHoldersForRecord(
  record: OfficeWatchRecord,
  baselineRecord: OfficeWatchRecord | undefined,
  explicitBaseline: readonly HolderFactInput[] | undefined,
): readonly HolderFact[] {
  if (explicitBaseline !== undefined && explicitBaseline.length > 0) {
    return sortHolders(explicitBaseline.map(normalizeHolderFact));
  }
  const sourceRecord = baselineRecord ?? record;
  return sortHolders(
    sourceRecord.named_slots.map((slot) =>
      HolderFactSchema.parse({
        person_key: slot.person_key,
        seat_id: slot.seat_id,
        since: slot.since,
        term_end: slot.term_end,
        term_ended_on: slot.term_ended_on,
        re_elected: false,
        status: 'current',
        transition_hold_active: false,
      }),
    ),
  );
}

function recordPendingWinners(record: OfficeWatchRecord): readonly PendingWinnerFact[] {
  return sortPendingWinners(
    record.election_schedule.pending_winners.map((winner) =>
      PendingWinnerFactSchema.parse({
        person_key: winner.person_key,
        result_key: winner.result_key,
        election_date: winner.election_date,
        takes_office_on: winner.takes_office_on,
        oath_required: false,
        oath_recorded_on: null,
        oath_recorded_local_at: null,
        roll_observed_local_at: null,
        seat_id: null,
        re_elected: false,
      }),
    ),
  );
}

function buildExpectedHolderFact(
  baselineHolders: readonly HolderFact[],
  evidenceFact: LayerFactValue,
  today: string,
  localNow: string | null,
): LayerFactValue {
  let working = evidenceFact;

  // Merge partial/late board lists onto unaffected baseline seats.
  if (working.is_partial_list && baselineHolders.length > 0) {
    const updatedSeats = new Set<string>(
      working.holders.flatMap((h) => (h.seat_id === null ? [] : [h.seat_id])),
    );
    const updatedPersons = new Set<string>(working.holders.map((h) => h.person_key));
    const vacatedSeats = new Set<string>(
      working.vacancies.flatMap((v) =>
        v.vacant_since !== null && v.seat_id !== null ? [v.seat_id] : [],
      ),
    );

    const keptBaseline = baselineHolders.filter((holder) => {
      if (
        holder.seat_id !== null &&
        (updatedSeats.has(holder.seat_id) || vacatedSeats.has(holder.seat_id))
      ) {
        return false;
      }
      if (updatedPersons.has(holder.person_key)) {
        return false;
      }
      return true;
    });

    working = {
      ...working,
      holders: sortHolders([...keptBaseline, ...working.holders]),
      is_partial_list: false,
    };
  }

  // Suppress unqualified pending winners from current holders (e.g. pre-oath roll call)
  // while retaining the outgoing baseline incumbent until qualification completes.
  const baselineKeys = new Set(baselineHolders.map((h) => h.person_key));
  const unqualifiedNewKeys = new Set<string>();
  const unqualifiedSeats = new Set<string>();
  for (const pending of working.pending_winners) {
    const qualification = isPendingWinnerQualified(pending, today, localNow);
    const isReturning = pending.re_elected || baselineKeys.has(pending.person_key);
    if (!qualification.qualified && !isReturning) {
      unqualifiedNewKeys.add(pending.person_key);
      if (pending.seat_id !== null) unqualifiedSeats.add(pending.seat_id);
    }
  }
  if (unqualifiedNewKeys.size > 0) {
    const filteredHolders = working.holders.filter((h) => !unqualifiedNewKeys.has(h.person_key));
    const presentPersons = new Set(filteredHolders.map((h) => h.person_key));
    const restoredBaseline = baselineHolders.filter(
      (h) =>
        !presentPersons.has(h.person_key) &&
        (unqualifiedSeats.size === 0 || (h.seat_id !== null && unqualifiedSeats.has(h.seat_id))),
    );
    working = {
      ...working,
      holders: sortHolders([...filteredHolders, ...restoredBaseline]),
    };
  }

  return working;
}

function daysBetween(olderIso: string, newerIso: string): number {
  const diffMs = Date.parse(newerIso) - Date.parse(olderIso);
  if (diffMs <= 0) return 0;
  return roundDays(diffMs);
}

function pickEarliestAndLatestEvidence(
  observations: readonly SourceEvidenceObservation[],
  previousProof: WatchProof | null,
): {
  readonly earliest: SourceEvidenceObservation;
  readonly latest: SourceEvidenceObservation;
  readonly earliestEval: PrintedProofEvaluation;
  readonly latestEval: PrintedProofEvaluation;
} {
  const evaluated = observations.map((obs) => {
    const evaluation = evaluatePrintedProofUpdate(previousProof, obs);
    const pubTime = resolveSourcePublicationTime(
      obs.source_published_at ?? null,
      evaluation.effective_proof.timestamps.printed_on,
      evaluation.printed_proof_renewal_blocked,
    );
    return { obs, evaluation, pubInstant: pubTime.instant };
  });

  const sortedByEarliest = [...evaluated].sort((a, b) => {
    if (a.pubInstant !== null && b.pubInstant === null) return -1;
    if (a.pubInstant === null && b.pubInstant !== null) return 1;
    if (a.pubInstant !== null && b.pubInstant !== null) {
      const cmp = byteOrder(a.pubInstant, b.pubInstant);
      if (cmp !== 0) return cmp;
    }
    return (
      byteOrder(a.obs.seen_at ?? a.obs.fetched_at ?? '', b.obs.seen_at ?? b.obs.fetched_at ?? '') ||
      byteOrder(a.obs.source_url ?? '', b.obs.source_url ?? '')
    );
  });

  const sortedByLatest = [...evaluated].sort((a, b) => {
    const aTime = a.pubInstant ?? a.obs.seen_at ?? a.obs.fetched_at ?? '';
    const bTime = b.pubInstant ?? b.obs.seen_at ?? b.obs.fetched_at ?? '';
    const cmp = byteOrder(bTime, aTime);
    if (cmp !== 0) return cmp;
    return byteOrder(a.obs.source_url ?? '', b.obs.source_url ?? '');
  });

  const earliestEntry = sortedByEarliest[0];
  const latestEntry = sortedByLatest[0];
  if (earliestEntry === undefined || latestEntry === undefined) {
    throw new Error('observations must be non-empty');
  }
  return {
    earliest: earliestEntry.obs,
    latest: latestEntry.obs,
    earliestEval: earliestEntry.evaluation,
    latestEval: latestEntry.evaluation,
  };
}

function buildOperatorSilenceCase(input: {
  readonly watchKey: string;
  readonly slug: string | null;
  readonly field: OfficeWatchFieldName;
  readonly reason: OperatorSilenceReason;
  readonly immediate: boolean;
  readonly oldProof: WatchProof;
  readonly competingSource: string | null;
  readonly lastSuccessfulExtractionAt: string | null;
  readonly now: string;
  readonly successfulReadCount: number;
  readonly daysSincePrintedProof: number | null;
  readonly effectiveReviewDays: number;
  readonly silenceDays: number;
  readonly overdueOverride: boolean;
}): OperatorSilenceCase {
  const nextAttemptDays =
    input.immediate || input.overdueOverride ? 1 : Math.min(input.effectiveReviewDays, 7);
  const deadlineDays =
    input.immediate || input.overdueOverride
      ? 1
      : Math.min(input.effectiveReviewDays, input.silenceDays);
  return OperatorSilenceCaseSchema.parse({
    case_id: `${input.watchKey}|${input.field}|${input.reason}`.slice(0, 1200),
    watch_key: input.watchKey,
    slug: input.slug,
    field: input.field,
    reason: input.reason,
    immediate: input.immediate,
    old_proof: input.oldProof,
    competing_source: sanitizeUrl(input.competingSource),
    last_successful_extraction_at: input.lastSuccessfulExtractionAt,
    next_attempt_at: addDaysIso(input.now, nextAttemptDays),
    deadline_at: addDaysIso(input.now, deadlineDays),
    successful_read_count: input.successfulReadCount,
    days_since_printed_proof: input.daysSincePrintedProof,
    effective_review_days: input.effectiveReviewDays,
    silence_days: input.silenceDays,
    overdue_override: input.overdueOverride,
  });
}

function checkHolderBoundaryRules(input: {
  readonly record: OfficeWatchRecord;
  readonly baselineHolders: readonly HolderFact[];
  readonly evidenceFact: LayerFactValue | null;
  readonly expectedFact: LayerFactValue | null;
  readonly placementFact: LayerFactValue | null;
  readonly editionFact: LayerFactValue | null;
  readonly servedFact: LayerFactValue | null;
  readonly today: string;
  readonly localNow: string | null;
  readonly addDiscrepancy: (
    code: BoundaryDiscrepancyCode,
    layer: VerificationLayer,
    detail: string,
  ) => void;
}): readonly BoundaryIdentityCheck[] {
  const identityChecks: BoundaryIdentityCheck[] = [];
  const layersToCheck: readonly (readonly [VerificationLayer, LayerFactValue | null])[] = [
    ['placement', input.placementFact],
    ['accepted_edition', input.editionFact],
    ['served_page', input.servedFact],
  ];

  // 1. Unknown-size / placeholder state preservation guard.
  if (input.record.capacity_mode !== 'sized') {
    for (const [layer, fact] of layersToCheck) {
      if (fact === null) continue;
      if ((fact.holders.length > 0 || fact.vacancies.length > 0) && !fact.unknown_state_preserved) {
        input.addDiscrepancy(
          'unknown_state_erased',
          layer,
          `unknown-capacity office assigned concrete slot claims at ${layer}`,
        );
      }
    }
  }

  // 2. Partial / late list whole-board replacement guard.
  const isMultiSeatBoard =
    (input.record.sized_slots !== null && input.record.sized_slots > 1) ||
    input.baselineHolders.length > 1;
  if (
    isMultiSeatBoard &&
    input.evidenceFact !== null &&
    input.evidenceFact.is_partial_list &&
    input.baselineHolders.length > 1
  ) {
    const updatedSeatIds = new Set<string>(
      input.evidenceFact.holders.flatMap((h) => (h.seat_id === null ? [] : [h.seat_id])),
    );
    const updatedPersonKeys = new Set<string>(input.evidenceFact.holders.map((h) => h.person_key));
    const datedVacatedSeats = new Set<string>(
      input.evidenceFact.vacancies.flatMap((v) =>
        v.vacant_since !== null && v.seat_id !== null ? [v.seat_id] : [],
      ),
    );
    const unaffectedBaseline = input.baselineHolders.filter(
      (h) =>
        !(
          h.seat_id !== null &&
          (updatedSeatIds.has(h.seat_id) || datedVacatedSeats.has(h.seat_id))
        ) && !updatedPersonKeys.has(h.person_key),
    );

    if (unaffectedBaseline.length > 0) {
      for (const [layer, fact] of layersToCheck) {
        if (fact === null) continue;
        const presentPersons = new Set(fact.holders.map((h) => h.person_key));
        const droppedUnaffected = unaffectedBaseline.filter(
          (h) => !presentPersons.has(h.person_key),
        );
        if (droppedUnaffected.length > 0) {
          const singleWinnerUpdate = input.evidenceFact.holders.length === 1;
          const code: BoundaryDiscrepancyCode =
            singleWinnerUpdate && droppedUnaffected.length === unaffectedBaseline.length
              ? 'whole_board_replaced_for_single_winner'
              : 'unaffected_seats_dropped';
          input.addDiscrepancy(
            code,
            layer,
            `${String(droppedUnaffected.length)} unaffected baseline board seat(s) dropped at ${layer} while applying partial list`,
          );
        }
      }
    }
  }

  // 3. Pending winners: January roll before oath / premature midnight promotion guard,
  //    plus old / new / re-elected boundary identity checks.
  const pendingFromRecord = recordPendingWinners(input.record);
  const pendingFromEvidence = input.evidenceFact?.pending_winners ?? [];
  const pendingMap = new Map<string, PendingWinnerFact>();
  for (const p of [...pendingFromRecord, ...pendingFromEvidence]) {
    pendingMap.set(`${p.person_key}|${p.election_date}`, p);
  }
  const allPending = sortPendingWinners([...pendingMap.values()]);

  const baselineKeys = new Set(input.baselineHolders.map((h) => h.person_key));
  const baselineBySeat = new Map<string, HolderFact>(
    input.baselineHolders.flatMap((h) => (h.seat_id === null ? [] : [[h.seat_id, h]])),
  );
  const testedIdentities = new Set<string>();

  for (const pending of allPending) {
    const qualification = isPendingWinnerQualified(pending, input.today, input.localNow);
    const isReturning = pending.re_elected || baselineKeys.has(pending.person_key);
    if (!qualification.qualified) {
      let failedCode: BoundaryDiscrepancyCode | null = null;
      for (const [layer, fact] of layersToCheck) {
        if (fact === null) continue;
        const promotedAsNewHolder =
          !isReturning && fact.holders.some((h) => h.person_key === pending.person_key);
        if (promotedAsNewHolder) {
          const code: BoundaryDiscrepancyCode =
            qualification.blockReason === 'before_oath'
              ? 'promoted_before_oath'
              : 'premature_midnight_promotion';
          failedCode ??= code;
          input.addDiscrepancy(
            code,
            layer,
            `pending winner ${pending.person_key} promoted to current holder at ${layer} before qualification (${qualification.blockReason ?? 'unqualified'})`,
          );
        }
        const stillPending = fact.pending_winners.some(
          (p) => p.person_key === pending.person_key && p.election_date === pending.election_date,
        );
        if (!stillPending && !promotedAsNewHolder) {
          failedCode ??= 'pending_winner_dropped';
          input.addDiscrepancy(
            'pending_winner_dropped',
            layer,
            `pending winner ${pending.person_key} dropped before effective date at ${layer}`,
          );
        }
      }
      const role: 'new' | 're_elected' = isReturning ? 're_elected' : 'new';
      const idKey = `${role}|${pending.person_key}`;
      if (!testedIdentities.has(idKey)) {
        testedIdentities.add(idKey);
        identityChecks.push({
          role,
          person_key: pending.person_key,
          seat_id: pending.seat_id,
          passed: failedCode === null,
          issue: failedCode,
          detail:
            failedCode === null
              ? 'held cleanly as pending winner awaiting effective date and oath'
              : `boundary guard triggered: ${failedCode}`,
        });
      }
      continue;
    }

    // Qualified incoming winner (effective date reached and oath satisfied).
    if (isReturning) {
      let failedCode: BoundaryDiscrepancyCode | null = null;
      for (const [layer, fact] of layersToCheck) {
        if (fact === null) continue;
        const matchingHolders = fact.holders.filter((h) => h.person_key === pending.person_key);
        const lingeringPending = fact.pending_winners.some(
          (p) => p.person_key === pending.person_key && p.election_date === pending.election_date,
        );
        if (matchingHolders.length === 0) {
          failedCode ??= 'returning_member_dropped';
          input.addDiscrepancy(
            'returning_member_dropped',
            layer,
            `returning re-elected member ${pending.person_key} missing from current holders at ${layer}`,
          );
        } else if (matchingHolders.length > 1 || lingeringPending) {
          failedCode ??= 'duplicate_returning_identity';
          input.addDiscrepancy(
            'duplicate_returning_identity',
            layer,
            `returning re-elected member ${pending.person_key} duplicated or retained in pending queue at ${layer}`,
          );
        } else {
          const holder = matchingHolders[0];
          if (
            holder !== undefined &&
            (holder.status === 'stale_holdover' ||
              holder.status === 'holdover' ||
              holder.transition_hold_active)
          ) {
            failedCode ??= 'returning_member_misclassified_as_holdover';
            input.addDiscrepancy(
              'returning_member_misclassified_as_holdover',
              layer,
              `returning re-elected member ${pending.person_key} misclassified as stale holdover or kept on transition hold at ${layer}`,
            );
          }
        }
      }
      const idKey = `re_elected|${pending.person_key}`;
      if (!testedIdentities.has(idKey)) {
        testedIdentities.add(idKey);
        identityChecks.push({
          role: 're_elected',
          person_key: pending.person_key,
          seat_id: pending.seat_id,
          passed: failedCode === null,
          issue: failedCode,
          detail:
            failedCode === null
              ? 'returning incumbent renewed cleanly without stale holdover misclassification'
              : `boundary guard triggered: ${failedCode}`,
        });
      }
    } else {
      // Qualified new winner replacing an outgoing holder (if any on that seat).
      let newFailedCode: BoundaryDiscrepancyCode | null = null;
      for (const [layer, fact] of layersToCheck) {
        if (fact === null) continue;
        const seated = fact.holders.some((h) => h.person_key === pending.person_key);
        if (!seated) {
          newFailedCode ??=
            layer === 'placement'
              ? 'evidence_unplaced'
              : layer === 'accepted_edition'
                ? 'placement_unbundled'
                : 'bundle_unserved';
        }
      }
      const idKey = `new|${pending.person_key}`;
      if (!testedIdentities.has(idKey)) {
        testedIdentities.add(idKey);
        identityChecks.push({
          role: 'new',
          person_key: pending.person_key,
          seat_id: pending.seat_id,
          passed: newFailedCode === null,
          issue: newFailedCode,
          detail:
            newFailedCode === null
              ? 'qualified new winner seated cleanly at boundary'
              : `new winner seating discrepancy: ${newFailedCode}`,
        });
      }

      const replacedHolder =
        pending.seat_id !== null
          ? baselineBySeat.get(pending.seat_id)
          : input.baselineHolders.length === 1
            ? input.baselineHolders[0]
            : undefined;
      if (replacedHolder !== undefined && replacedHolder.person_key !== pending.person_key) {
        let oldFailedCode: BoundaryDiscrepancyCode | null = null;
        for (const [layer, fact] of layersToCheck) {
          if (fact === null) continue;
          if (fact.holders.some((h) => h.person_key === replacedHolder.person_key)) {
            oldFailedCode ??= 'outgoing_holder_not_cleared';
            input.addDiscrepancy(
              'outgoing_holder_not_cleared',
              layer,
              `outgoing holder ${replacedHolder.person_key} remained listed as current after replacement at ${layer}`,
            );
          }
        }
        const oldIdKey = `old|${replacedHolder.person_key}`;
        if (!testedIdentities.has(oldIdKey)) {
          testedIdentities.add(oldIdKey);
          identityChecks.push({
            role: 'old',
            person_key: replacedHolder.person_key,
            seat_id: replacedHolder.seat_id,
            passed: oldFailedCode === null,
            issue: oldFailedCode,
            detail:
              oldFailedCode === null
                ? 'outgoing holder retired cleanly upon replacement'
                : `outgoing holder boundary discrepancy: ${oldFailedCode}`,
          });
        }
      }
    }
  }

  // Also test explicitly marked re-elected holders in evidence (even when pending_winners is already cleared).
  for (const evidenceHolder of input.evidenceFact?.holders ?? []) {
    if (!evidenceHolder.re_elected && !baselineKeys.has(evidenceHolder.person_key)) continue;
    if (!evidenceHolder.re_elected) continue;
    const idKey = `re_elected|${evidenceHolder.person_key}`;
    if (testedIdentities.has(idKey)) continue;
    let failedCode: BoundaryDiscrepancyCode | null = null;
    for (const [layer, fact] of layersToCheck) {
      if (fact === null) continue;
      const matches = fact.holders.filter((h) => h.person_key === evidenceHolder.person_key);
      if (matches.length === 0) {
        failedCode ??= 'returning_member_dropped';
        input.addDiscrepancy(
          'returning_member_dropped',
          layer,
          `returning incumbent ${evidenceHolder.person_key} dropped at ${layer}`,
        );
      } else if (matches.length > 1) {
        failedCode ??= 'duplicate_returning_identity';
        input.addDiscrepancy(
          'duplicate_returning_identity',
          layer,
          `returning incumbent ${evidenceHolder.person_key} duplicated at ${layer}`,
        );
      } else {
        const matched = matches[0];
        if (
          matched !== undefined &&
          (matched.status === 'stale_holdover' ||
            matched.status === 'holdover' ||
            matched.transition_hold_active)
        ) {
          failedCode ??= 'returning_member_misclassified_as_holdover';
          input.addDiscrepancy(
            'returning_member_misclassified_as_holdover',
            layer,
            `returning incumbent ${evidenceHolder.person_key} misclassified as stale holdover or stuck on transition hold at ${layer}`,
          );
        }
      }
    }
    testedIdentities.add(idKey);
    identityChecks.push({
      role: 're_elected',
      person_key: evidenceHolder.person_key,
      seat_id: evidenceHolder.seat_id,
      passed: failedCode === null,
      issue: failedCode,
      detail:
        failedCode === null
          ? 'returning incumbent verified across layers with hold cleared'
          : `returning incumbent discrepancy: ${failedCode}`,
    });
  }

  // Also test outgoing baseline holders explicitly retired in evidence (e.g., replaced without pending_winners).
  const expectedHolderKeys = new Set((input.expectedFact?.holders ?? []).map((h) => h.person_key));
  for (const baseHolder of input.baselineHolders) {
    if (expectedHolderKeys.has(baseHolder.person_key)) continue;
    const oldIdKey = `old|${baseHolder.person_key}`;
    if (testedIdentities.has(oldIdKey)) continue;
    const isDatedVacancyTarget = (input.evidenceFact?.vacancies ?? []).some(
      (v) => v.vacant_since !== null && (v.seat_id === null || v.seat_id === baseHolder.seat_id),
    );
    const isHistorical = (input.evidenceFact?.historical_holders ?? []).some(
      (h) => h.person_key === baseHolder.person_key,
    );
    if (!isDatedVacancyTarget && !isHistorical) continue;

    let failedCode: BoundaryDiscrepancyCode | null = null;
    for (const [layer, fact] of layersToCheck) {
      if (fact === null) continue;
      if (fact.holders.some((h) => h.person_key === baseHolder.person_key)) {
        const code: BoundaryDiscrepancyCode = isDatedVacancyTarget
          ? 'unsupported_current_service_after_vacancy'
          : 'outgoing_holder_not_cleared';
        failedCode ??= code;
        if (!isDatedVacancyTarget) {
          input.addDiscrepancy(
            'outgoing_holder_not_cleared',
            layer,
            `outgoing holder ${baseHolder.person_key} remained listed as current after replacement at ${layer}`,
          );
        }
      }
    }
    testedIdentities.add(oldIdKey);
    identityChecks.push({
      role: 'old',
      person_key: baseHolder.person_key,
      seat_id: baseHolder.seat_id,
      passed: failedCode === null,
      issue: failedCode,
      detail:
        failedCode === null
          ? 'departed holder removed from current service and preserved as dated history'
          : `departed holder boundary discrepancy: ${failedCode}`,
    });
  }

  // Also register any newly seated non-baseline holders in expectedFact as 'new' identity checks.
  for (const expectedHolder of input.expectedFact?.holders ?? []) {
    if (baselineKeys.has(expectedHolder.person_key)) continue;
    const newIdKey = `new|${expectedHolder.person_key}`;
    if (testedIdentities.has(newIdKey)) continue;
    let failedCode: BoundaryDiscrepancyCode | null = null;
    for (const [layer, fact] of layersToCheck) {
      if (fact === null) continue;
      if (!fact.holders.some((h) => h.person_key === expectedHolder.person_key)) {
        failedCode ??=
          layer === 'placement'
            ? 'evidence_unplaced'
            : layer === 'accepted_edition'
              ? 'placement_unbundled'
              : 'bundle_unserved';
      }
    }
    testedIdentities.add(newIdKey);
    identityChecks.push({
      role: 'new',
      person_key: expectedHolder.person_key,
      seat_id: expectedHolder.seat_id,
      passed: failedCode === null,
      issue: failedCode,
      detail:
        failedCode === null
          ? 'new winner identity verified consistently across layers'
          : `new winner missing at layer (${failedCode})`,
    });
  }

  // 4. Within-term vacancy & undated disappearance guards.
  const datedEvidenceVacancies = (input.evidenceFact?.vacancies ?? []).filter(
    (v) => v.vacant_since !== null,
  );
  const undatedEvidenceVacancies = (input.evidenceFact?.vacancies ?? []).filter(
    (v) => v.vacant_since === null,
  );
  const hasDatedVacancySource =
    datedEvidenceVacancies.length > 0 || input.record.vacant_slots.length > 0;

  if (datedEvidenceVacancies.length > 0) {
    for (const vacancy of datedEvidenceVacancies) {
      const departedHolders = input.baselineHolders.filter(
        (h) => vacancy.seat_id === null || h.seat_id === vacancy.seat_id,
      );
      for (const [layer, fact] of layersToCheck) {
        if (fact === null) continue;
        for (const departed of departedHolders) {
          if (fact.holders.some((h) => h.person_key === departed.person_key)) {
            input.addDiscrepancy(
              'unsupported_current_service_after_vacancy',
              layer,
              `departed holder ${departed.person_key} still claimed as current at ${layer} despite dated vacancy ${vacancy.vacant_since ?? ''}`,
            );
          }
          const historicalEntry = fact.historical_holders.find(
            (h) => h.person_key === departed.person_key,
          );
          if (historicalEntry === undefined) {
            input.addDiscrepancy(
              'historical_fact_erased_on_vacancy',
              layer,
              `historical record for departed holder ${departed.person_key} missing at ${layer} after dated vacancy`,
            );
          } else if (historicalEntry.term_ended_on === null) {
            input.addDiscrepancy(
              'historical_fact_undated',
              layer,
              `historical record for departed holder ${departed.person_key} lacks term_ended_on at ${layer}`,
            );
          }
        }
      }
    }
  }

  // Undated disappearance or undated vacancy claim must NEVER infer a vacancy at any downstream layer.
  const undatedDisappearanceCondition =
    !hasDatedVacancySource &&
    (input.evidenceFact?.undated_disappearance === true ||
      undatedEvidenceVacancies.length > 0 ||
      (input.evidenceFact !== null &&
        input.baselineHolders.length > 0 &&
        input.evidenceFact.holders.length < input.baselineHolders.length &&
        !input.evidenceFact.is_partial_list &&
        input.evidenceFact.historical_holders.length === 0));

  if (undatedDisappearanceCondition) {
    for (const [layer, fact] of layersToCheck) {
      if (fact === null) continue;
      if (fact.vacancies.length > 0) {
        input.addDiscrepancy(
          'inferred_vacancy_from_undated_disappearance',
          layer,
          `vacancy inferred at ${layer} without a dated resignation, removal, or vacancy record`,
        );
      }
    }
  }

  return identityChecks.sort(
    (a, b) =>
      byteOrder(a.role, b.role) ||
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.person_key, b.person_key),
  );
}

/**
 * Verifies every monitored office watch field at the serving boundary:
 * 1. Attaches the earliest due source and accepted edition to each field watch.
 * 2. Computes strict edition latency, leaving missing timestamps or missing page receipts unknown.
 * 3. Compares evidence, placement, accepted edition, and served page separately by durable office identity.
 * 4. Enforces unchanged-download printed-proof preservation, partial-list board safety, oath
 *    boundaries, returning incumbent separation, and dated-only within-term vacancy rules.
 * 5. Emits deterministic operator review cases whenever evidence stalls despite successful reads
 *    or arrives undated.
 */
export function verifyOfficeWatchBoundary(
  input: VerifyOfficeWatchBoundaryInput,
): OfficeWatchBoundaryReport {
  const now = IsoInstantSchema.parse(input.now);
  const today = IsoDateSchema.parse(input.today);
  const lookupToWatchKey = buildLookupToWatchKey(input.records);
  const baselineByWatchKey = new Map<string, OfficeWatchRecord>(
    (input.baselineRecords ?? []).map((record) => [record.watch_key, record]),
  );
  const previousCaseReadCounts = new Map<string, number>();
  for (const prevCase of input.previousReport?.operator_cases ?? []) {
    previousCaseReadCounts.set(
      `${prevCase.watch_key}|${prevCase.field}`,
      prevCase.successful_read_count,
    );
  }

  const unmatched: UnmatchedObservation[] = [];

  const evidenceByKey = new Map<string, SourceEvidenceObservation[]>();
  for (const obs of input.sourceEvidence ?? []) {
    const watchKey = lookupToWatchKey.get(obs.office_lookup);
    if (watchKey === undefined) {
      unmatched.push({
        layer: 'evidence',
        office_lookup: obs.office_lookup,
        field: obs.field,
        reason: 'office_lookup did not resolve to any office watch record',
      });
      continue;
    }
    const key = `${watchKey}|${obs.field}`;
    const list = evidenceByKey.get(key) ?? [];
    list.push(obs);
    evidenceByKey.set(key, list);
  }

  const placementByKey = new Map<string, PlacementObservation>();
  for (const obs of input.placements ?? []) {
    const watchKey = lookupToWatchKey.get(obs.office_lookup);
    if (watchKey === undefined) {
      unmatched.push({
        layer: 'placement',
        office_lookup: obs.office_lookup,
        field: obs.field,
        reason: 'office_lookup did not resolve to any office watch record',
      });
      continue;
    }
    placementByKey.set(`${watchKey}|${obs.field}`, obs);
  }

  const editionByKey = new Map<string, AcceptedEditionObservation>();
  for (const obs of input.acceptedEditions ?? []) {
    const watchKey = lookupToWatchKey.get(obs.office_lookup);
    if (watchKey === undefined) {
      unmatched.push({
        layer: 'accepted_edition',
        office_lookup: obs.office_lookup,
        field: obs.field,
        reason: 'office_lookup did not resolve to any office watch record',
      });
      continue;
    }
    editionByKey.set(`${watchKey}|${obs.field}`, obs);
  }

  const receiptByKey = new Map<string, ServedPageReceipt>();
  for (const obs of input.pageReceipts ?? []) {
    const watchKey = lookupToWatchKey.get(obs.office_lookup);
    if (watchKey === undefined) {
      unmatched.push({
        layer: 'served_page',
        office_lookup: obs.office_lookup,
        field: obs.field,
        reason: 'office_lookup did not resolve to any office watch record',
      });
      continue;
    }
    receiptByKey.set(`${watchKey}|${obs.field}`, obs);
  }

  const allowedFields = input.fields !== undefined ? new Set(input.fields) : null;
  const activeRecords = [...input.records]
    .filter((record) => record.lifecycle === 'active')
    .sort((a, b) => byteOrder(a.watch_key, b.watch_key));

  const verifications: FieldBoundaryVerification[] = [];
  const allDiscrepancies: BoundaryDiscrepancy[] = [];
  const operatorCasesById = new Map<string, OperatorSilenceCase>();

  for (const record of activeRecords) {
    const baselineRecord = baselineByWatchKey.get(record.watch_key);
    const localNow = input.localNowByWatchKey?.get(record.watch_key) ?? null;

    for (const fieldWatch of record.field_watches) {
      if (allowedFields !== null && !allowedFields.has(fieldWatch.field)) continue;

      const compositeKey = `${record.watch_key}|${fieldWatch.field}`;
      const fieldDiscrepancies: BoundaryDiscrepancy[] = [];
      const seenDiscrepancyKeys = new Set<string>();
      const addDiscrepancy = (
        code: BoundaryDiscrepancyCode,
        layer: VerificationLayer,
        detail: string,
      ): void => {
        const dedupKey = `${code}|${layer}|${detail}`;
        if (seenDiscrepancyKeys.has(dedupKey)) return;
        seenDiscrepancyKeys.add(dedupKey);
        const item = BoundaryDiscrepancySchema.parse({
          code,
          watch_key: record.watch_key,
          slug: record.slug,
          field: fieldWatch.field,
          layer,
          detail,
        });
        fieldDiscrepancies.push(item);
        allDiscrepancies.push(item);
      };

      const effectiveReviewDays = effectiveFieldReviewDays(
        fieldWatch.review_days,
        record.silence_days,
        record.election_schedule.expected_event_overdue,
      );

      if (fieldWatch.status !== 'active') {
        const unknownLatency = computeEditionLatency({
          sourcePublishedAt: null,
          printedOn: null,
          printedProofRenewalBlocked: false,
          unchangedDownload: false,
          acceptedEdition: null,
          pageReceipt: null,
          editionMatchesEvidence: false,
          servedMatchesEdition: null,
          targetDays: record.target_days,
        });
        verifications.push(
          FieldBoundaryVerificationSchema.parse({
            watch_key: record.watch_key,
            slug: record.slug,
            field: fieldWatch.field,
            field_status: fieldWatch.status,
            due: false,
            passed: true,
            earliest_due_source: null,
            attached_edition: null,
            attached_page_receipt: null,
            edition_latency: unknownLatency,
            comparisons: {
              evidence_vs_placement: 'not_applicable',
              placement_vs_edition: 'not_applicable',
              edition_vs_served: 'not_applicable',
              served_matches_edition: null,
              serving_boundary_verified: false,
            },
            boundary_identities: [],
            discrepancies: [],
            operator_case: null,
            effective_review_days: effectiveReviewDays,
            silence_days: record.silence_days,
            overdue_override: record.election_schedule.expected_event_overdue,
            effective_proof: fieldWatch.proof,
          }),
        );
        continue;
      }

      const sourceObsList = evidenceByKey.get(compositeKey) ?? [];
      const placementObs = placementByKey.get(compositeKey) ?? null;
      const editionObs = editionByKey.get(compositeKey) ?? null;
      const receiptObs = receiptByKey.get(compositeKey) ?? null;

      const hasPriorProof =
        fieldWatch.proof.source_url !== null || fieldWatch.proof.timestamps.printed_on !== null;
      const hasAnyLayerObservation =
        sourceObsList.length > 0 ||
        placementObs !== null ||
        editionObs !== null ||
        receiptObs !== null;

      const isDue =
        hasAnyLayerObservation ||
        (input.requirePageReceiptForActiveEdition === true && record.edition_version !== null) ||
        hasPriorProof;

      if (!isDue) {
        const unknownLatency = computeEditionLatency({
          sourcePublishedAt: null,
          printedOn: null,
          printedProofRenewalBlocked: false,
          unchangedDownload: false,
          acceptedEdition: null,
          pageReceipt: null,
          editionMatchesEvidence: false,
          servedMatchesEdition: null,
          targetDays: record.target_days,
        });
        verifications.push(
          FieldBoundaryVerificationSchema.parse({
            watch_key: record.watch_key,
            slug: record.slug,
            field: fieldWatch.field,
            field_status: 'active',
            due: false,
            passed: true,
            earliest_due_source: null,
            attached_edition: null,
            attached_page_receipt: null,
            edition_latency: unknownLatency,
            comparisons: {
              evidence_vs_placement: 'not_applicable',
              placement_vs_edition: 'not_applicable',
              edition_vs_served: 'not_applicable',
              served_matches_edition: null,
              serving_boundary_verified: false,
            },
            boundary_identities: [],
            discrepancies: [],
            operator_case: null,
            effective_review_days: effectiveReviewDays,
            silence_days: record.silence_days,
            overdue_override: record.election_schedule.expected_event_overdue,
            effective_proof: fieldWatch.proof,
          }),
        );
        continue;
      }

      // Step 1: Attach earliest due source and apply unchanged-download printed-proof guard.
      let earliestDueSource: AttachedDueSource | null = null;
      let latestSourceObs: SourceEvidenceObservation | null = null;
      let effectiveProof: WatchProof = fieldWatch.proof;
      let printedProofRenewalBlocked = false;
      let unchangedDownload = false;
      let undatedEvidence = false;
      let successfulReadCount = previousCaseReadCounts.get(compositeKey) ?? 0;
      let lastSuccessfulExtractionAt: string | null =
        fieldWatch.proof.timestamps.seen_at ?? fieldWatch.proof.timestamps.placed_at ?? null;
      let competingSourceUrl: string | null =
        fieldWatch.routes.secondary?.url ?? record.routes.secondary?.url ?? null;

      if (sourceObsList.length > 0) {
        const picked = pickEarliestAndLatestEvidence(sourceObsList, fieldWatch.proof);
        latestSourceObs = picked.latest;
        effectiveProof = picked.latestEval.effective_proof;
        printedProofRenewalBlocked = sourceObsList.some(
          (obs) => evaluatePrintedProofUpdate(fieldWatch.proof, obs).printed_proof_renewal_blocked,
        );
        unchangedDownload =
          picked.earliestEval.unchanged_download || picked.latestEval.unchanged_download;
        undatedEvidence = picked.latestEval.undated_evidence;

        for (const obs of sourceObsList) {
          const explicitCount = obs.successful_read_count;
          if (explicitCount !== undefined) {
            successfulReadCount = Math.max(successfulReadCount, explicitCount);
          } else if (
            obs.extraction_succeeded === true ||
            (obs.http_status !== undefined &&
              obs.http_status !== null &&
              obs.http_status >= 200 &&
              obs.http_status < 300)
          ) {
            successfulReadCount += 1;
          }
          if (obs.last_successful_extraction_at) {
            if (
              lastSuccessfulExtractionAt === null ||
              obs.last_successful_extraction_at > lastSuccessfulExtractionAt
            ) {
              lastSuccessfulExtractionAt = obs.last_successful_extraction_at;
            }
          } else if (obs.extraction_succeeded === true && (obs.fetched_at ?? obs.seen_at)) {
            const stamp = obs.fetched_at ?? obs.seen_at ?? null;
            if (
              stamp !== null &&
              (lastSuccessfulExtractionAt === null || stamp > lastSuccessfulExtractionAt)
            ) {
              lastSuccessfulExtractionAt = stamp;
            }
          }
          if (obs.competing_source_url) {
            competingSourceUrl = obs.competing_source_url;
          }
        }

        const earliestUrl = sanitizeUrl(picked.earliest.source_url);
        const earliestEffectivePrinted = picked.earliestEval.effective_proof.timestamps.printed_on;
        const earliestPublishedAt =
          !printedProofRenewalBlocked &&
          picked.earliest.source_published_at &&
          IsoInstantSchema.safeParse(picked.earliest.source_published_at).success &&
          (earliestEffectivePrinted === null ||
            picked.earliest.source_published_at.slice(0, 10) === earliestEffectivePrinted)
            ? picked.earliest.source_published_at
            : null;
        earliestDueSource = AttachedDueSourceSchema.parse({
          source_url: earliestUrl,
          route_key: picked.earliest.route_key ?? null,
          publisher:
            picked.earliest.publisher ??
            (earliestUrl !== null ? normalizePublisher(earliestUrl) : null),
          content_hash:
            picked.earliest.content_hash &&
            Hex64Schema.safeParse(picked.earliest.content_hash).success
              ? picked.earliest.content_hash
              : null,
          printed_on: earliestEffectivePrinted,
          source_published_at: earliestPublishedAt,
          seen_at: picked.earliest.seen_at ?? null,
          fetched_at: picked.earliest.fetched_at ?? null,
          http_status: picked.earliest.http_status ?? null,
          unchanged_download: picked.earliestEval.unchanged_download,
          printed_proof_renewal_blocked: printedProofRenewalBlocked,
        });
      } else if (hasPriorProof) {
        const priorUrl = fieldWatch.proof.source_url;
        earliestDueSource = AttachedDueSourceSchema.parse({
          source_url: priorUrl,
          route_key: fieldWatch.routes.primary?.route_key ?? null,
          publisher: priorUrl !== null ? normalizePublisher(priorUrl) : null,
          content_hash: fieldWatch.proof.content_hash,
          printed_on: fieldWatch.proof.timestamps.printed_on,
          source_published_at: null,
          seen_at: fieldWatch.proof.timestamps.seen_at,
          fetched_at: null,
          http_status: null,
          unchanged_download: false,
          printed_proof_renewal_blocked: false,
        });
        undatedEvidence = fieldWatch.proof.undated_review_required;
      }

      if (printedProofRenewalBlocked) {
        addDiscrepancy(
          'unchanged_download_printed_proof_attempt',
          'evidence',
          'unchanged download content hash or fetched date attempted to renew printed_on; prior printed proof retained',
        );
      }

      if (undatedEvidence) {
        addDiscrepancy(
          'undated_evidence_review',
          'evidence',
          'source evidence carries no printed date on the claim block; immediate operator review required',
        );
      }

      // Step 2: Attach accepted edition and serving page receipt.
      const attachedEdition: AttachedEdition | null =
        editionObs !== null
          ? AttachedEditionSchema.parse({
              edition_version: editionObs.edition_version,
              published_at: editionObs.published_at,
              accepted: editionObs.accepted !== false,
            })
          : record.edition_version !== null &&
              fieldWatch.proof.timestamps.published_at !== null &&
              hasAnyLayerObservation
            ? AttachedEditionSchema.parse({
                edition_version: record.edition_version,
                published_at: fieldWatch.proof.timestamps.published_at,
                accepted: true,
              })
            : null;

      const attachedPageReceipt: AttachedPageReceipt | null =
        receiptObs !== null
          ? AttachedPageReceiptSchema.parse({
              slug: receiptObs.slug ?? record.slug,
              page_url: sanitizeUrl(receiptObs.page_url),
              edition_version: receiptObs.edition_version,
              page_observed_at: receiptObs.page_observed_at,
              http_status: receiptObs.http_status ?? null,
            })
          : null;

      // Step 3: Normalize fact values across all 4 layers.
      const baselineHolders =
        fieldWatch.field === 'holder'
          ? baselineHoldersForRecord(record, baselineRecord, latestSourceObs?.baseline_holders)
          : [];
      const rawEvidenceFact =
        latestSourceObs?.fact !== undefined ? normalizeLayerFactValue(latestSourceObs.fact) : null;
      const expectedFact =
        rawEvidenceFact !== null && fieldWatch.field === 'holder'
          ? buildExpectedHolderFact(baselineHolders, rawEvidenceFact, today, localNow)
          : rawEvidenceFact;
      const placementFact =
        placementObs?.fact !== undefined ? normalizeLayerFactValue(placementObs.fact) : null;
      const editionFact =
        editionObs?.fact !== undefined ? normalizeLayerFactValue(editionObs.fact) : null;
      const servedFact =
        receiptObs?.fact !== undefined ? normalizeLayerFactValue(receiptObs.fact) : null;

      // Step 4: Holder-specific boundary checks (board partial lists, oath timing, returning member, vacancies).
      const boundaryIdentities =
        fieldWatch.field === 'holder'
          ? checkHolderBoundaryRules({
              record,
              baselineHolders,
              evidenceFact: rawEvidenceFact,
              expectedFact,
              placementFact,
              editionFact,
              servedFact,
              today,
              localNow,
              addDiscrepancy,
            })
          : [];

      // Step 5: Compare all 4 layers separately by durable office identity.
      let evidenceVsPlacement: LayerComparisonSummary['evidence_vs_placement'] = 'not_applicable';
      let placementVsEdition: LayerComparisonSummary['placement_vs_edition'] = 'not_applicable';
      let editionVsServed: LayerComparisonSummary['edition_vs_served'] = 'not_applicable';
      let editionMatchesEvidence = false;
      let servedMatchesEdition: boolean | null = null;

      const hasComparableEvidence = expectedFact !== null && hasFactContent(expectedFact);
      const hasComparablePlacement = placementFact !== null && hasFactContent(placementFact);
      const hasComparableEdition = editionFact !== null && hasFactContent(editionFact);
      const hasComparableServed = servedFact !== null && hasFactContent(servedFact);

      // 5a. Evidence vs Placement
      const isUndatedDisappearanceHold =
        fieldWatch.field === 'holder' &&
        rawEvidenceFact !== null &&
        rawEvidenceFact.undated_disappearance &&
        rawEvidenceFact.vacancies.every((v) => v.vacant_since === null);

      if (hasComparableEvidence) {
        if (placementObs === null || !hasComparablePlacement) {
          evidenceVsPlacement = 'missing_placement';
          addDiscrepancy(
            'evidence_unplaced',
            'placement',
            'source evidence has not been placed into stage 9/10 output',
          );
        } else if (
          isUndatedDisappearanceHold &&
          placementFact.vacancies.length === 0 &&
          (placementFact.unknown_state_preserved || placementFact.holders.length > 0)
        ) {
          evidenceVsPlacement = 'held_pending';
        } else {
          const evSig = canonicalFactSignature(fieldWatch.field, expectedFact);
          const plSig = canonicalFactSignature(fieldWatch.field, placementFact);
          if (evSig === plSig) {
            const hasActivePendingHold =
              placementObs.held_reason !== undefined &&
              placementObs.held_reason !== null &&
              placementObs.held_reason.trim() !== '';
            evidenceVsPlacement = hasActivePendingHold ? 'held_pending' : 'match';
          } else {
            evidenceVsPlacement = 'drift';
            addDiscrepancy(
              'evidence_unplaced',
              'placement',
              'placement value diverges from authoritative source evidence',
            );
          }
        }
      } else if (
        isUndatedDisappearanceHold &&
        placementObs !== null &&
        placementFact !== null &&
        placementFact.vacancies.length === 0
      ) {
        evidenceVsPlacement = 'held_pending';
      } else if (placementObs !== null) {
        evidenceVsPlacement = 'missing_evidence';
      }

      // 5b. Placement vs Accepted Edition
      if (hasComparablePlacement || placementObs !== null) {
        if (attachedEdition === null) {
          placementVsEdition = 'missing_edition';
          addDiscrepancy(
            'placement_unbundled',
            'accepted_edition',
            'placed fact has not reached an accepted bundle edition',
          );
        } else if (!attachedEdition.accepted) {
          placementVsEdition = 'edition_not_accepted';
          addDiscrepancy(
            'edition_not_accepted',
            'accepted_edition',
            `edition ${attachedEdition.edition_version ?? '(unknown)'} is not yet accepted`,
          );
        } else if (hasComparablePlacement && hasComparableEdition) {
          const plSig = canonicalFactSignature(fieldWatch.field, placementFact);
          const edSig = canonicalFactSignature(fieldWatch.field, editionFact);
          if (plSig === edSig) {
            placementVsEdition = 'match';
          } else {
            placementVsEdition = 'drift';
            addDiscrepancy(
              'placement_unbundled',
              'accepted_edition',
              'accepted bundle edition diverges from stage placement',
            );
          }
        } else if (hasComparablePlacement && !hasComparableEdition) {
          placementVsEdition = 'missing_edition';
          addDiscrepancy(
            'placement_unbundled',
            'accepted_edition',
            'accepted edition is missing a value for placed fact',
          );
        } else {
          placementVsEdition = 'match';
        }
      } else if (attachedEdition !== null && !attachedEdition.accepted) {
        placementVsEdition = 'edition_not_accepted';
        addDiscrepancy(
          'edition_not_accepted',
          'accepted_edition',
          `edition ${attachedEdition.edition_version ?? '(unknown)'} is not yet accepted`,
        );
      }

      // Determine whether accepted edition reflects authoritative source evidence.
      if (attachedEdition !== null && attachedEdition.accepted) {
        if (
          isUndatedDisappearanceHold &&
          hasComparableEdition &&
          editionFact.vacancies.length === 0
        ) {
          editionMatchesEvidence = true;
        } else if (hasComparableEvidence && hasComparableEdition) {
          editionMatchesEvidence =
            canonicalFactSignature(fieldWatch.field, expectedFact) ===
            canonicalFactSignature(fieldWatch.field, editionFact);
        } else if (!hasComparableEvidence && hasComparableEdition) {
          editionMatchesEvidence = true;
        } else if (!hasComparableEvidence && !hasComparableEdition && placementObs === null) {
          editionMatchesEvidence = true;
        }
      }

      // 5c. Accepted Edition vs Served Public Page (NEVER assume served == accepted without receipt!)
      if (attachedEdition !== null && attachedEdition.accepted) {
        if (attachedPageReceipt === null || attachedPageReceipt.page_observed_at === null) {
          editionVsServed = 'missing_page_receipt';
          servedMatchesEdition = null;
          addDiscrepancy(
            'missing_page_receipt',
            'served_page',
            'no serving page receipt with page_observed_at recorded; served state cannot be assumed equal to accepted edition',
          );
        } else {
          const versionMismatch =
            attachedEdition.edition_version !== null &&
            attachedPageReceipt.edition_version !== null &&
            attachedPageReceipt.edition_version !== attachedEdition.edition_version;
          const receiptPredatesEdition =
            attachedEdition.published_at !== null &&
            attachedPageReceipt.page_observed_at < attachedEdition.published_at;
          const valueMismatch =
            hasComparableEdition &&
            hasComparableServed &&
            canonicalFactSignature(fieldWatch.field, editionFact) !==
              canonicalFactSignature(fieldWatch.field, servedFact);
          const missingServedValue = hasComparableEdition && !hasComparableServed;

          if (versionMismatch || receiptPredatesEdition) {
            editionVsServed = 'stale_after_edition';
            servedMatchesEdition = false;
            addDiscrepancy(
              'served_stale_after_edition',
              'served_page',
              receiptPredatesEdition
                ? 'serving page receipt predates accepted edition publication'
                : `public page serves edition ${attachedPageReceipt.edition_version ?? '(none)'} instead of accepted edition ${attachedEdition.edition_version ?? '(none)'}`,
            );
          } else if (valueMismatch || missingServedValue) {
            editionVsServed = 'drift';
            servedMatchesEdition = false;
            addDiscrepancy(
              'bundle_unserved',
              'served_page',
              'served public page value diverges from accepted bundle edition',
            );
          } else {
            editionVsServed = 'match';
            servedMatchesEdition = true;
          }
        }
      } else if (attachedPageReceipt !== null) {
        editionVsServed = 'missing_edition';
        servedMatchesEdition = null;
      }

      // Step 6: Compute strict edition latency & check 1-day edition publication target.
      const editionLatency = computeEditionLatency({
        sourcePublishedAt: earliestDueSource?.source_published_at ?? null,
        printedOn: earliestDueSource?.printed_on ?? null,
        printedProofRenewalBlocked,
        unchangedDownload,
        acceptedEdition: attachedEdition,
        pageReceipt: attachedPageReceipt,
        editionMatchesEvidence,
        servedMatchesEdition,
        targetDays: record.target_days,
      });

      const targetHours = record.target_days * 24;
      if (editionLatency.exceeds_target === true) {
        addDiscrepancy(
          'edition_target_overdue',
          'accepted_edition',
          `source-to-edition latency (${String(editionLatency.source_to_edition_hours)}h) exceeded ${String(record.target_days)}-day target`,
        );
      } else if (
        editionLatency.status === 'unknown' &&
        editionLatency.source_to_edition_hours !== null &&
        editionLatency.source_to_edition_hours > targetHours
      ) {
        addDiscrepancy(
          'edition_target_overdue',
          'accepted_edition',
          `source-to-edition latency (${String(editionLatency.source_to_edition_hours)}h) exceeded ${String(record.target_days)}-day target`,
        );
      } else if (
        editionLatency.source_published_at !== null &&
        !editionMatchesEvidence &&
        (sourceObsList.length > 0 || fieldWatch.proof.timestamps.published_at === null) &&
        Date.parse(now) - Date.parse(editionLatency.source_published_at) > targetHours * MS_PER_HOUR
      ) {
        addDiscrepancy(
          'edition_target_overdue',
          'accepted_edition',
          `due source published at ${editionLatency.source_published_at} still missing from accepted edition past ${String(record.target_days)}-day target`,
        );
      }

      // Step 7: Freshness / silence check and operator review case generation.
      let operatorCase: OperatorSilenceCase | null = null;
      const printedForFreshness = effectiveProof.timestamps.printed_on;
      const printedInstant = isExactIsoDay(printedForFreshness)
        ? `${printedForFreshness}T00:00:00.000Z`
        : null;
      const daysSincePrintedProof =
        printedInstant !== null ? daysBetween(printedInstant, now) : null;

      if (printedProofRenewalBlocked) {
        operatorCase = buildOperatorSilenceCase({
          watchKey: record.watch_key,
          slug: record.slug,
          field: fieldWatch.field,
          reason: 'unchanged_download_printed_proof_attempt',
          immediate: true,
          oldProof: fieldWatch.proof,
          competingSource: competingSourceUrl,
          lastSuccessfulExtractionAt,
          now,
          successfulReadCount,
          daysSincePrintedProof,
          effectiveReviewDays,
          silenceDays: record.silence_days,
          overdueOverride: record.election_schedule.expected_event_overdue,
        });
      } else if (undatedEvidence) {
        operatorCase = buildOperatorSilenceCase({
          watchKey: record.watch_key,
          slug: record.slug,
          field: fieldWatch.field,
          reason: 'undated_evidence',
          immediate: true,
          oldProof: fieldWatch.proof.source_url !== null ? fieldWatch.proof : effectiveProof,
          competingSource: competingSourceUrl,
          lastSuccessfulExtractionAt,
          now,
          successfulReadCount,
          daysSincePrintedProof: null,
          effectiveReviewDays,
          silenceDays: record.silence_days,
          overdueOverride: record.election_schedule.expected_event_overdue,
        });
      } else if (daysSincePrintedProof !== null && daysSincePrintedProof > effectiveReviewDays) {
        const stalledWithReads =
          successfulReadCount >= 1 &&
          (unchangedDownload ||
            sourceObsList.every(
              (obs) =>
                obs.printed_on === null ||
                obs.printed_on === undefined ||
                obs.printed_on === fieldWatch.proof.timestamps.printed_on,
            ));
        if (stalledWithReads) {
          addDiscrepancy(
            'evidence_stalled_despite_successful_reads',
            'evidence',
            `evidence printed proof (${printedForFreshness ?? 'none'}) stalled for ${String(daysSincePrintedProof)}d (> ${String(effectiveReviewDays)}d threshold) despite ${String(successfulReadCount)} successful read(s)`,
          );
          operatorCase = buildOperatorSilenceCase({
            watchKey: record.watch_key,
            slug: record.slug,
            field: fieldWatch.field,
            reason: 'stalled_despite_successful_reads',
            immediate: record.election_schedule.expected_event_overdue,
            oldProof: fieldWatch.proof.source_url !== null ? fieldWatch.proof : effectiveProof,
            competingSource: competingSourceUrl,
            lastSuccessfulExtractionAt,
            now,
            successfulReadCount,
            daysSincePrintedProof,
            effectiveReviewDays,
            silenceDays: record.silence_days,
            overdueOverride: record.election_schedule.expected_event_overdue,
          });
        } else {
          addDiscrepancy(
            'silence_threshold_exceeded',
            'evidence',
            `printed proof (${printedForFreshness ?? 'none'}) exceeded ${String(effectiveReviewDays)}d freshness/silence threshold (${String(daysSincePrintedProof)}d old)`,
          );
          operatorCase = buildOperatorSilenceCase({
            watchKey: record.watch_key,
            slug: record.slug,
            field: fieldWatch.field,
            reason: 'silence_threshold_exceeded',
            immediate: record.election_schedule.expected_event_overdue,
            oldProof: fieldWatch.proof.source_url !== null ? fieldWatch.proof : effectiveProof,
            competingSource: competingSourceUrl,
            lastSuccessfulExtractionAt,
            now,
            successfulReadCount,
            daysSincePrintedProof,
            effectiveReviewDays,
            silenceDays: record.silence_days,
            overdueOverride: record.election_schedule.expected_event_overdue,
          });
        }
      }

      if (operatorCase !== null && !operatorCasesById.has(operatorCase.case_id)) {
        operatorCasesById.set(operatorCase.case_id, operatorCase);
      }

      const servingBoundaryVerified =
        attachedEdition !== null &&
        attachedEdition.accepted &&
        attachedPageReceipt !== null &&
        attachedPageReceipt.page_observed_at !== null &&
        servedMatchesEdition === true;

      const fieldPassed = fieldDiscrepancies.length === 0;

      verifications.push(
        FieldBoundaryVerificationSchema.parse({
          watch_key: record.watch_key,
          slug: record.slug,
          field: fieldWatch.field,
          field_status: 'active',
          due: true,
          passed: fieldPassed,
          earliest_due_source: earliestDueSource,
          attached_edition: attachedEdition,
          attached_page_receipt: attachedPageReceipt,
          edition_latency: editionLatency,
          comparisons: {
            evidence_vs_placement: evidenceVsPlacement,
            placement_vs_edition: placementVsEdition,
            edition_vs_served: editionVsServed,
            served_matches_edition: servedMatchesEdition,
            serving_boundary_verified: servingBoundaryVerified,
          },
          boundary_identities: boundaryIdentities,
          discrepancies: fieldDiscrepancies,
          operator_case: operatorCase,
          effective_review_days: effectiveReviewDays,
          silence_days: record.silence_days,
          overdue_override: record.election_schedule.expected_event_overdue,
          effective_proof: effectiveProof,
        }),
      );
    }
  }

  const sortedDiscrepancies = [...allDiscrepancies].sort(
    (a, b) =>
      byteOrder(a.watch_key, b.watch_key) ||
      byteOrder(a.field, b.field) ||
      byteOrder(a.code, b.code) ||
      byteOrder(a.layer, b.layer),
  );
  const sortedCases = [...operatorCasesById.values()].sort((a, b) =>
    byteOrder(a.case_id, b.case_id),
  );
  const sortedUnmatched = [...unmatched].sort(
    (a, b) =>
      byteOrder(a.layer, b.layer) ||
      byteOrder(a.office_lookup, b.office_lookup) ||
      byteOrder(a.field, b.field),
  );

  const discrepanciesByCode: Record<string, number> = {};
  for (const d of sortedDiscrepancies) {
    discrepanciesByCode[d.code] = (discrepanciesByCode[d.code] ?? 0) + 1;
  }

  let dueFieldsChecked = 0;
  let passedFields = 0;
  let failedFields = 0;
  let excludedFields = 0;
  let verifiedServingBoundaries = 0;
  let missingPageReceipts = 0;
  let measuredLatencies = 0;
  let unknownLatencies = 0;
  let oldTested = 0;
  let newTested = 0;
  let reElectedTested = 0;

  for (const v of verifications) {
    if (v.field_status !== 'active') {
      excludedFields += 1;
      continue;
    }
    if (!v.due) continue;
    dueFieldsChecked += 1;
    if (v.passed) passedFields += 1;
    else failedFields += 1;
    if (v.comparisons.serving_boundary_verified) verifiedServingBoundaries += 1;
    if (v.comparisons.edition_vs_served === 'missing_page_receipt') missingPageReceipts += 1;
    if (v.edition_latency.status === 'measured') measuredLatencies += 1;
    else unknownLatencies += 1;
    for (const identity of v.boundary_identities) {
      if (identity.role === 'old') oldTested += 1;
      else if (identity.role === 'new') newTested += 1;
      else reElectedTested += 1;
    }
  }

  const summary: OfficeWatchBoundarySummary = {
    offices_checked: activeRecords.length,
    fields_evaluated: verifications.length,
    due_fields_checked: dueFieldsChecked,
    passed_fields: passedFields,
    failed_fields: failedFields,
    excluded_fields: excludedFields,
    verified_serving_boundaries: verifiedServingBoundaries,
    missing_page_receipts: missingPageReceipts,
    measured_latencies: measuredLatencies,
    unknown_latencies: unknownLatencies,
    operator_cases_total: sortedCases.length,
    immediate_review_cases: sortedCases.filter((c) => c.immediate).length,
    total_discrepancies: sortedDiscrepancies.length,
    discrepancies_by_code: discrepanciesByCode,
    boundary_identities_tested: {
      old: oldTested,
      new: newTested,
      re_elected: reElectedTested,
    },
    unmatched_observations: sortedUnmatched.length,
  };

  return {
    checked_at: now,
    today,
    passed: sortedDiscrepancies.length === 0 && sortedUnmatched.length === 0,
    verifications,
    discrepancies: sortedDiscrepancies,
    operator_cases: sortedCases,
    unmatched_observations: sortedUnmatched,
    summary,
  };
}

/**
 * Projects a boundary verification report into a standard PII-free bundle `CheckResult` for
 * shadow-mode reporting alongside existing bundle checks.
 */
export function toBoundaryCheckResult(report: OfficeWatchBoundaryReport): CheckResult {
  const failures: Record<string, number> = { ...report.summary.discrepancies_by_code };
  if (report.summary.unmatched_observations > 0) {
    failures['unmatched_observations'] = report.summary.unmatched_observations;
  }

  if (report.passed) {
    return {
      name: OFFICE_WATCH_BOUNDARY_CHECK,
      passed: true,
      detail: cut(
        `offices=${String(report.summary.offices_checked)} due_fields=${String(report.summary.due_fields_checked)} verified_serving=${String(report.summary.verified_serving_boundaries)} measured_latency=${String(report.summary.measured_latencies)} unknown_latency=${String(report.summary.unknown_latencies)}`,
      ),
    };
  }

  const kindParts = Object.entries(failures)
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([code, count]) => `${code}=${String(count)}`);
  const firstKeys = [
    ...new Set(
      report.discrepancies.map((d) => d.slug ?? d.watch_key).filter((key) => !looksPersonal(key)),
    ),
  ].slice(0, FIRST_REPORTED);

  const detail =
    firstKeys.length === 0
      ? kindParts.join('; ')
      : `${kindParts.join('; ')}; first: ${firstKeys.join(', ')}`;

  return {
    name: OFFICE_WATCH_BOUNDARY_CHECK,
    passed: false,
    detail: cut(detail),
    failures,
  };
}

/** Convenience list of every field monitored by boundary checks. */
export const BOUNDARY_CHECK_FIELDS = OFFICE_WATCH_FIELDS;

/** Helper to construct an empty watch proof when seeding operator-case test expectations. */
export { emptyWatchProof };
export type { FieldWatch };
