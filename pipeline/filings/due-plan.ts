// Daily due-source plan, individual attempt receipts, overdue carryover, honest preserved-evidence
// alerting, and incident closure for the daily and hourly filings runs.
//
// Each due source receives a stable identity across reruns:
//   (issuer, source, scope, expected_publication_day, track)
// The daily due plan is persisted BEFORE dispatch so every planned source can be compared against
// `mergeRunRecord` receipts (and individual attempt files). Eligible failed or missing-receipt
// sources carry forward into subsequent hourly plans even after 09 UTC instead of silently waiting
// 24 hours. Access-refused or challenged sources stay open as alerted incidents without retrying
// into loops. An incident closes only on a successful comparable read (`full` or `not_modified`)
// or an explicit reviewed retirement.
import { IsoDateSchema, IsoInstantSchema, SlugSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { isAccessStopReason } from './host-guard.ts';
import { NONE_REASONS } from './types.ts';
import type { NoneReason } from './types.ts';

const count = z.int().min(0);
const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const DAILY_DUE_PREFIX = 'pipeline-state/filings/daily-due/';
const RUNS_PREFIX = 'pipeline-state/filings/runs/';
const HOUR_MS = 3_600_000;

/** `pipeline-state/filings/daily-due/<YYYY-MM-DD>.json`. */
export function dailyDuePlanKey(expectedPublicationDay: string): string {
  return `${DAILY_DUE_PREFIX}${IsoDateSchema.parse(expectedPublicationDay)}.json`;
}

/** `pipeline-state/filings/runs/<runId>/attempts/<source>.json`. */
export function runAttemptKey(runId: string, source: string): string {
  return `${RUNS_PREFIX}${RunIdSchema.parse(runId)}/attempts/${SlugSchema.parse(source)}.json`;
}

/** Stable identity of a due source across reruns of the same publication day. */
export const DueSourceIdentitySchema = z.strictObject({
  issuer: z.string().min(1).max(120),
  source: SlugSchema,
  scope: z.string().min(1).max(120),
  expected_publication_day: IsoDateSchema,
  track: z.string().min(1).max(60),
});
export type DueSourceIdentity = z.infer<typeof DueSourceIdentitySchema>;

/** Deterministic key for one due source identity across reruns. */
export function dueSourceKey(identity: DueSourceIdentity): string {
  return [
    identity.issuer,
    identity.source,
    identity.scope,
    identity.expected_publication_day,
    identity.track,
  ].join('|');
}

/** Builds a stable due-source identity from a filing adapter or snapshot source descriptor. */
export function buildDueSourceIdentity(input: {
  readonly state: string;
  readonly source: string;
  readonly jurisdictionKey: string | null;
  readonly expectedPublicationDay: string;
  readonly track: string;
  readonly kind: 'adapter' | 'snapshot';
}): DueSourceIdentity {
  const issuer =
    input.jurisdictionKey ?? (input.state === 'US' ? 'federal:US' : `state:${input.state}`);
  const scope =
    input.kind === 'snapshot'
      ? `snapshot:${input.jurisdictionKey ?? input.state}`
      : input.source.endsWith('-notices')
        ? `notices:${input.state}`
        : (input.jurisdictionKey ??
          (input.state === 'US' ? 'national' : `statewide:${input.state}`));
  return DueSourceIdentitySchema.parse({
    issuer,
    source: input.source,
    scope,
    expected_publication_day: input.expectedPublicationDay,
    track: input.track,
  });
}

/** Individual attempt record written separately per source per run. */
export const IndividualAttemptRecordSchema = z.strictObject({
  run_id: RunIdSchema,
  identity: DueSourceIdentitySchema,
  state: StateCodeSchema,
  attempted_at: IsoInstantSchema,
  outcome: z.enum(['full', 'partial', 'not_modified', 'none']),
  reason: z.enum(NONE_REASONS).nullable(),
  rows: count,
  errors: count,
  /** Honest original evidence timestamp of the accepted snapshot retained after this attempt. */
  preserved_evidence_at: IsoInstantSchema.nullable(),
});
export type IndividualAttemptRecord = z.infer<typeof IndividualAttemptRecordSchema>;

/** One tracked due source entry in a day's persisted due plan. */
export const DailyDueEntrySchema = z.strictObject({
  key: z.string().min(1).max(400),
  identity: DueSourceIdentitySchema,
  state: StateCodeSchema,
  kind: z.enum(['adapter', 'snapshot']),
  due_reason: z.enum(['daily', 'window', 'carryover', 'forced']),
  planned_at: IsoInstantSchema,
  status: z.enum(['due', 'overdue', 'completed', 'retired']),
  attempts: count,
  last_attempt_at: IsoInstantSchema.nullable(),
  last_outcome: z.enum(['full', 'partial', 'not_modified', 'none']).nullable(),
  last_reason: z.enum(NONE_REASONS).nullable(),
  last_run_id: RunIdSchema.nullable(),
  /** Honest original evidence date of the previous accepted snapshot preserved on failure. */
  preserved_evidence_at: IsoInstantSchema.nullable(),
  closed_at: IsoInstantSchema.nullable(),
  closure_reason: z.enum(['comparable_read', 'reviewed_retirement']).nullable(),
  retirement_note: z.string().max(200).nullable(),
});
export type DailyDueEntry = z.infer<typeof DailyDueEntrySchema>;

/** Persisted daily list of due sources written before dispatch and updated on reconciliation. */
export const DailyDuePlanSchema = z.strictObject({
  version: z.literal(1),
  expected_publication_day: IsoDateSchema,
  updated_at: IsoInstantSchema,
  entries: z.array(DailyDueEntrySchema),
});
export type DailyDuePlan = z.infer<typeof DailyDuePlanSchema>;

/** Per-source overdue or incomplete alert emitted even when publication succeeds for other sources. */
export const OverdueSourceAlertSchema = z.strictObject({
  key: z.string().min(1).max(400),
  identity: DueSourceIdentitySchema,
  state: StateCodeSchema,
  alert_status: z.enum(['missing_receipt', 'failed', 'partial', 'access_stopped']),
  reason: z.union([z.enum(NONE_REASONS), z.literal('missing_receipt')]),
  /** Original accepted snapshot evidence instant, never rewritten to a failed attempt time. */
  preserved_evidence_at: IsoInstantSchema.nullable(),
  /** Whole hours elapsed since `preserved_evidence_at`, or null when no accepted snapshot exists. */
  evidence_age_hours: count.nullable(),
  retry_eligible: z.boolean(),
  incident_open: z.literal(true),
});
export type OverdueSourceAlert = z.infer<typeof OverdueSourceAlertSchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Reads the persisted daily due plan for `expectedPublicationDay`, or null when absent/invalid. */
export async function readDailyDuePlan(
  bucket: DataBucket,
  expectedPublicationDay: string,
): Promise<DailyDuePlan | null> {
  return bucket.readIndexFile(dailyDuePlanKey(expectedPublicationDay), DailyDuePlanSchema);
}

/** Writes the daily due plan for its `expected_publication_day`. */
export async function writeDailyDuePlan(bucket: DataBucket, plan: DailyDuePlan): Promise<void> {
  const sorted: DailyDuePlan = {
    ...plan,
    entries: [...plan.entries].sort((a, b) => byteOrder(a.key, b.key)),
  };
  await bucket.putJson(dailyDuePlanKey(plan.expected_publication_day), sorted, DailyDuePlanSchema);
}

/**
 * Persists a day's planned due sources BEFORE dispatch, merging with any existing daily plan for
 * the same publication day so prior attempts, preserved evidence dates, and closures are retained.
 */
export async function persistDailyDuePlan(
  bucket: DataBucket,
  input: {
    readonly expectedPublicationDay: string;
    readonly plannedAt: string;
    readonly entries: readonly {
      readonly identity: DueSourceIdentity;
      readonly state: string;
      readonly kind: 'adapter' | 'snapshot';
      readonly dueReason: 'daily' | 'window' | 'carryover' | 'forced';
      readonly preservedEvidenceAt?: string | null;
    }[];
  },
): Promise<DailyDuePlan> {
  const existing = await readDailyDuePlan(bucket, input.expectedPublicationDay);
  const byKey = new Map<string, DailyDueEntry>(
    (existing?.entries ?? []).map((entry) => [entry.key, entry]),
  );
  for (const item of input.entries) {
    const key = dueSourceKey(item.identity);
    const prev = byKey.get(key);
    if (prev !== undefined) {
      // Preserve existing status, attempts, closure, and honest preserved evidence timestamp.
      byKey.set(key, {
        ...prev,
        preserved_evidence_at: prev.preserved_evidence_at ?? item.preservedEvidenceAt ?? null,
      });
      continue;
    }
    byKey.set(key, {
      key,
      identity: item.identity,
      state: item.state,
      kind: item.kind,
      due_reason: item.dueReason,
      planned_at: input.plannedAt,
      status: 'due',
      attempts: 0,
      last_attempt_at: null,
      last_outcome: null,
      last_reason: null,
      last_run_id: null,
      preserved_evidence_at: item.preservedEvidenceAt ?? null,
      closed_at: null,
      closure_reason: null,
      retirement_note: null,
    });
  }
  const merged = DailyDuePlanSchema.parse({
    version: 1,
    expected_publication_day: input.expectedPublicationDay,
    updated_at: input.plannedAt,
    entries: [...byKey.values()].sort((a, b) => byteOrder(a.key, b.key)),
  });
  await writeDailyDuePlan(bucket, merged);
  return merged;
}

/** Records one individual source attempt under `pipeline-state/filings/runs/<runId>/attempts/<source>.json`. */
export async function recordIndividualAttempt(
  bucket: DataBucket,
  record: IndividualAttemptRecord,
): Promise<void> {
  await bucket.putJson(
    runAttemptKey(record.run_id, record.identity.source),
    record,
    IndividualAttemptRecordSchema,
  );
}

/** Reads an individual attempt record for `(runId, source)`, or null when absent/invalid. */
export async function readIndividualAttempt(
  bucket: DataBucket,
  runId: string,
  source: string,
): Promise<IndividualAttemptRecord | null> {
  return bucket.readIndexFile(runAttemptKey(runId, source), IndividualAttemptRecordSchema);
}

/**
 * True when an open daily due entry is eligible to carry forward into the next hourly plan even
 * after 09 UTC. Access-stopped (`disallowed`, `challenge`) and local-only sources are NOT retried
 * automatically while remaining open alerted incidents.
 */
export function isOverdueCarryoverEligible(
  entry: Pick<DailyDueEntry, 'status' | 'last_reason' | 'identity'>,
  localOnly?: ReadonlySet<string>,
): boolean {
  if (entry.status !== 'due' && entry.status !== 'overdue') {
    return false;
  }
  if (localOnly?.has(entry.identity.source) ?? false) {
    return false;
  }
  return !isAccessStopReason(entry.last_reason);
}

/** Returns the set of source IDs from `plan` that are overdue and eligible for hourly carryover. */
export function overdueEligibleSources(
  plan: DailyDuePlan | null,
  opts: { readonly localOnly?: ReadonlySet<string> } = {},
): Set<string> {
  const out = new Set<string>();
  if (plan === null) {
    return out;
  }
  for (const entry of plan.entries) {
    if (entry.kind === 'adapter' && isOverdueCarryoverEligible(entry, opts.localOnly)) {
      out.add(entry.identity.source);
    }
  }
  return out;
}

/** Receipt slice from `mergeRunRecord` (`RunStateRecord.sources`) used for reconciliation. */
export type ReceiptLike = {
  readonly source: string;
  readonly state: string;
  readonly outcome: 'full' | 'partial' | 'not_modified' | 'none';
  readonly reason: NoneReason | null;
  readonly attempted_at: string;
  readonly fetched_at: string | null;
};

/**
 * Closes an open daily due incident via explicit reviewed source retirement.
 * Returns the updated plan; leaves unrelated entries untouched.
 */
export function retireDueSource(
  plan: DailyDuePlan,
  source: string,
  input: { readonly retiredAt: string; readonly note: string },
): DailyDuePlan {
  const note = input.note.trim().slice(0, 200);
  if (note === '') {
    throw new RangeError('reviewed retirement requires a non-empty note');
  }
  const entries: DailyDueEntry[] = plan.entries.map((entry) =>
    entry.identity.source === source && entry.status !== 'completed'
      ? {
          ...entry,
          status: 'retired' as const,
          closed_at: input.retiredAt,
          closure_reason: 'reviewed_retirement' as const,
          retirement_note: note,
        }
      : entry,
  );
  return DailyDuePlanSchema.parse({
    ...plan,
    updated_at: input.retiredAt,
    entries,
  });
}

function evidenceAgeHours(preservedAt: string | null, now: Date): number | null {
  if (preservedAt === null) {
    return null;
  }
  const ms = now.getTime() - Date.parse(preservedAt);
  if (Number.isNaN(ms)) {
    return null;
  }
  return Math.max(0, Math.floor(ms / HOUR_MS));
}

/**
 * Reconciles planned daily due sources against `mergeRunRecord` receipts.
 *
 * - Closes an incident ONLY on a successful comparable read (`full` or `not_modified`).
 * - Keeps an incident open (`overdue`) on `none`, `partial`, or missing receipt, preserving the
 *   previous accepted snapshot's honest original evidence date.
 * - Emits a per-source overdue/incomplete alert for every unresolved entry even when other sources
 *   published successfully.
 */
export function reconcileDailyDuePlan(input: {
  readonly dailyPlan: DailyDuePlan;
  readonly runId: string;
  readonly plannedSources?: ReadonlySet<string> | null;
  readonly receipts: readonly ReceiptLike[];
  readonly now: Date;
  readonly preservedEvidenceBySource: ReadonlyMap<string, string | null>;
  readonly localOnly?: ReadonlySet<string>;
}): {
  readonly updatedPlan: DailyDuePlan;
  readonly alerts: readonly OverdueSourceAlert[];
  readonly missingReceipts: readonly string[];
  readonly completedSources: readonly string[];
  readonly overdueSources: readonly string[];
} {
  const receiptBySource = new Map<string, ReceiptLike>();
  for (const receipt of input.receipts) {
    const existing = receiptBySource.get(receipt.source);
    if (existing === undefined || receipt.attempted_at >= existing.attempted_at) {
      receiptBySource.set(receipt.source, receipt);
    }
  }

  const updatedEntries: DailyDueEntry[] = [];
  const alerts: OverdueSourceAlert[] = [];
  const missingReceipts: string[] = [];
  const completedSources: string[] = [];
  const overdueSources: string[] = [];

  for (const entry of input.dailyPlan.entries) {
    const source = entry.identity.source;
    if (entry.status === 'completed' || entry.status === 'retired') {
      updatedEntries.push(entry);
      continue;
    }

    const receipt = receiptBySource.get(source);
    const preserved =
      input.preservedEvidenceBySource.get(source) ?? entry.preserved_evidence_at ?? null;
    const isLocalOnly = input.localOnly?.has(source) ?? false;

    if (receipt !== undefined) {
      const comparable = receipt.outcome === 'full' || receipt.outcome === 'not_modified';
      if (comparable) {
        const next: DailyDueEntry = {
          ...entry,
          status: 'completed',
          attempts: entry.attempts + 1,
          last_attempt_at: receipt.attempted_at,
          last_outcome: receipt.outcome,
          last_reason: null,
          last_run_id: input.runId,
          preserved_evidence_at: receipt.fetched_at ?? preserved,
          closed_at: receipt.attempted_at,
          closure_reason: 'comparable_read',
          retirement_note: null,
        };
        updatedEntries.push(next);
        completedSources.push(source);
        continue;
      }

      const accessStopped = isLocalOnly || isAccessStopReason(receipt.reason);
      const next: DailyDueEntry = {
        ...entry,
        status: 'overdue',
        attempts: entry.attempts + 1,
        last_attempt_at: receipt.attempted_at,
        last_outcome: receipt.outcome,
        last_reason: receipt.reason,
        last_run_id: input.runId,
        // Keep honest original evidence date from the previous accepted snapshot.
        preserved_evidence_at: preserved,
        closed_at: null,
        closure_reason: null,
        retirement_note: null,
      };
      updatedEntries.push(next);
      overdueSources.push(source);
      alerts.push({
        key: next.key,
        identity: next.identity,
        state: next.state,
        alert_status: accessStopped
          ? 'access_stopped'
          : receipt.outcome === 'partial'
            ? 'partial'
            : 'failed',
        reason: receipt.reason ?? (receipt.outcome === 'partial' ? 'parse_errors' : 'fetch_failed'),
        preserved_evidence_at: preserved,
        evidence_age_hours: evidenceAgeHours(preserved, input.now),
        retry_eligible: isOverdueCarryoverEligible(next, input.localOnly),
        incident_open: true,
      });
      continue;
    }

    // No receipt from this run for this due entry.
    const expectedThisRun =
      input.plannedSources === undefined || input.plannedSources === null
        ? true
        : input.plannedSources.has(source);
    const nextStatus: DailyDueEntry['status'] =
      expectedThisRun || entry.status === 'overdue' ? 'overdue' : entry.status;
    const next: DailyDueEntry = {
      ...entry,
      status: nextStatus,
      preserved_evidence_at: preserved,
    };
    updatedEntries.push(next);
    if (expectedThisRun) {
      missingReceipts.push(source);
    }
    if (nextStatus === 'overdue') {
      overdueSources.push(source);
      const accessStopped = isLocalOnly || isAccessStopReason(next.last_reason);
      alerts.push({
        key: next.key,
        identity: next.identity,
        state: next.state,
        alert_status: accessStopped ? 'access_stopped' : 'missing_receipt',
        reason: next.last_reason ?? 'missing_receipt',
        preserved_evidence_at: preserved,
        evidence_age_hours: evidenceAgeHours(preserved, input.now),
        retry_eligible: isOverdueCarryoverEligible(next, input.localOnly),
        incident_open: true,
      });
    }
  }

  const updatedPlan = DailyDuePlanSchema.parse({
    version: 1,
    expected_publication_day: input.dailyPlan.expected_publication_day,
    updated_at: input.now.toISOString(),
    entries: updatedEntries.sort((a, b) => byteOrder(a.key, b.key)),
  });

  return {
    updatedPlan,
    alerts: alerts.sort((a, b) => byteOrder(a.key, b.key)),
    missingReceipts: [...new Set(missingReceipts)].sort(byteOrder),
    completedSources: [...new Set(completedSources)].sort(byteOrder),
    overdueSources: [...new Set(overdueSources)].sort(byteOrder),
  };
}
