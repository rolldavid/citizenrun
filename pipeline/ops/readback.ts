// Post-load edition readback verification and independent missing-report clock alarm.
// Verifies the actually loaded edition (counts by authority and family, accepted identity keys,
// rejected rows and reasons, and edition match) and alarms independently if reports go missing,
// grow stale, drop to empty after a prior nonempty generation, or mismatch the loaded edition.
import { createHash } from 'node:crypto';
import {
  BundleManifestSchema,
  BundlePointerSchema,
  Hex64Schema,
  IsoInstantSchema,
  OpsSnapshotSchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { z } from 'zod';
import { currentLoads } from '../bundle/load-status.ts';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

/** Default wall-clock threshold before a missing or aging report triggers an independent alarm. */
export const DEFAULT_REPORT_MAX_AGE_HOURS = 26;
const HOUR_MS = 3_600_000;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export const RejectedReasonCountSchema = z.strictObject({
  reason: z.string().min(1).max(120),
  count: z.int().min(1),
});
export type RejectedReasonCount = z.infer<typeof RejectedReasonCountSchema>;

export const SampledReadCheckSchema = z.strictObject({
  query_name: z.string().min(1).max(80),
  authority: z.string().min(1).max(60),
  expected_min_rows: z.int().min(0),
  observed_rows: z.int().min(0),
  matched: z.boolean(),
});
export type SampledReadCheck = z.infer<typeof SampledReadCheckSchema>;

export const ReadbackVerificationSchema = z.strictObject({
  version: z.literal(1),
  verified_at: IsoInstantSchema,
  expected_edition: z.string().min(1).max(60),
  loaded_edition: z.string().min(1).max(60).nullable(),
  edition_match: z.boolean(),
  load_status: z.enum(['ok', 'stale', 'missing', 'invalid', 'future']),
  counts_by_authority: z.record(z.string().min(1).max(60), z.int().min(0)),
  counts_by_family: z.record(z.string().min(1).max(60), z.int().min(0)),
  accepted_identity_keys_count: z.int().min(0),
  accepted_identity_keys_digest: Hex64Schema,
  accepted_identity_keys_sample: z.array(z.string().min(1).max(200)).max(25),
  rejected_rows_count: z.int().min(0),
  rejected_reasons: z.array(RejectedReasonCountSchema),
  sampled_reads: z.array(SampledReadCheckSchema),
  passed: z.boolean(),
  failure_reasons: z.array(z.string().min(1).max(120)),
});
export type ReadbackVerification = z.infer<typeof ReadbackVerificationSchema>;

export type ReadbackObservedData = {
  readonly countsByAuthority: Readonly<Record<string, number>>;
  readonly countsByFamily: Readonly<Record<string, number>>;
  readonly acceptedIdentityKeys: readonly string[];
  readonly rejectedRows: readonly { readonly reason: string; readonly count: number }[];
  readonly sampledReads?: readonly SampledReadCheck[];
};

/**
 * Computes a post-load readback verification record against the actually loaded edition reported
 * by the worker's load status receipt.
 */
export function buildReadbackVerification(input: {
  readonly expectedEdition: string;
  readonly loadStatus: Awaited<ReturnType<typeof currentLoads>>;
  readonly observed: ReadbackObservedData;
  readonly now: Date;
}): ReadbackVerification {
  const active = input.loadStatus.report?.loads.find((row) => row.kind === 'full')?.active ?? null;
  const loadedEdition = active?.version ?? null;
  const editionMatch = loadedEdition !== null && loadedEdition === input.expectedEdition;

  const sortedKeys = [...new Set(input.observed.acceptedIdentityKeys)].sort(byteOrder);
  const keysDigest = createHash('sha256').update(sortedKeys.join('\n'), 'utf8').digest('hex');

  const countsByAuthority = Object.fromEntries(
    Object.entries(input.observed.countsByAuthority).sort(([a], [b]) => byteOrder(a, b)),
  );
  const countsByFamily = Object.fromEntries(
    Object.entries(input.observed.countsByFamily).sort(([a], [b]) => byteOrder(a, b)),
  );

  // Merge rejected counts by reason deterministically.
  const reasonMap = new Map<string, number>();
  for (const item of input.observed.rejectedRows) {
    if (item.count <= 0) continue;
    reasonMap.set(item.reason, (reasonMap.get(item.reason) ?? 0) + item.count);
  }
  const rejectedReasons: RejectedReasonCount[] = [...reasonMap.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([reason, count]) => ({ reason, count }));
  const rejectedRowsCount = rejectedReasons.reduce((sum, item) => sum + item.count, 0);

  const sampledReads = [...(input.observed.sampledReads ?? [])];
  const failureReasons: string[] = [];

  if (input.loadStatus.status !== 'ok') {
    failureReasons.push(`load_status_${input.loadStatus.status}`);
  }
  if (!editionMatch) {
    failureReasons.push(
      loadedEdition === null ? 'no_loaded_edition' : `edition_mismatch:${loadedEdition}`,
    );
  }
  for (const sample of sampledReads) {
    if (!sample.matched) {
      failureReasons.push(`sampled_read_failed:${sample.query_name}:${sample.authority}`);
    }
  }
  const totalFamilyRows = Object.values(countsByFamily).reduce((sum, n) => sum + n, 0);
  if (totalFamilyRows === 0) {
    failureReasons.push('empty_loaded_families');
  }

  return ReadbackVerificationSchema.parse({
    version: 1,
    verified_at: input.now.toISOString(),
    expected_edition: input.expectedEdition,
    loaded_edition: loadedEdition,
    edition_match: editionMatch,
    load_status: input.loadStatus.status,
    counts_by_authority: countsByAuthority,
    counts_by_family: countsByFamily,
    accepted_identity_keys_count: sortedKeys.length,
    accepted_identity_keys_digest: keysDigest,
    accepted_identity_keys_sample: sortedKeys.slice(0, 25),
    rejected_rows_count: rejectedRowsCount,
    rejected_reasons: rejectedReasons,
    sampled_reads: sampledReads,
    passed: failureReasons.length === 0,
    failure_reasons: failureReasons,
  });
}

/**
 * Runs post-load readback verification directly from the bucket's published full manifest, active
 * worker load status receipt, and optional sampled readback checks, then persists the verification
 * record to `reports/readback/<version>.json` and `reports/readback/latest.json`.
 */
export async function verifyLoadedEditionFromBucket(
  bucket: DataBucket,
  opts: {
    readonly expectedEdition?: string;
    readonly now: Date;
    readonly clock?: () => Date;
    readonly sampledReads?: readonly SampledReadCheck[];
    readonly rejectedRows?: readonly { readonly reason: string; readonly count: number }[];
    readonly acceptedIdentityKeys?: readonly string[];
    readonly write?: boolean;
  },
): Promise<ReadbackVerification | null> {
  const pointer = await bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  const expectedEdition = opts.expectedEdition ?? pointer?.version ?? null;
  if (expectedEdition === null) return null;

  const loadStatus = await currentLoads(bucket, opts.clock ?? (() => opts.now));
  const active: BundleLoadStatus['loads'][number]['active'] =
    loadStatus.report?.loads.find((row) => row.kind === 'full')?.active ?? null;
  const manifest = await bucket.readIndexFile(
    bucketKeys.bundleFile(expectedEdition, 'manifest.json'),
    BundleManifestSchema,
  );

  const countsByFamily: Record<string, number> = {};
  if (active && Object.keys(active.rows).length > 0) {
    for (const [family, count] of Object.entries(active.rows)) {
      countsByFamily[family] = count;
    }
  } else if (manifest !== null) {
    for (const file of manifest.files) {
      countsByFamily[file.name] = (countsByFamily[file.name] ?? 0) + file.rows;
    }
  }

  const countsByAuthority: Record<string, number> = {};
  if (manifest !== null) {
    for (const state of manifest.states) {
      countsByAuthority[state] = 1;
    }
  }

  const acceptedIdentityKeys =
    opts.acceptedIdentityKeys ??
    (manifest !== null ? manifest.states.map((st) => `edition:${expectedEdition}:${st}`) : []);

  const record = buildReadbackVerification({
    expectedEdition,
    loadStatus,
    observed: {
      countsByAuthority,
      countsByFamily,
      acceptedIdentityKeys,
      rejectedRows: opts.rejectedRows ?? [],
      ...(opts.sampledReads === undefined ? {} : { sampledReads: opts.sampledReads }),
    },
    now: opts.now,
  });

  if (opts.write !== false) {
    await bucket.putJson(
      bucketKeys.editionReadback(expectedEdition),
      record,
      ReadbackVerificationSchema,
    );
    await bucket.putJson(bucketKeys.editionReadbackLatest(), record, ReadbackVerificationSchema);
  }
  return record;
}

export async function readLatestReadback(bucket: DataBucket): Promise<ReadbackVerification | null> {
  try {
    return await bucket.getJson(bucketKeys.editionReadbackLatest(), ReadbackVerificationSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Independent missing-report clock alarm

export type ReportClockAlarmReason =
  | 'ok'
  | 'report_missing'
  | 'report_stale'
  | 'empty_after_nonempty'
  | 'readback_missing'
  | 'readback_stale'
  | 'readback_edition_mismatch'
  | 'readback_failed';

export type ReportClockAlarm = {
  readonly ok: boolean;
  readonly reasons: readonly ReportClockAlarmReason[];
  readonly latestReportAt: string | null;
  readonly reportAgeHours: number | null;
  readonly latestReadbackAt: string | null;
  readonly readbackEdition: string | null;
  readonly activeEdition: string | null;
  readonly thresholdHours: number;
};

/**
 * Independent observer alarm: evaluates report freshness, edition readback match, and
 * empty-after-nonempty regressions purely against the wall clock, so a failed or stalled ops or
 * bundle job can never silence its own alarm.
 */
export function evaluateReportClockAlarm(input: {
  readonly now: Date;
  readonly thresholdHours?: number | undefined;
  readonly latestReportAt: string | null;
  readonly latestReportStateCount: number | null;
  readonly priorNonEmptyReportSeen: boolean;
  readonly latestReadback: ReadbackVerification | null;
  readonly activeLoadedEdition: string | null;
}): ReportClockAlarm {
  const thresholdHours = input.thresholdHours ?? DEFAULT_REPORT_MAX_AGE_HOURS;
  const reasons: ReportClockAlarmReason[] = [];

  let reportAgeHours: number | null = null;
  if (input.latestReportAt === null) {
    reasons.push('report_missing');
  } else {
    const ms = Date.parse(input.latestReportAt);
    if (!Number.isFinite(ms)) {
      reasons.push('report_missing');
    } else {
      reportAgeHours = Math.max(0, (input.now.getTime() - ms) / HOUR_MS);
      if (reportAgeHours > thresholdHours) {
        reasons.push('report_stale');
      }
    }
  }

  if (
    input.priorNonEmptyReportSeen &&
    input.latestReportStateCount !== null &&
    input.latestReportStateCount === 0
  ) {
    reasons.push('empty_after_nonempty');
  }

  if (input.latestReadback === null) {
    reasons.push('readback_missing');
  } else {
    const rbMs = Date.parse(input.latestReadback.verified_at);
    if (!Number.isFinite(rbMs) || (input.now.getTime() - rbMs) / HOUR_MS > thresholdHours) {
      reasons.push('readback_stale');
    }
    if (
      input.activeLoadedEdition !== null &&
      input.latestReadback.loaded_edition !== input.activeLoadedEdition
    ) {
      reasons.push('readback_edition_mismatch');
    }
    if (!input.latestReadback.passed) {
      reasons.push('readback_failed');
    }
  }

  return {
    ok: reasons.length === 0,
    reasons: reasons.length === 0 ? ['ok'] : reasons,
    latestReportAt: input.latestReportAt,
    reportAgeHours,
    latestReadbackAt: input.latestReadback?.verified_at ?? null,
    readbackEdition: input.latestReadback?.loaded_edition ?? null,
    activeEdition: input.activeLoadedEdition,
    thresholdHours,
  };
}

/**
 * Bucket-backed independent missing-report clock check.
 */
export async function checkReportClockFromBucket(
  bucket: DataBucket,
  now: Date,
  opts: { readonly thresholdHours?: number | undefined; readonly clock?: () => Date } = {},
): Promise<ReportClockAlarm> {
  const latestOps = await bucket.readIndexFile(bucketKeys.opsLatest(), OpsSnapshotSchema);
  const latestReadback = await readLatestReadback(bucket);
  const loads = await currentLoads(bucket, opts.clock ?? (() => now));
  const activeLoadedEdition =
    loads.report?.loads.find((row) => row.kind === 'full')?.active?.version ?? null;

  // Check whether any dated ops snapshot in the bucket previously reported nonempty coverage.
  let priorNonEmpty = false;
  for await (const info of bucket.list(bucketKeys.opsPrefix())) {
    if (!info.key.endsWith('.json') || info.key === bucketKeys.opsLatest()) continue;
    const snap = await bucket.readIndexFile(info.key, OpsSnapshotSchema);
    if (
      snap?.coverage !== null &&
      snap?.coverage !== undefined &&
      snap.coverage.states.length > 0
    ) {
      priorNonEmpty = true;
      break;
    }
  }

  return evaluateReportClockAlarm({
    now,
    ...(opts.thresholdHours === undefined ? {} : { thresholdHours: opts.thresholdHours }),
    latestReportAt: latestOps?.generated_at ?? null,
    latestReportStateCount: latestOps?.coverage?.states.length ?? null,
    priorNonEmptyReportSeen: priorNonEmpty,
    latestReadback,
    activeLoadedEdition,
  });
}
