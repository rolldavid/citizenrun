// Bounded error classification, active-edition monitoring fallback, zero-work receipt
// verification, and protected priority planning for `ops-snapshot`.
import {
  BOfficeSchema,
  BundlePointerSchema,
  FilingMatchReceiptSchema,
  IsoDateSchema,
  IsoInstantSchema,
  filingMatchReceiptKey,
} from '@citizenrun/shared';
import { z } from 'zod';
import { currentLoads } from '../bundle/load-status.ts';
import { readCrawlReports } from '../crawl/report.ts';
import { BucketJsonError, BucketMissingError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { DERIVE_STAGE, S10_DERIVE_FILES, SeatStateRowSchema } from '../stages/derive/output.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { resolveTermStarts } from '../stages/shared/term-starts.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { TermStartRule } from '../templates/schema.ts';
import type { SourceNightlyAnswer } from './adapter-health.ts';
import { ORDER_KEY, OrderSchema } from './collection/work-order.ts';
import { publishPriorities } from './office-scan.ts';

/** Bounded set of operational failure codes emitted by `ops-snapshot` priority planning. */
export const OPS_ERROR_CODES = [
  'mismatched_pointer',
  'missing_receipt',
  'malformed_input',
  'timeout',
  'write_failure',
] as const;
export const OpsErrorCodeSchema = z.enum(OPS_ERROR_CODES);
export type OpsErrorCode = z.infer<typeof OpsErrorCodeSchema>;

export const PRIORITY_MANIFEST_KEY = 'reports/collection/v2/manifest.json';

export function stagedPriorityManifestKey(version: string): string {
  return `reports/collection/v2/staged/${version}.json`;
}

export const PriorityManifestSchema = z.strictObject({
  version: z.string().min(1).max(120),
  day: IsoDateSchema,
  monitored_mode: z.enum(['pinned', 'fallback_active', 'snapshot_only']),
  waiting_on_version: z.string().min(1).max(120).nullable(),
  pending_count: z.int().nonnegative(),
  alarm_active: z.boolean(),
  committed_at: IsoInstantSchema,
});
export type PriorityManifest = z.infer<typeof PriorityManifestSchema>;

export class OpsRecoveryError extends Error {
  readonly code: OpsErrorCode;

  constructor(code: OpsErrorCode, message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'OpsRecoveryError';
    this.code = code;
  }
}

/**
 * Classifies any failure during `ops-snapshot` priority verification into one of the five
 * bounded operational error codes so logs and alerts stay diagnostic and never collapse causes.
 */
export function classifyOpsError(error: unknown): OpsErrorCode {
  if (error instanceof OpsRecoveryError) {
    return error.code;
  }
  if (error instanceof BucketMissingError) {
    return 'missing_receipt';
  }
  if (
    error instanceof BucketJsonError ||
    error instanceof NdjsonLineError ||
    error instanceof z.ZodError ||
    error instanceof SyntaxError
  ) {
    return 'malformed_input';
  }
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : '';
  const lower = `${name} ${code} ${message}`.toLowerCase();

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    name === 'AbortError' ||
    name === 'TimeoutError'
  ) {
    return 'timeout';
  }
  if (
    lower.includes('publication changed') ||
    lower.includes('edition changed') ||
    lower.includes('mismatched pointer') ||
    lower.includes('pointer mismatch') ||
    lower.includes('version mismatch')
  ) {
    return 'mismatched_pointer';
  }
  if (
    lower.includes('missing receipt') ||
    lower.includes('worker receipt') ||
    lower.includes('missing office scan input') ||
    lower.includes('no published offices') ||
    lower.includes('enoent')
  ) {
    return 'missing_receipt';
  }
  if (
    lower.includes('unsupported full edition') ||
    lower.includes('duplicate jurisdiction') ||
    lower.includes('unresolved office') ||
    lower.includes('unresolved holding') ||
    lower.includes('unresolved election') ||
    lower.includes('input count changed') ||
    lower.includes('malformed') ||
    lower.includes('invalid')
  ) {
    return 'malformed_input';
  }
  return 'write_failure';
}

export type ResolvedMonitoredEdition = {
  readonly mode: 'pinned' | 'fallback_active' | 'snapshot_only' | 'none';
  readonly monitoredVersion: string | null;
  readonly waitingOnVersion: string | null;
  readonly pointerVersion: string | null;
  readonly activeVersion: string | null;
  readonly requeueNeeded: boolean;
};

/**
 * Selects the edition to monitor for `ops-snapshot`:
 * - When a newer publication is loading or unconfirmed while a prior edition is active in the
 *   database, continues monitoring the last active edition (`fallback_active`) and marks
 *   `requeueNeeded: true` so monitoring never goes blind during overlapping bundle loads.
 * - When the pointer and active edition align (or no load status conflict exists), monitors the
 *   pinned pointer edition.
 */
export async function resolveMonitoredEdition(
  bucket: DataBucket,
  snapshotCoverageVersion: string | null,
  opts: { readonly clock?: () => Date } = {},
): Promise<ResolvedMonitoredEdition> {
  const pointer = await bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  const loadStatus = await currentLoads(bucket, opts.clock);
  const fullAttempt =
    loadStatus.status === 'ok'
      ? (loadStatus.report.loads.find((row) => row.kind === 'full') ?? null)
      : null;
  const activeVersion = fullAttempt?.active?.version ?? null;

  if (pointer === null) {
    if (activeVersion !== null) {
      return {
        mode: 'fallback_active',
        monitoredVersion: activeVersion,
        waitingOnVersion: null,
        pointerVersion: null,
        activeVersion,
        requeueNeeded: false,
      };
    }
    if (snapshotCoverageVersion !== null) {
      return {
        mode: 'snapshot_only',
        monitoredVersion: snapshotCoverageVersion,
        waitingOnVersion: null,
        pointerVersion: null,
        activeVersion: null,
        requeueNeeded: false,
      };
    }
    return {
      mode: 'none',
      monitoredVersion: null,
      waitingOnVersion: null,
      pointerVersion: null,
      activeVersion: null,
      requeueNeeded: false,
    };
  }

  // Newer edition published to pointer, but database load is still in progress or unconfirmed:
  // keep monitoring the last active edition while waiting on the loading edition.
  if (activeVersion !== null && activeVersion !== pointer.version) {
    return {
      mode: 'fallback_active',
      monitoredVersion: activeVersion,
      waitingOnVersion: pointer.version,
      pointerVersion: pointer.version,
      activeVersion,
      requeueNeeded: true,
    };
  }

  if (snapshotCoverageVersion !== null && snapshotCoverageVersion !== pointer.version) {
    return {
      mode: 'pinned',
      monitoredVersion: pointer.version,
      waitingOnVersion: null,
      pointerVersion: pointer.version,
      activeVersion,
      requeueNeeded: true,
    };
  }

  return {
    mode: 'pinned',
    monitoredVersion: pointer.version,
    waitingOnVersion: null,
    pointerVersion: pointer.version,
    activeVersion,
    requeueNeeded: false,
  };
}

export type PriorAlarmState = {
  readonly active: boolean;
  readonly day: string;
  readonly version: string;
  readonly reason: string;
};

export type ZeroWorkReceipt = {
  readonly version: string;
  readonly checkedAt: string;
  readonly status: string;
};

export type ZeroWorkAlarmClearance = {
  readonly cleared: boolean;
  readonly alarmActive: boolean;
  readonly errorCode: OpsErrorCode | null;
  readonly reason: string;
};

const OK_RECEIPT_STATUSES: ReadonlySet<string> = new Set([
  'ok',
  'matched',
  'completed',
  'verified',
  'passed',
]);

/**
 * Evaluates whether a zero-work operations report may clear yesterday's alarm:
 * requires a fresh receipt matching the monitored edition and dated on or after `currentDay`
 * with an OK status. Missing, stale, or mismatched receipts keep the alarm active with
 * `errorCode: 'missing_receipt'`.
 */
export function evaluateZeroWorkAlarmClearance(input: {
  readonly previousAlarm: PriorAlarmState | null;
  readonly currentDay: string;
  readonly currentVersion: string;
  readonly pendingCount: number;
  readonly receipt: ZeroWorkReceipt | null;
}): ZeroWorkAlarmClearance {
  if (input.previousAlarm === null || !input.previousAlarm.active) {
    return {
      cleared: true,
      alarmActive: false,
      errorCode: null,
      reason: 'no_prior_alarm',
    };
  }
  if (input.pendingCount > 0) {
    return {
      cleared: false,
      alarmActive: true,
      errorCode: null,
      reason: 'pending_work_remains',
    };
  }
  const receipt = input.receipt;
  if (receipt === null) {
    return {
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'missing_fresh_receipt',
    };
  }
  if (receipt.version !== input.currentVersion) {
    return {
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'receipt_version_mismatch',
    };
  }
  const receiptDay = receipt.checkedAt.slice(0, 10);
  if (!IsoDateSchema.safeParse(receiptDay).success || receiptDay < input.currentDay) {
    return {
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'stale_receipt',
    };
  }
  if (!OK_RECEIPT_STATUSES.has(receipt.status.trim().toLowerCase())) {
    return {
      cleared: false,
      alarmActive: true,
      errorCode: 'missing_receipt',
      reason: 'receipt_not_ok',
    };
  }
  return {
    cleared: true,
    alarmActive: false,
    errorCode: null,
    reason: 'fresh_receipt_confirmed',
  };
}

const DAY_MS = 86_400_000;
const SOURCE_ANSWER_WINDOW_DAYS = 7;

function recentDays(today: string, count: number): string[] {
  const start = Date.parse(`${today}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(start - i * DAY_MS).toISOString().slice(0, 10),
  );
}

export type PriorityScanInputs = {
  readonly termStarts: ReadonlyMap<string, TermStartRule>;
  readonly vacantOffices: ReadonlyMap<string, string>;
  readonly sourceCiAnswers: readonly SourceNightlyAnswer[];
};

/**
 * Loads applicable term-start rules, dated single-seat vacancies, and recent source run answers
 * strictly from local bucket artifacts (zero live HTTP requests) for `publishPriorities`.
 */
export async function loadPriorityScanInputs(
  ctx: RunContext,
  today: string,
): Promise<PriorityScanInputs> {
  const termStarts = new Map<string, TermStartRule>();
  const vacantOffices = new Map<string, string>();
  const sourceCiAnswers: SourceNightlyAnswer[] = [];

  const states = PIPELINE_STATES.map((s) => s.code);
  for (const state of states) {
    try {
      const expandMeta = await readStageMeta(ctx.bucket, 's04-expand', state);
      if (expandMeta !== null) {
        const names = new Set(expandMeta.files.map((f) => f.name));
        if (names.has('offices') && names.has(OFFICE_REFS_FILE)) {
          const offices: { slug: string; office_type_id: string }[] = [];
          for await (const row of readStageRows(
            ctx.bucket,
            's04-expand',
            state,
            'offices',
            BOfficeSchema,
          )) {
            offices.push({ slug: row.slug, office_type_id: row.office_type_id });
          }
          const refs: OfficeRefRow[] = [];
          for await (const row of readStageRows(
            ctx.bucket,
            's04-expand',
            state,
            OFFICE_REFS_FILE,
            OfficeRefRowSchema,
          )) {
            refs.push(row);
          }
          const templateOutput = await readTemplateOutput(ctx, state);
          const resolved = resolveTermStarts(offices, refs, templateOutput?.template ?? null);
          for (const [slug, rule] of resolved) {
            termStarts.set(slug, rule);
          }
        }
      }
    } catch {
      // Optional per-state term-start lookup never aborts priority planning.
    }

    try {
      const deriveMeta = await readStageMeta(ctx.bucket, DERIVE_STAGE, state);
      if (
        deriveMeta !== null &&
        deriveMeta.files.some((f) => f.name === S10_DERIVE_FILES.seatStates)
      ) {
        for await (const row of readStageRows(
          ctx.bucket,
          DERIVE_STAGE,
          state,
          S10_DERIVE_FILES.seatStates,
          SeatStateRowSchema,
        )) {
          if (row.state === 'empty_since' && row.vacant_as_of !== null) {
            const prior = vacantOffices.get(row.office_key);
            if (prior === undefined || row.vacant_as_of > prior) {
              vacantOffices.set(row.office_key, row.vacant_as_of);
            }
          }
        }
      }
    } catch {
      // Optional per-state vacancy lookup never aborts priority planning.
    }
  }

  for (const day of recentDays(today, SOURCE_ANSWER_WINDOW_DAYS)) {
    try {
      const reports = await readCrawlReports(ctx.bucket, day);
      for (const report of reports) {
        for (const [state, stateReport] of Object.entries(report.states)) {
          const refusedCount = Object.values(stateReport.refused_pages).reduce(
            (sum, count) => sum + count,
            0,
          );
          const outcome =
            refusedCount > 0 && stateReport.pages_checked === 0
              ? 'refused_in_cloud'
              : stateReport.pages_checked > 0
                ? 'ok'
                : 'other';
          sourceCiAnswers.push({
            sourceKey: `crawl:${state}:${report.shard}`,
            state,
            day,
            outcome,
          });
        }
      }
    } catch {
      // Optional crawl report history never aborts priority planning.
    }
  }

  return { termStarts, vacantOffices, sourceCiAnswers };
}

export type ProtectedPriorityPlanResult =
  | {
      readonly ok: true;
      readonly errorCode: null;
      readonly monitoredVersion: string;
      readonly monitoredMode: 'pinned' | 'fallback_active' | 'snapshot_only';
      readonly waitingOnVersion: string | null;
      readonly requeueNeeded: boolean;
      readonly preservedPendingChecks: false;
      readonly alarmClearance: ZeroWorkAlarmClearance;
      readonly priorities: Awaited<ReturnType<typeof publishPriorities>>;
    }
  | {
      readonly ok: false;
      readonly errorCode: OpsErrorCode;
      readonly monitoredVersion: string | null;
      readonly monitoredMode: 'pinned' | 'fallback_active' | 'snapshot_only' | 'none';
      readonly waitingOnVersion: string | null;
      readonly requeueNeeded: boolean;
      readonly preservedPendingChecks: boolean;
      readonly alarmClearance: null;
      readonly priorities: null;
    };

/**
 * Runs `publishPriorities` with bounded error classification, last-active-edition fallback while
 * a newer edition is loading, fresh-receipt validation for clearing zero-work alarms, and
 * guaranteed preservation of existing pending checks (`ORDER_KEY` and manifest) if planning fails.
 */
export async function runProtectedPriorityPlan(
  ctx: RunContext,
  opts: {
    readonly snapshotCoverageVersion: string | null;
    readonly publish?: typeof publishPriorities;
    readonly loadInputs?: typeof loadPriorityScanInputs;
    readonly clock?: () => Date;
  },
): Promise<ProtectedPriorityPlanResult> {
  const publishFn = opts.publish ?? publishPriorities;
  const loadInputsFn = opts.loadInputs ?? loadPriorityScanInputs;

  const edition = await resolveMonitoredEdition(ctx.bucket, opts.snapshotCoverageVersion, {
    ...(opts.clock !== undefined ? { clock: opts.clock } : {}),
  });
  if (edition.mode === 'none' || edition.monitoredVersion === null) {
    return {
      ok: false,
      errorCode: 'missing_receipt',
      monitoredVersion: null,
      monitoredMode: 'none',
      waitingOnVersion: null,
      requeueNeeded: false,
      preservedPendingChecks: true,
      alarmClearance: null,
      priorities: null,
    };
  }

  // Snapshot existing pending checks and prior manifest so a failed planner run never erases them.
  const previousOrder = await ctx.bucket.readIndexFile(ORDER_KEY, OrderSchema);
  const previousManifest = await ctx.bucket.readIndexFile(
    PRIORITY_MANIFEST_KEY,
    PriorityManifestSchema,
  );
  const previousAlarm: PriorAlarmState | null =
    previousManifest !== null && previousManifest.alarm_active
      ? {
          active: true,
          day: previousManifest.day,
          version: previousManifest.version,
          reason: 'previous_ops_alarm',
        }
      : null;

  try {
    const scanInputs = await loadInputsFn(ctx, ctx.today);
    const priorities = await publishFn(ctx, edition.monitoredVersion, ctx.today, {
      ...(scanInputs.termStarts.size > 0 ? { termStarts: scanInputs.termStarts } : {}),
      ...(scanInputs.vacantOffices.size > 0 ? { vacantOffices: scanInputs.vacantOffices } : {}),
      ...(scanInputs.sourceCiAnswers.length > 0
        ? { sourceCiAnswers: scanInputs.sourceCiAnswers }
        : {}),
      ...(edition.mode === 'fallback_active' ? { allowFallbackEdition: true } : {}),
    });

    const receiptRaw = await ctx.bucket.readIndexFile(
      filingMatchReceiptKey(edition.monitoredVersion),
      FilingMatchReceiptSchema,
    );
    const pendingCount =
      priorities.engineHealth.unprovedSeats.totals.unprovedSeats +
      priorities.engineHealth.gapSummary.totalOverdue;
    const alarmClearance = evaluateZeroWorkAlarmClearance({
      previousAlarm,
      currentDay: ctx.today,
      currentVersion: edition.monitoredVersion,
      pendingCount,
      receipt:
        receiptRaw === null
          ? null
          : {
              version: receiptRaw.version,
              checkedAt: receiptRaw.checked_at,
              status: receiptRaw.status,
            },
    });

    const manifest: PriorityManifest = PriorityManifestSchema.parse({
      version: edition.monitoredVersion,
      day: ctx.today,
      monitored_mode: edition.mode,
      waiting_on_version: edition.waitingOnVersion,
      pending_count: pendingCount,
      alarm_active: alarmClearance.alarmActive || pendingCount > 0,
      committed_at: ctx.now.toISOString(),
    });
    // Stage under the pinned edition first, then commit the active manifest.
    await ctx.bucket.putJson(
      stagedPriorityManifestKey(edition.monitoredVersion),
      manifest,
      PriorityManifestSchema,
    );
    await ctx.bucket.putJson(PRIORITY_MANIFEST_KEY, manifest, PriorityManifestSchema);

    return {
      ok: true,
      errorCode: null,
      monitoredVersion: edition.monitoredVersion,
      monitoredMode: edition.mode,
      waitingOnVersion: edition.waitingOnVersion,
      requeueNeeded: edition.requeueNeeded,
      preservedPendingChecks: false,
      alarmClearance,
      priorities,
    };
  } catch (error) {
    const errorCode = classifyOpsError(error);
    // Preserve prior pending checks: never erase `ORDER_KEY` on a failed planner run.
    if (previousOrder !== null) {
      try {
        const afterOrder = await ctx.bucket.readIndexFile(ORDER_KEY, OrderSchema);
        if (afterOrder === null || afterOrder.rows.length === 0) {
          await ctx.bucket.putJson(ORDER_KEY, previousOrder, OrderSchema);
        }
      } catch {
        // Best-effort restore; do not mask the bounded operational error code.
      }
    }
    ctx.log.warn('ops_snapshot.priorities_failed', {
      errorCode,
      monitoredVersion: edition.monitoredVersion,
      monitoredMode: edition.mode,
      waitingOnVersion: edition.waitingOnVersion,
      preservedPendingChecks: true,
    });
    return {
      ok: false,
      errorCode,
      monitoredVersion: edition.monitoredVersion,
      monitoredMode: edition.mode,
      waitingOnVersion: edition.waitingOnVersion,
      requeueNeeded:
        edition.requeueNeeded || errorCode === 'mismatched_pointer' || errorCode === 'timeout',
      preservedPendingChecks: true,
      alarmClearance: null,
      priorities: null,
    };
  }
}
