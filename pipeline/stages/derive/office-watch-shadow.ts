// Shadow-mode office watch runner, daily due-check generator, and generation-preserving
// Stage 10 adapter.
//
// Core invariants:
// 1. Every sized office strictly partitions capacity into `current_named_slots`,
//    `confirmed_vacancies`, and `unresolved_slots`. Only `unresolved_slots > 0` triggers
//    `open_seat_discovery`; confirmed dated vacancies schedule `vacancy_followup` with
//    `open_slots = 0` for name discovery.
// 2. Unknown-size bodies retain holder observations as evidence (`held_holder_observations`)
//    while leaving numeric capacity and filled counts unresolved (`null`).
// 3. Observation freshness uses actual observation/publication timestamps only — never future
//    `effective_on` dates (which schedule future work instead of suppressing earlier checks).
// 4. Field watches separate `due`, `fresh`, `missing_proof`, `unsupported`, `inapplicable`,
//    and `temporarily_blocked` states so unchanged fixtures never re-dispatch non-actionable
//    fields while keeping unknowns visible.
// 5. Replacing a prior watch generation requires a valid state, edition version, input digest,
//    record count, and passing invariant audit; failed shadow runs preserve the prior generation.
import { createHash } from 'node:crypto';
import {
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { BElection, BOffice, BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../../lib/runner.ts';
import type { SlugRegistry } from '../../lib/slug.ts';
import type { VacancyRow } from '../local/holders.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  OFFICE_WATCH_FIELDS,
  OFFICE_WATCH_FILES,
  OfficeWatchFieldNameSchema,
  OfficeWatchRecordSchema,
  RouteUrlSchema,
  UnresolvedMigrationSchema,
  buildOfficeWatchInputFromStageRows,
  upsertOfficeWatch,
  verifyOfficeWatchInvariants,
} from './office-watch.ts';
import type {
  OfficeWatchAuditResult,
  OfficeWatchFieldName,
  OfficeWatchRecord,
  SourceRouteInput,
  UnresolvedMigration,
  UpsertOfficeWatchResult,
  WatchProof,
  WatchProofInput,
} from './office-watch.ts';
import { DERIVE_STAGE, byteOrder } from './output.ts';
import type { ElectRow } from './output.ts';
import { planFieldPropagation } from './field-dependencies.ts';
import type { FieldPropagationPlan } from './field-dependencies.ts';

/** Stage-10 shadow output name for the daily list of due office watch checks. */
export const OFFICE_WATCH_DUE_CHECKS_FILE = 'office_watch_due_checks' as const;

/** Stage-10 shadow output name for generation metadata guarding atomic replacement. */
export const OFFICE_WATCH_META_FILE = 'office_watch_meta' as const;

const MS_PER_DAY = 86_400_000;

/** Fields with automated collectors/readers available by default across local and state offices. */
const DEFAULT_SUPPORTED_FIELDS: ReadonlySet<OfficeWatchFieldName> = new Set([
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
  'eligibility',
]);

const ELECTION_DEPENDENT_FIELDS: ReadonlySet<OfficeWatchFieldName> = new Set([
  'candidates',
  'last_result',
  'how_to_run',
]);

export const OfficeWatchCheckKindSchema = z.enum([
  'transition_check',
  'open_seat_discovery',
  'vacancy_followup',
  'filled_refresh',
  'capacity_review',
  'placeholder_review',
]);
export type OfficeWatchCheckKind = z.infer<typeof OfficeWatchCheckKindSchema>;

export const OfficeWatchNextActionSchema = z.enum([
  'transition_verification',
  'open_seat_name_search',
  'vacancy_appointment_or_special_check',
  'routine_holder_refresh',
  'capacity_size_verification',
  'placeholder_graduation_review',
]);
export type OfficeWatchNextAction = z.infer<typeof OfficeWatchNextActionSchema>;

export const FieldReadinessBucketSchema = z.enum([
  'due',
  'fresh',
  'missing_proof',
  'unsupported',
  'inapplicable',
  'temporarily_blocked',
]);
export type FieldReadinessBucket = z.infer<typeof FieldReadinessBucketSchema>;

export const OfficeFieldReadinessSchema = z.strictObject({
  watch_key: z.string().min(1).max(900),
  slug: SlugSchema.nullable(),
  due_fields: z.array(OfficeWatchFieldNameSchema),
  fresh_fields: z.array(OfficeWatchFieldNameSchema),
  missing_proof_fields: z.array(OfficeWatchFieldNameSchema),
  unsupported_fields: z.array(OfficeWatchFieldNameSchema),
  inapplicable_fields: z.array(OfficeWatchFieldNameSchema),
  temporarily_blocked_fields: z.array(OfficeWatchFieldNameSchema),
  next_effective_on: IsoDateSchema.nullable(),
});
export type OfficeFieldReadiness = z.infer<typeof OfficeFieldReadinessSchema>;

export const OfficeWatchDueCheckSchema = z.strictObject({
  watch_key: z.string().min(1).max(900),
  state: StateCodeSchema,
  slug: SlugSchema.nullable(),
  edition_version: z.string().min(1).max(120).nullable(),
  jurisdiction_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  signal: z.enum(['transition', 'event', 'discover']),
  capacity_mode: z.enum(['sized', 'unknown_size', 'placeholder']),
  sized_slots: z.int().min(1).max(1000).nullable(),
  /** Numeric filled slots for sized/placeholder offices; `null` for unknown-size bodies. */
  filled_slots: z.int().min(0).max(1000).nullable(),
  /** Confirmed dated vacancies for sized/placeholder offices; `null` for unknown-size bodies. */
  vacant_slots: z.int().min(0).max(1000).nullable(),
  /** Unresolved slots needing name discovery (`sized - named - vacant`); `null` for unknown-size bodies. */
  open_slots: z.int().min(0).max(1000).nullable(),
  /** Retained holder observations held outside numeric capacity counts (e.g. unknown-size bodies). */
  held_holder_observations: z.int().min(0).max(1000),
  /** True only when a sized office has `unresolved_slots > 0`; never inferred from missing routes or confirmed vacancies. */
  seat_open: z.boolean(),
  /** Whether the watch record currently holds a primary source URL/route. */
  has_primary_route: z.boolean(),
  route_count: z.int().min(0).max(2),
  check_kind: OfficeWatchCheckKindSchema,
  next_action: OfficeWatchNextActionSchema,
  due_fields: z.array(OfficeWatchFieldNameSchema).min(1),
  missing_proof_fields: z.array(OfficeWatchFieldNameSchema),
  unsupported_fields: z.array(OfficeWatchFieldNameSchema),
  inapplicable_fields: z.array(OfficeWatchFieldNameSchema),
  temporarily_blocked_fields: z.array(OfficeWatchFieldNameSchema),
  due_on: IsoDateSchema,
  next_effective_on: IsoDateSchema.nullable(),
  primary_route_url: RouteUrlSchema.nullable(),
  secondary_route_url: RouteUrlSchema.nullable(),
});
export type OfficeWatchDueCheck = z.infer<typeof OfficeWatchDueCheckSchema>;

export const OfficeWatchGenerationMetaSchema = z.strictObject({
  state: StateCodeSchema,
  edition_version: z.string().min(1).max(120),
  input_digest: Hex64Schema,
  record_count: z.int().nonnegative(),
  due_check_count: z.int().nonnegative(),
  audit_passed: z.boolean(),
  status: z.enum(['complete', 'preserved_previous']),
  generated_at: IsoInstantSchema,
});
export type OfficeWatchGenerationMeta = z.infer<typeof OfficeWatchGenerationMetaSchema>;

export type OfficeWatchSeatOccupancy = {
  readonly current_named_slots: number | null;
  readonly confirmed_vacancies: number | null;
  readonly unresolved_slots: number | null;
  readonly filled_slots: number | null;
  readonly vacant_slots: number | null;
  readonly open_slots: number | null;
  readonly held_holder_observations: number;
  readonly seat_open: boolean;
  readonly has_primary_route: boolean;
};

export type OfficeWatchDueSummary = {
  readonly total_due_offices: number;
  readonly open_seat_offices: number;
  readonly open_slots: number;
  readonly vacancy_followup_offices: number;
  readonly confirmed_vacant_slots: number;
  readonly filled_offices: number;
  readonly filled_without_route_offices: number;
  readonly transition_offices: number;
  readonly unknown_size_offices: number;
  readonly placeholder_offices: number;
  readonly duplicate_watch_keys: number;
  readonly field_bucket_counts: Readonly<Record<FieldReadinessBucket, number>>;
};

export type BuildOfficeWatchDueChecksResult = {
  readonly checks: readonly OfficeWatchDueCheck[];
  readonly readiness: readonly OfficeFieldReadiness[];
  readonly summary: OfficeWatchDueSummary;
};

/**
 * Computes seat occupancy strictly from the edition's slot partition:
 * - Sized offices partition `sized_slots` strictly into `current_named_slots + confirmed_vacancies + unresolved_slots`.
 *   Only `unresolved_slots > 0` makes `seat_open = true` (`open_slots = unresolved_slots`).
 *   A confirmed dated vacancy has `open_slots = 0` for name discovery (`seat_open = false`).
 * - Placeholder offices carry zero numeric elected seats (`seat_open = false`, `open_slots = 0`).
 * - Unknown-size offices keep numeric capacity, filled, vacant, and open counts unresolved (`null`)
 *   while retaining observed holders in `held_holder_observations` as evidence.
 *
 * Route availability (`routes.primary`) is reported independently and never affects `seat_open`.
 */
export function seatOccupancyFromEdition(record: OfficeWatchRecord): OfficeWatchSeatOccupancy {
  const hasPrimaryRoute = record.routes.primary !== null;
  const heldEditionHolders = record.held_observations.filter(
    (obs) => obs.observation_kind === 'holder',
  ).length;
  if (record.capacity_mode === 'placeholder') {
    return {
      current_named_slots: 0,
      confirmed_vacancies: 0,
      unresolved_slots: 0,
      filled_slots: 0,
      vacant_slots: 0,
      open_slots: 0,
      held_holder_observations: heldEditionHolders,
      seat_open: false,
      has_primary_route: hasPrimaryRoute,
    };
  }
  if (record.capacity_mode === 'sized' && record.sized_slots !== null) {
    const namedSlots = record.named_slots.length;
    const vacantSlots = record.vacant_slots.length;
    const unresolvedSlots = Math.max(0, record.sized_slots - namedSlots - vacantSlots);
    return {
      current_named_slots: namedSlots,
      confirmed_vacancies: vacantSlots,
      unresolved_slots: unresolvedSlots,
      filled_slots: namedSlots,
      vacant_slots: vacantSlots,
      open_slots: unresolvedSlots,
      held_holder_observations: heldEditionHolders,
      seat_open: unresolvedSlots > 0,
      has_primary_route: hasPrimaryRoute,
    };
  }
  // Unknown-size body: retain observations as evidence without assigning numeric filled counts.
  return {
    current_named_slots: null,
    confirmed_vacancies: null,
    unresolved_slots: null,
    filled_slots: null,
    vacant_slots: null,
    open_slots: null,
    held_holder_observations: heldEditionHolders,
    seat_open: false,
    has_primary_route: hasPrimaryRoute,
  };
}

function isoDayOfTimestamp(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.length < 4) return null;
  if (value.length >= 10) {
    const prefix = value.slice(0, 10);
    return IsoDateSchema.safeParse(prefix).success ? prefix : null;
  }
  if (/^\d{4}-\d{2}$/u.test(value)) {
    const candidate = `${value}-01`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  if (/^\d{4}$/u.test(value)) {
    const candidate = `${value}-01-01`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  return null;
}

/**
 * Latest actual observation or publication day of a proof. Deliberately excludes `effective_on`
 * because a future effective date schedules upcoming work and must never count as a later
 * observation or suppress an earlier check.
 */
export function latestProofDayOf(proof: WatchProof): string | null {
  const ts = proof.timestamps;
  const candidates = [
    isoDayOfTimestamp(ts.printed_on),
    isoDayOfTimestamp(ts.certified_on),
    isoDayOfTimestamp(ts.page_observed_at),
    isoDayOfTimestamp(ts.seen_at),
  ].filter((day): day is string => day !== null);
  if (candidates.length === 0) return null;
  candidates.sort(byteOrder);
  return candidates.at(-1) ?? null;
}

function effectiveDayOfProof(proof: WatchProof): string | null {
  return isoDayOfTimestamp(proof.timestamps.effective_on);
}

function daysBetween(earlierIsoDay: string, laterIsoDay: string): number {
  const earlierMs = Date.parse(`${earlierIsoDay}T00:00:00.000Z`);
  const laterMs = Date.parse(`${laterIsoDay}T00:00:00.000Z`);
  if (Number.isNaN(earlierMs) || Number.isNaN(laterMs)) return Number.POSITIVE_INFINITY;
  return Math.floor((laterMs - earlierMs) / MS_PER_DAY);
}

function proofNeedsCheck(
  proof: WatchProof,
  today: string,
  effectiveReviewDays: number,
): { readonly due: boolean; readonly futureEffectiveOn: string | null } {
  const lastObs = latestProofDayOf(proof);
  const effectiveOn = effectiveDayOfProof(proof);
  const futureEffectiveOn = effectiveOn !== null && effectiveOn > today ? effectiveOn : null;
  if (lastObs === null) {
    return { due: true, futureEffectiveOn };
  }
  if (daysBetween(lastObs, today) >= effectiveReviewDays) {
    return { due: true, futureEffectiveOn };
  }
  if (effectiveOn !== null && effectiveOn <= today && lastObs < effectiveOn) {
    return { due: true, futureEffectiveOn };
  }
  return { due: false, futureEffectiveOn };
}

export type BuildDueChecksOptions = {
  readonly supportedFields?: ReadonlySet<OfficeWatchFieldName> | undefined;
};

/**
 * Produces the deterministic daily list of due office-watch checks and per-office field readiness
 * classifications for all active records. Each active office appears at most once (keyed by
 * `watch_key`). Non-actionable unproved fields stay separated into `missing_proof`, `unsupported`,
 * `inapplicable`, and `temporarily_blocked` buckets rather than being re-dispatched daily.
 */
export function buildOfficeWatchDailyDueChecks(
  records: readonly OfficeWatchRecord[],
  today: string,
  opts: BuildDueChecksOptions = {},
): BuildOfficeWatchDueChecksResult {
  const parsedToday = IsoDateSchema.parse(today);
  const supportedFields = opts.supportedFields ?? DEFAULT_SUPPORTED_FIELDS;
  const sortedRecords = [...records].sort((a, b) => byteOrder(a.watch_key, b.watch_key));
  const seenKeys = new Set<string>();
  const checks: OfficeWatchDueCheck[] = [];
  const readiness: OfficeFieldReadiness[] = [];
  let duplicateWatchKeys = 0;
  let openSeatOffices = 0;
  let openSlotsTotal = 0;
  let vacancyFollowupOffices = 0;
  let confirmedVacantSlotsTotal = 0;
  let filledOffices = 0;
  let filledWithoutRouteOffices = 0;
  let transitionOffices = 0;
  let unknownSizeOffices = 0;
  let placeholderOffices = 0;

  const bucketCounts: Record<FieldReadinessBucket, number> = {
    due: 0,
    fresh: 0,
    missing_proof: 0,
    unsupported: 0,
    inapplicable: 0,
    temporarily_blocked: 0,
  };

  for (const record of sortedRecords) {
    if (record.lifecycle !== 'active') continue;
    if (seenKeys.has(record.watch_key)) {
      duplicateWatchKeys += 1;
      continue;
    }
    seenKeys.add(record.watch_key);

    const occupancy = seatOccupancyFromEdition(record);
    const dueFields: OfficeWatchFieldName[] = [];
    const freshFields: OfficeWatchFieldName[] = [];
    const missingProofFields: OfficeWatchFieldName[] = [];
    const unsupportedFields: OfficeWatchFieldName[] = [];
    const inapplicableFields: OfficeWatchFieldName[] = [];
    const temporarilyBlockedFields: OfficeWatchFieldName[] = [];
    let nextEffectiveOn: string | null = null;

    const noteFutureEffective = (day: string | null): void => {
      if (day === null || day <= parsedToday) return;
      if (nextEffectiveOn === null || day < nextEffectiveOn) {
        nextEffectiveOn = day;
      }
    };

    for (const watch of record.field_watches) {
      if (watch.status === 'excluded' || watch.status === 'not_applicable') {
        inapplicableFields.push(watch.field);
        bucketCounts.inapplicable += 1;
        continue;
      }
      if (watch.status === 'temporarily_blocked') {
        temporarilyBlockedFields.push(watch.field);
        bucketCounts.temporarily_blocked += 1;
        continue;
      }

      if (watch.field === 'holder') {
        if (record.capacity_mode === 'placeholder') {
          inapplicableFields.push(watch.field);
          bucketCounts.inapplicable += 1;
          continue;
        }
        if (record.capacity_mode === 'unknown_size') {
          missingProofFields.push(watch.field);
          bucketCounts.missing_proof += 1;
          continue;
        }

        // Sized office: inspect unresolved slots, named slots' individual clocks, and confirmed vacancies.
        let holderDue = false;
        let holderMissing = false;

        if ((occupancy.unresolved_slots ?? 0) > 0) {
          holderDue = true;
          holderMissing = true;
        }

        for (const slot of record.named_slots) {
          const check = proofNeedsCheck(slot.proof, parsedToday, watch.effective_review_days);
          noteFutureEffective(check.futureEffectiveOn);
          if (check.due) {
            holderDue = true;
          }
        }

        if (record.vacant_slots.length > 0 && (occupancy.unresolved_slots ?? 0) === 0) {
          const hasFollowupPlan =
            record.appointments.length > 0 || record.election_schedule.has_scheduled_date;
          if (!hasFollowupPlan) {
            holderDue = true;
          }
          for (const slot of record.vacant_slots) {
            const check = proofNeedsCheck(slot.proof, parsedToday, watch.effective_review_days);
            noteFutureEffective(check.futureEffectiveOn);
            if (check.due) {
              holderDue = true;
            }
          }
        }

        // Also inspect the watch-level holder proof (e.g. when a future effective_on is attached).
        const watchCheck = proofNeedsCheck(watch.proof, parsedToday, watch.effective_review_days);
        noteFutureEffective(watchCheck.futureEffectiveOn);
        if (watch.overdue_override || (latestProofDayOf(watch.proof) !== null && watchCheck.due)) {
          holderDue = true;
        }

        if (holderMissing) {
          missingProofFields.push(watch.field);
          bucketCounts.missing_proof += 1;
        }
        if (holderDue) {
          dueFields.push(watch.field);
          bucketCounts.due += 1;
        } else {
          freshFields.push(watch.field);
          bucketCounts.fresh += 1;
        }
        continue;
      }

      if (watch.field === 'office_exists') {
        const lastObs = latestProofDayOf(watch.proof);
        const check = proofNeedsCheck(watch.proof, parsedToday, watch.effective_review_days);
        noteFutureEffective(check.futureEffectiveOn);

        if (record.capacity_mode === 'placeholder' || record.capacity_mode === 'unknown_size') {
          if (lastObs === null) {
            missingProofFields.push(watch.field);
            bucketCounts.missing_proof += 1;
          }
          if (watch.overdue_override || check.due || record.capacity_mode === 'unknown_size') {
            dueFields.push(watch.field);
            bucketCounts.due += 1;
          } else {
            freshFields.push(watch.field);
            bucketCounts.fresh += 1;
          }
          continue;
        }

        if (lastObs === null) {
          missingProofFields.push(watch.field);
          bucketCounts.missing_proof += 1;
          if (watch.overdue_override) {
            dueFields.push(watch.field);
            bucketCounts.due += 1;
          }
          continue;
        }
        if (watch.overdue_override || check.due) {
          dueFields.push(watch.field);
          bucketCounts.due += 1;
        } else {
          freshFields.push(watch.field);
          bucketCounts.fresh += 1;
        }
        continue;
      }

      // All other fields: placeholders do not dispatch non-structural checks.
      if (record.capacity_mode === 'placeholder') {
        inapplicableFields.push(watch.field);
        bucketCounts.inapplicable += 1;
        continue;
      }

      const lastObs = latestProofDayOf(watch.proof);
      const check = proofNeedsCheck(watch.proof, parsedToday, watch.effective_review_days);
      noteFutureEffective(check.futureEffectiveOn);

      if (lastObs !== null) {
        if (watch.overdue_override || check.due) {
          dueFields.push(watch.field);
          bucketCounts.due += 1;
        } else {
          freshFields.push(watch.field);
          bucketCounts.fresh += 1;
        }
        continue;
      }

      // No prior proof yet: classify without blindly re-dispatching on every day+1 repeat.
      if (!supportedFields.has(watch.field)) {
        unsupportedFields.push(watch.field);
        bucketCounts.unsupported += 1;
        continue;
      }
      if (
        ELECTION_DEPENDENT_FIELDS.has(watch.field) &&
        !record.election_schedule.has_scheduled_date
      ) {
        inapplicableFields.push(watch.field);
        bucketCounts.inapplicable += 1;
        continue;
      }
      missingProofFields.push(watch.field);
      bucketCounts.missing_proof += 1;
    }

    // Track pending winners' future takes_office_on dates as scheduled future effective boundaries.
    for (const pending of record.election_schedule.pending_winners) {
      if (pending.takes_office_on !== null) {
        noteFutureEffective(pending.takes_office_on);
      }
    }

    readiness.push(
      OfficeFieldReadinessSchema.parse({
        watch_key: record.watch_key,
        slug: record.slug,
        due_fields: dueFields,
        fresh_fields: freshFields,
        missing_proof_fields: missingProofFields,
        unsupported_fields: unsupportedFields,
        inapplicable_fields: inapplicableFields,
        temporarily_blocked_fields: temporarilyBlockedFields,
        next_effective_on: nextEffectiveOn,
      }),
    );

    if (dueFields.length === 0) continue;

    const isConfirmedVacancyFollowup =
      record.capacity_mode === 'sized' &&
      (occupancy.unresolved_slots ?? 0) === 0 &&
      (occupancy.confirmed_vacancies ?? 0) > 0;

    const checkKind: OfficeWatchCheckKind =
      record.capacity_mode === 'placeholder'
        ? 'placeholder_review'
        : record.capacity_mode === 'unknown_size'
          ? 'capacity_review'
          : record.signal === 'transition'
            ? 'transition_check'
            : occupancy.seat_open
              ? 'open_seat_discovery'
              : isConfirmedVacancyFollowup
                ? 'vacancy_followup'
                : 'filled_refresh';

    const nextAction: OfficeWatchNextAction =
      checkKind === 'placeholder_review'
        ? 'placeholder_graduation_review'
        : checkKind === 'capacity_review'
          ? 'capacity_size_verification'
          : checkKind === 'transition_check'
            ? 'transition_verification'
            : checkKind === 'open_seat_discovery'
              ? 'open_seat_name_search'
              : checkKind === 'vacancy_followup'
                ? 'vacancy_appointment_or_special_check'
                : 'routine_holder_refresh';

    const row = OfficeWatchDueCheckSchema.parse({
      watch_key: record.watch_key,
      state: record.identity.state,
      slug: record.slug,
      edition_version: record.edition_version,
      jurisdiction_key: record.identity.jurisdiction_key,
      office_type_id: record.identity.office_type_id,
      signal: record.signal,
      capacity_mode: record.capacity_mode,
      sized_slots: record.sized_slots,
      filled_slots: occupancy.filled_slots,
      vacant_slots: occupancy.vacant_slots,
      open_slots: occupancy.open_slots,
      held_holder_observations: occupancy.held_holder_observations,
      seat_open: occupancy.seat_open,
      has_primary_route: occupancy.has_primary_route,
      route_count: record.routes.route_count,
      check_kind: checkKind,
      next_action: nextAction,
      due_fields: dueFields,
      missing_proof_fields: missingProofFields,
      unsupported_fields: unsupportedFields,
      inapplicable_fields: inapplicableFields,
      temporarily_blocked_fields: temporarilyBlockedFields,
      due_on: parsedToday,
      next_effective_on: nextEffectiveOn,
      primary_route_url: record.routes.primary?.url ?? null,
      secondary_route_url: record.routes.secondary?.url ?? null,
    });
    checks.push(row);

    if (record.capacity_mode === 'placeholder') {
      placeholderOffices += 1;
    } else if (record.capacity_mode === 'unknown_size') {
      unknownSizeOffices += 1;
    } else if (occupancy.seat_open) {
      openSeatOffices += 1;
      openSlotsTotal += occupancy.open_slots ?? 0;
    } else if (isConfirmedVacancyFollowup) {
      vacancyFollowupOffices += 1;
      confirmedVacantSlotsTotal += occupancy.confirmed_vacancies ?? 0;
    } else {
      filledOffices += 1;
      if (!occupancy.has_primary_route) {
        filledWithoutRouteOffices += 1;
      }
    }
    if (record.signal === 'transition') {
      transitionOffices += 1;
    }
  }

  return {
    checks,
    readiness,
    summary: {
      total_due_offices: checks.length,
      open_seat_offices: openSeatOffices,
      open_slots: openSlotsTotal,
      vacancy_followup_offices: vacancyFollowupOffices,
      confirmed_vacant_slots: confirmedVacantSlotsTotal,
      filled_offices: filledOffices,
      filled_without_route_offices: filledWithoutRouteOffices,
      transition_offices: transitionOffices,
      unknown_size_offices: unknownSizeOffices,
      placeholder_offices: placeholderOffices,
      duplicate_watch_keys: duplicateWatchKeys,
      field_bucket_counts: bucketCounts,
    },
  };
}

export type RunOfficeWatchShadowInput = {
  readonly state: string;
  readonly now: string;
  readonly today: string;
  readonly editionVersion?: string | null | undefined;
  readonly mapVintage?: string | null | undefined;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officeholders: readonly BOfficeholder[];
  readonly elections?: readonly BElection[] | undefined;
  readonly elects?: readonly ElectRow[] | undefined;
  readonly vacancies?: readonly VacancyRow[] | undefined;
  readonly previousRecords?: readonly OfficeWatchRecord[] | undefined;
  readonly previousMigrations?: readonly UnresolvedMigration[] | undefined;
  readonly previousSlugRegistry?: SlugRegistry | undefined;
  readonly routesByOffice?: ReadonlyMap<string, readonly SourceRouteInput[]> | undefined;
  readonly fieldProofsByOffice?:
    | ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, WatchProofInput>>>>
    | undefined;
  readonly blockedFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly inapplicableFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly supportedFields?: ReadonlySet<OfficeWatchFieldName> | undefined;
  readonly transitionKeys?: ReadonlySet<string> | undefined;
  readonly overdueKeys?: ReadonlySet<string> | undefined;
};

export type RunOfficeWatchShadowResult = {
  readonly watch: UpsertOfficeWatchResult;
  readonly audit: OfficeWatchAuditResult;
  readonly dueChecks: readonly OfficeWatchDueCheck[];
  readonly readiness: readonly OfficeFieldReadiness[];
  readonly dueSummary: OfficeWatchDueSummary;
  readonly inputDigest: string;
};

/** Computes a deterministic SHA-256 digest of a state's shadow watch inputs. */
export function computeShadowWatchInputDigest(
  input: Pick<
    RunOfficeWatchShadowInput,
    | 'state'
    | 'today'
    | 'offices'
    | 'officeRefs'
    | 'officeholders'
    | 'elections'
    | 'elects'
    | 'vacancies'
  >,
): string {
  const hash = createHash('sha256');
  const officeKeys = input.offices
    .map((o) => `${o.slug}:${String(o.seats)}:${String(o.placeholder)}`)
    .sort(byteOrder);
  const holderKeys = input.officeholders
    .map(
      (h) =>
        `${h.office_key}|${h.person_key}|${h.since ?? ''}|${h.term_end ?? ''}|${h.until ?? ''}`,
    )
    .sort(byteOrder);
  const vacancyKeys = (input.vacancies ?? [])
    .map((v) => `${v.office_key}|${v.seat_label ?? ''}|${v.start ?? ''}`)
    .sort(byteOrder);
  const electKeys = (input.elects ?? [])
    .map((e) => `${e.office_key}|${e.person_key}|${e.takes_office_on ?? ''}`)
    .sort(byteOrder);
  hash.update(
    JSON.stringify({
      state: input.state,
      today: input.today,
      offices: officeKeys,
      refs: input.officeRefs.length,
      holders: holderKeys,
      elections: (input.elections ?? []).length,
      elects: electKeys,
      vacancies: vacancyKeys,
    }),
  );
  return hash.digest('hex');
}

/**
 * Runs the shadow-mode office watch upsert, structural invariant audit, and daily due-check
 * list builder for one state's post-Stage-10 rows.
 */
export function runOfficeWatchShadowForState(
  input: RunOfficeWatchShadowInput,
): RunOfficeWatchShadowResult {
  const inputDigest = computeShadowWatchInputDigest(input);
  const watchInput = buildOfficeWatchInputFromStageRows(input);
  const watch = upsertOfficeWatch(watchInput);
  const audit = verifyOfficeWatchInvariants(watch);
  const due = buildOfficeWatchDailyDueChecks(watch.records, input.today, {
    supportedFields: input.supportedFields,
  });
  return {
    watch,
    audit,
    dueChecks: due.checks,
    readiness: due.readiness,
    dueSummary: due.summary,
    inputDigest,
  };
}

export type PreviousOfficeWatchShadowState =
  | {
      readonly status: 'ok';
      readonly records: readonly OfficeWatchRecord[];
      readonly migrations: readonly UnresolvedMigration[];
      readonly dueChecks: readonly OfficeWatchDueCheck[];
      readonly meta: OfficeWatchGenerationMeta | null;
    }
  | {
      readonly status: 'absent';
      readonly records: readonly [];
      readonly migrations: readonly [];
      readonly dueChecks: readonly [];
      readonly meta: null;
    }
  | {
      readonly status: 'unreadable';
      readonly reason: string;
      readonly records: readonly [];
      readonly migrations: readonly [];
      readonly dueChecks: readonly [];
      readonly meta: null;
    };

/**
 * Loads a state's previous shadow office-watch state from Stage 10, distinguishing an absent
 * generation from an unreadable/corrupt file and from a complete generation with zero due checks.
 */
export async function readPreviousOfficeWatchShadow(
  bucket: DataBucket,
  state: string,
): Promise<PreviousOfficeWatchShadowState> {
  try {
    const meta = await readStageMeta(bucket, DERIVE_STAGE, state);
    if (meta === null) {
      return { status: 'absent', records: [], migrations: [], dueChecks: [], meta: null };
    }
    const fileNames = new Set(meta.files.map((file) => file.name));
    if (
      !fileNames.has(OFFICE_WATCH_FILES.records) &&
      !fileNames.has(OFFICE_WATCH_DUE_CHECKS_FILE) &&
      !fileNames.has(OFFICE_WATCH_META_FILE)
    ) {
      return { status: 'absent', records: [], migrations: [], dueChecks: [], meta: null };
    }

    const records: OfficeWatchRecord[] = [];
    const migrations: UnresolvedMigration[] = [];
    const dueChecks: OfficeWatchDueCheck[] = [];
    let generationMeta: OfficeWatchGenerationMeta | null = null;

    if (fileNames.has(OFFICE_WATCH_FILES.records)) {
      for await (const row of readStageRows(
        bucket,
        DERIVE_STAGE,
        state,
        OFFICE_WATCH_FILES.records,
        OfficeWatchRecordSchema,
      )) {
        records.push(row);
      }
    }
    if (fileNames.has(OFFICE_WATCH_FILES.migrations)) {
      for await (const row of readStageRows(
        bucket,
        DERIVE_STAGE,
        state,
        OFFICE_WATCH_FILES.migrations,
        UnresolvedMigrationSchema,
      )) {
        migrations.push(row);
      }
    }
    if (fileNames.has(OFFICE_WATCH_DUE_CHECKS_FILE)) {
      for await (const row of readStageRows(
        bucket,
        DERIVE_STAGE,
        state,
        OFFICE_WATCH_DUE_CHECKS_FILE,
        OfficeWatchDueCheckSchema,
      )) {
        dueChecks.push(row);
      }
    }
    if (fileNames.has(OFFICE_WATCH_META_FILE)) {
      for await (const row of readStageRows(
        bucket,
        DERIVE_STAGE,
        state,
        OFFICE_WATCH_META_FILE,
        OfficeWatchGenerationMetaSchema,
      )) {
        generationMeta = row;
      }
    }
    return { status: 'ok', records, migrations, dueChecks, meta: generationMeta };
  } catch (error) {
    return {
      status: 'unreadable',
      reason: error instanceof Error ? error.name.slice(0, 80) : 'UnreadableWatchFile',
      records: [],
      migrations: [],
      dueChecks: [],
      meta: null,
    };
  }
}

export type ShadowGenerationResult = {
  readonly preservedPrevious: boolean;
  readonly failureReason: string | null;
  readonly records: readonly OfficeWatchRecord[];
  readonly migrations: readonly UnresolvedMigration[];
  readonly dueChecks: readonly OfficeWatchDueCheck[];
  readonly meta: OfficeWatchGenerationMeta | null;
  readonly audit: OfficeWatchAuditResult | null;
  readonly dueSummary: OfficeWatchDueSummary | null;
  /** Selective field-dependency recheck plans computed for offices whose named holders changed. */
  readonly dependencyPlans?: readonly FieldPropagationPlan[] | undefined;
};

/**
 * Executes a shadow watch run with atomic generation preservation: requires a valid state code,
 * non-empty edition version, valid input digest, consistent record count, and passing invariant
 * audit before replacing prior history. If the runner throws or any gate fails, preserves the
 * last valid shadow generation instead of writing empty arrays.
 */
export function runOfficeWatchShadowWithPreservation(
  input: RunOfficeWatchShadowInput & {
    readonly previousDueChecks?: readonly OfficeWatchDueCheck[] | undefined;
    readonly previousMeta?: OfficeWatchGenerationMeta | null | undefined;
  },
  runner: (
    runInput: RunOfficeWatchShadowInput,
  ) => RunOfficeWatchShadowResult = runOfficeWatchShadowForState,
): ShadowGenerationResult {
  const previousRecords = input.previousRecords ?? [];
  const previousMigrations = input.previousMigrations ?? [];
  const previousDueChecks = input.previousDueChecks ?? [];
  const previousMeta = input.previousMeta ?? null;

  const preserve = (
    reason: string,
    audit: OfficeWatchAuditResult | null = null,
  ): ShadowGenerationResult => ({
    preservedPrevious: true,
    failureReason: reason,
    records: previousRecords,
    migrations: previousMigrations,
    dueChecks: previousDueChecks,
    meta:
      previousMeta !== null
        ? OfficeWatchGenerationMetaSchema.parse({
            ...previousMeta,
            status: 'preserved_previous',
          })
        : null,
    audit,
    dueSummary: null,
  });

  const parsedState = StateCodeSchema.safeParse(input.state);
  const editionVersion = input.editionVersion?.trim() || null;
  if (!parsedState.success) {
    return preserve('invalid_state_code');
  }
  if (editionVersion === null) {
    return preserve('missing_edition_version');
  }

  try {
    const result = runner({ ...input, state: parsedState.data, editionVersion });
    const parsedDigest = Hex64Schema.safeParse(result.inputDigest);
    if (!parsedDigest.success) {
      return preserve('invalid_input_digest', result.audit);
    }
    if (!result.audit.passed) {
      return preserve(
        `invariant_audit_failed:${result.audit.failures[0] ?? 'unknown'}`,
        result.audit,
      );
    }
    if (input.offices.length > 0 && result.watch.records.length === 0) {
      return preserve('empty_record_count_for_nonempty_offices', result.audit);
    }
    const meta = OfficeWatchGenerationMetaSchema.parse({
      state: parsedState.data,
      edition_version: editionVersion,
      input_digest: parsedDigest.data,
      record_count: result.watch.records.length,
      due_check_count: result.dueChecks.length,
      audit_passed: true,
      status: 'complete',
      generated_at: IsoInstantSchema.parse(input.now),
    });
    const priorByKey = new Map(previousRecords.map((rec) => [rec.watch_key, rec]));
    const dependencyPlans: FieldPropagationPlan[] = [];
    for (const rec of result.watch.records) {
      const prior = priorByKey.get(rec.watch_key);
      if (prior === undefined) continue;
      const prevHolders = prior.named_slots.map((s) => s.person_key).join('|');
      const currHolders = rec.named_slots.map((s) => s.person_key).join('|');
      if (prevHolders !== currHolders) {
        const sourceUrl =
          rec.routes.primary?.url ?? rec.proof.source_url ?? 'https://openseats.org/office-watch';
        dependencyPlans.push(
          planFieldPropagation({
            office_key: rec.watch_key,
            event_kind: 'holder_start_or_leave',
            observed_at: input.now,
            source_url: sourceUrl,
          }),
        );
      }
    }

    return {
      preservedPrevious: false,
      failureReason: null,
      records: result.watch.records,
      migrations: result.watch.unresolvedMigrations,
      dueChecks: result.dueChecks,
      meta,
      audit: result.audit,
      dueSummary: result.dueSummary,
      dependencyPlans,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.name.slice(0, 80) : 'ShadowRunError';
    return preserve(`shadow_run_error:${reason}`);
  }
}

export type OfficeWatchDueChecksLoadStatus =
  | {
      readonly status: 'complete';
      readonly byWatchKey: ReadonlyMap<string, OfficeWatchDueCheck>;
      readonly bySlug: ReadonlyMap<string, OfficeWatchDueCheck>;
      readonly meta: OfficeWatchGenerationMeta | null;
    }
  | { readonly status: 'absent' }
  | { readonly status: 'unreadable'; readonly reason: string };

/**
 * Reads a state's Stage-10 shadow daily due-check list while distinguishing:
 * - `'complete'` (including a valid file with zero due checks)
 * - `'absent'` (not yet written)
 * - `'unreadable'` (corrupt or schema-invalid file)
 *
 * When `pinnedEditionVersion` is provided, only rows matching that edition (or whose generation
 * metadata matches it) are returned. Callers should prefer `byWatchKey` before falling back to
 * `bySlug`.
 */
export async function readOfficeWatchDueChecksStatus(
  bucket: DataBucket,
  state: string,
  opts: { readonly pinnedEditionVersion?: string | undefined } = {},
): Promise<OfficeWatchDueChecksLoadStatus> {
  try {
    const meta = await readStageMeta(bucket, DERIVE_STAGE, state);
    if (meta === null) return { status: 'absent' };
    const fileNames = new Set(meta.files.map((file) => file.name));
    if (!fileNames.has(OFFICE_WATCH_DUE_CHECKS_FILE)) {
      return { status: 'absent' };
    }
    let genMeta: OfficeWatchGenerationMeta | null = null;
    if (fileNames.has(OFFICE_WATCH_META_FILE)) {
      for await (const row of readStageRows(
        bucket,
        DERIVE_STAGE,
        state,
        OFFICE_WATCH_META_FILE,
        OfficeWatchGenerationMetaSchema,
      )) {
        genMeta = row;
      }
    }
    if (
      opts.pinnedEditionVersion !== undefined &&
      genMeta !== null &&
      genMeta.edition_version !== opts.pinnedEditionVersion
    ) {
      return { status: 'unreadable', reason: 'edition_version_mismatch' };
    }

    const byWatchKey = new Map<string, OfficeWatchDueCheck>();
    const bySlug = new Map<string, OfficeWatchDueCheck>();
    for await (const row of readStageRows(
      bucket,
      DERIVE_STAGE,
      state,
      OFFICE_WATCH_DUE_CHECKS_FILE,
      OfficeWatchDueCheckSchema,
    )) {
      if (
        opts.pinnedEditionVersion !== undefined &&
        row.edition_version !== null &&
        row.edition_version !== opts.pinnedEditionVersion
      ) {
        continue;
      }
      if (!byWatchKey.has(row.watch_key)) {
        byWatchKey.set(row.watch_key, row);
      }
      if (row.slug !== null && !bySlug.has(row.slug)) {
        bySlug.set(row.slug, row);
      }
    }
    return { status: 'complete', byWatchKey, bySlug, meta: genMeta };
  } catch (error) {
    return {
      status: 'unreadable',
      reason: error instanceof Error ? error.name.slice(0, 80) : 'UnreadableDueChecks',
    };
  }
}

/**
 * Convenience reader returning a state's Stage-10 shadow daily due-check map indexed by office slug
 * (or empty map when absent/unreadable). Use `readOfficeWatchDueChecksStatus` when callers need to
 * distinguish an unreadable file from a complete file with zero due checks or join by `watch_key`.
 */
export async function readOfficeWatchDueChecksForState(
  bucket: DataBucket,
  state: string,
  opts: { readonly pinnedEditionVersion?: string | undefined } = {},
): Promise<ReadonlyMap<string, OfficeWatchDueCheck>> {
  const loaded = await readOfficeWatchDueChecksStatus(bucket, state, opts);
  return loaded.status === 'complete' ? loaded.bySlug : new Map();
}

export { OFFICE_WATCH_FIELDS };
