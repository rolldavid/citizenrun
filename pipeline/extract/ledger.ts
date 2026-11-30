// The pipeline's ledger in the bucket (PIPE-ai-ledger, D-072, D-283, D-460): append-only objects
// `ai-ledger/<yyyy-mm>/pipeline/<run id>.json`, the month total and the stopped file. A settle is
// written into the month of its reservation, so a run may write one object per month.
import { LedgerObjectSchema, monthState, shareMicroUsd } from '@citizenrun/ai';
import type { LedgerObject } from '@citizenrun/ai';
import { AiLabelsTotalSchema, AiMonthTotalSchema, IsoInstantSchema } from '@citizenrun/shared';
import type { AiLabelsTotal, AiMonthTotal, Logger } from '@citizenrun/shared';
import type { PipelineEnv } from '../env.ts';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

export type StopReason = 'workspace_limit' | 'share_exhausted';

/** `pipeline-stopped.json` (PIPE-ai-runner submit step 7). */
export const StoppedSchema = z.strictObject({
  at: IsoInstantSchema,
  reason: z.enum(['workspace_limit', 'share_exhausted']),
});
export type Stopped = z.infer<typeof StoppedSchema>;

/** A second write of one ledger object: objects are never rewritten. */
export class LedgerObjectExists extends Error {
  override readonly name = 'LedgerObjectExists';
  readonly objectKey: string;

  constructor(key: string) {
    super(`the ledger object ${key} already exists`);
    this.objectKey = key;
  }
}

/** 'YYYY-MM' of an instant in UTC. */
export function ledgerMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** Every pipeline ledger object of a month, in key order. */
export async function readLedgerObjects(
  bucket: DataBucket,
  month: string,
): Promise<LedgerObject[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(bucketKeys.aiLedgerRunPrefix(month))) {
    if (info.key.endsWith('.json')) {
      keys.push(info.key);
    }
  }
  keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const objects: LedgerObject[] = [];
  for (const key of keys) {
    const object = await bucket.getJson(key, LedgerObjectSchema);
    if (object !== null) {
      objects.push(object);
    }
  }
  return objects;
}

/** Writes a run's object for the month; an existing key throws LedgerObjectExists. */
export async function writeLedgerObject(
  bucket: DataBucket,
  month: string,
  obj: LedgerObject,
): Promise<void> {
  const key = bucketKeys.aiLedgerRun(month, obj.run_id);
  if ((await bucket.head(key)) !== null) {
    throw new LedgerObjectExists(key);
  }
  await bucket.putJson(key, obj, LedgerObjectSchema);
}

/** The `labels` sub-cap of a run in micro-USD, or null when AI_LABELS_BUDGET_USD is not set. */
export function labelsCapOf(env: PipelineEnv): number | null {
  return env.AI_LABELS_BUDGET_USD === null ? null : shareMicroUsd(env.AI_LABELS_BUDGET_USD);
}

/**
 * The month's settled and open-reservation amounts of both lines, written to `pipeline-total.json`
 * (P8-64); then, when the run knows the labels cap, the `labels` line's to `labels-total.json`
 * (PC12B-67). Without the cap no labels total is written and no cap is invented.
 */
export async function writeMonthTotal(
  bucket: DataBucket,
  month: string,
  now: Date,
  labelsCapMicroUsd: number | null,
  log?: Logger,
): Promise<AiMonthTotal> {
  const objects = await readLedgerObjects(bucket, month);
  const state = monthState(objects);
  const total: AiMonthTotal = {
    month,
    settled_micro_usd: state.settledMicroUsd,
    reserved_micro_usd: state.reservedMicroUsd,
    updated_at: now.toISOString(),
  };
  await bucket.putJson(bucketKeys.aiLedgerTotal(month), total, AiMonthTotalSchema);
  if (labelsCapMicroUsd === null) {
    log?.info('labels_total.cap_unknown', { month });
    return total;
  }
  const labels = monthState(objects, 'labels');
  const labelsTotal: AiLabelsTotal = {
    month,
    settled_micro_usd: labels.settledMicroUsd,
    reserved_micro_usd: labels.reservedMicroUsd,
    cap_micro_usd: labelsCapMicroUsd,
    updated_at: now.toISOString(),
  };
  await bucket.putJson(bucketKeys.aiLabelsTotal(month), labelsTotal, AiLabelsTotalSchema);
  return total;
}

export async function readStopped(bucket: DataBucket, month: string): Promise<Stopped | null> {
  return bucket.getJson(bucketKeys.aiLedgerStopped(month), StoppedSchema);
}

export async function writeStopped(
  bucket: DataBucket,
  month: string,
  reason: StopReason,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.aiLedgerStopped(month),
    { at: now.toISOString(), reason },
    StoppedSchema,
  );
}

/** `labels-stopped.json`: the `labels` sub-cap refused a reservation; only label submissions stop (PC12B-55). */
export const LabelsStoppedSchema = z.strictObject({
  at: IsoInstantSchema,
  reason: z.literal('labels_exhausted'),
});
export type LabelsStopped = z.infer<typeof LabelsStoppedSchema>;

export async function readLabelsStopped(
  bucket: DataBucket,
  month: string,
): Promise<LabelsStopped | null> {
  return bucket.getJson(bucketKeys.aiLabelsStopped(month), LabelsStoppedSchema);
}

export async function writeLabelsStopped(
  bucket: DataBucket,
  month: string,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.aiLabelsStopped(month),
    { at: now.toISOString(), reason: 'labels_exhausted' },
    LabelsStoppedSchema,
  );
}

/** The reservation ids that have a settle entry in these objects. */
export function settledReservations(objects: readonly LedgerObject[]): ReadonlySet<string> {
  const settled = new Set<string>();
  for (const object of objects) {
    for (const entry of object.entries) {
      if (entry.kind === 'settle') {
        settled.add(entry.reservation_id);
      }
    }
  }
  return settled;
}
