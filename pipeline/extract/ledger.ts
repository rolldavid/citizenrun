// The pipeline's ledger in the bucket (PIPE-ai-ledger, D-072, D-283, D-460): append-only objects
// `ai-ledger/<yyyy-mm>/pipeline/<run id>.json`, the month total and the stopped file. A settle is
// written into the month of its reservation, so a run may write one object per month.
import { fileGroups } from './parallel-files.ts';
import {
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MONTHLY_BUDGET_USD,
  LedgerObjectSchema,
  monthState,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { LedgerLine, LedgerObject } from '@citizenrun/ai';
import {
  AiDonorsTotalSchema,
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  AiSummariesTotalSchema,
  IsoInstantSchema,
} from '@citizenrun/shared';
import type {
  AiDonorsTotal,
  AiLabelsTotal,
  AiMonthTotal,
  AiSummariesTotal,
  Logger,
} from '@citizenrun/shared';
import { MINUTES_BUDGET_DEFAULT_USD } from '../env.ts';
import type { PipelineEnv } from '../env.ts';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

export type MonthStopReason = 'workspace_limit' | 'share_exhausted';
export type StopReason = MonthStopReason | 'time_budget';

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
  for await (const { result: object } of fileGroups(
    keys,
    (key) => key,
    (key) => bucket.getJson(key, LedgerObjectSchema),
    6,
  )) {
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

/** The `minutes` sub-cap of a run in micro-USD: AI_MINUTES_BUDGET_USD, 10 dollars when unset. */
export function minutesCapOf(env: PipelineEnv): number {
  return shareMicroUsd(env.AI_MINUTES_BUDGET_USD ?? MINUTES_BUDGET_DEFAULT_USD);
}

/** The `donors` sub-cap of a run in micro-USD, or null when AI_DONORS_BUDGET_USD is not set (D-946). */
export function donorsCapOf(env: PipelineEnv): number | null {
  const budget = env.AI_DONORS_BUDGET_USD ?? null;
  return budget === null ? null : shareMicroUsd(budget);
}

/** The `summaries` sub-cap of a run in micro-USD, or null when AI_SUMMARY_BUDGET_USD is not set (D-943). */
export function summariesCapOf(env: PipelineEnv): number | null {
  const budget = env.AI_SUMMARY_BUDGET_USD ?? null;
  return budget === null ? null : shareMicroUsd(budget);
}

/** The monthly `escalation` sub-cap in micro-USD. */
export function escalationMonthlyCapOf(budgetUsd: number = ESCALATION_MONTHLY_BUDGET_USD): number {
  return shareMicroUsd(budgetUsd);
}

/** The rolling daily `escalation` sub-cap in micro-USD. */
export function escalationDailyCapOf(budgetUsd: number = ESCALATION_DAILY_BUDGET_USD): number {
  return shareMicroUsd(budgetUsd);
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function ledgerDir(month: string): string {
  if (!MONTH.test(month)) {
    throw new RangeError('A ledger month is YYYY-MM');
  }
  return `ai-ledger/${month}/`;
}

/** `ai-ledger/<yyyy-mm>/minutes-total.json`, beside `labels-total.json` (D-942 O-Q). */
export function minutesTotalKey(month: string): string {
  return `${ledgerDir(month)}minutes-total.json`;
}

/** `ai-ledger/<yyyy-mm>/minutes-stopped.json`: the `minutes` sub-cap refused a reservation. */
export function minutesStoppedKey(month: string): string {
  return `${ledgerDir(month)}minutes-stopped.json`;
}

function ledgerMonthOf(month: string): string {
  if (!MONTH.test(month)) throw new RangeError('not a ledger month');
  return month;
}

/** `ai-ledger/<yyyy-mm>/donors-total.json`: the `donors` line's month to date and its cap (D-946). */
export function aiDonorsTotalKey(month: string): string {
  return `ai-ledger/${ledgerMonthOf(month)}/donors-total.json`;
}

/** `ai-ledger/<yyyy-mm>/donors-stopped.json`: the `donors` sub-cap refused a reservation (D-946). */
export function aiDonorsStoppedKey(month: string): string {
  return `ai-ledger/${ledgerMonthOf(month)}/donors-stopped.json`;
}

/** `ai-ledger/<yyyy-mm>/summaries-total.json`: the `summaries` line's month to date and its cap (D-943). */
export function aiSummariesTotalKey(month: string): string {
  return `ai-ledger/${ledgerMonthOf(month)}/summaries-total.json`;
}

/** `ai-ledger/<yyyy-mm>/summaries-stopped.json`: the `summaries` sub-cap refused a reservation (D-943). */
export function aiSummariesStoppedKey(month: string): string {
  return `ai-ledger/${ledgerMonthOf(month)}/summaries-stopped.json`;
}

/**
 * The month's settled and open-reservation amounts of every line, written to `pipeline-total.json`
 * (P8-64); then, when the run knows the labels cap, the `labels` line's to `labels-total.json`
 * (PC12B-67), and when it knows the donors cap, the `donors` line's to `donors-total.json`
 * (D-946). Without a cap that line's total is not written and no cap is invented. When the minutes
 * cap is given and the month holds a `minutes` entry, the `minutes` line's goes to
 * `minutes-total.json` in the labels total's shape (D-942 O-Q). When the summaries cap is given
 * (the run has AI_SUMMARY_BUDGET_USD), the `summaries` line's goes to `summaries-total.json` (D-943).
 */
export async function writeMonthTotal(
  bucket: DataBucket,
  month: string,
  now: Date,
  labelsCapMicroUsd: number | null,
  log?: Logger,
  donorsCapMicroUsd: number | null = null,
  minutesCapMicroUsd: number | null = null,
  summariesCapMicroUsd: number | null = null,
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
  if (minutesCapMicroUsd !== null && hasLineEntry(objects, 'minutes')) {
    const minutes = monthState(objects, 'minutes');
    const minutesTotal: AiLabelsTotal = {
      month,
      settled_micro_usd: minutes.settledMicroUsd,
      reserved_micro_usd: minutes.reservedMicroUsd,
      cap_micro_usd: minutesCapMicroUsd,
      updated_at: now.toISOString(),
    };
    await bucket.putJson(minutesTotalKey(month), minutesTotal, AiLabelsTotalSchema);
  }
  if (labelsCapMicroUsd === null) {
    log?.info('labels_total.cap_unknown', { month });
  } else {
    const labels = monthState(objects, 'labels');
    const labelsTotal: AiLabelsTotal = {
      month,
      settled_micro_usd: labels.settledMicroUsd,
      reserved_micro_usd: labels.reservedMicroUsd,
      cap_micro_usd: labelsCapMicroUsd,
      updated_at: now.toISOString(),
    };
    await bucket.putJson(bucketKeys.aiLabelsTotal(month), labelsTotal, AiLabelsTotalSchema);
  }
  if (donorsCapMicroUsd !== null) {
    const donors = monthState(objects, 'donors');
    const donorsTotal: AiDonorsTotal = {
      month,
      settled_micro_usd: donors.settledMicroUsd,
      reserved_micro_usd: donors.reservedMicroUsd,
      cap_micro_usd: donorsCapMicroUsd,
      updated_at: now.toISOString(),
    };
    await bucket.putJson(aiDonorsTotalKey(month), donorsTotal, AiDonorsTotalSchema);
  }
  if (summariesCapMicroUsd !== null) {
    const summaries = monthState(objects, 'summaries');
    const summariesTotal: AiSummariesTotal = {
      month,
      settled_micro_usd: summaries.settledMicroUsd,
      reserved_micro_usd: summaries.reservedMicroUsd,
      cap_micro_usd: summariesCapMicroUsd,
      updated_at: now.toISOString(),
    };
    await bucket.putJson(aiSummariesTotalKey(month), summariesTotal, AiSummariesTotalSchema);
  }
  return total;
}

export async function readStopped(bucket: DataBucket, month: string): Promise<Stopped | null> {
  return bucket.getJson(bucketKeys.aiLedgerStopped(month), StoppedSchema);
}

export async function writeStopped(
  bucket: DataBucket,
  month: string,
  reason: MonthStopReason,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.aiLedgerStopped(month),
    { at: now.toISOString(), reason },
    StoppedSchema,
  );
}

/** Removes `pipeline-stopped.json` when any key in the pool has room again. */
export async function clearStopped(bucket: DataBucket, month: string): Promise<void> {
  const key = bucketKeys.aiLedgerStopped(month);
  if ((await bucket.head(key)) !== null) {
    await bucket.delete([key]);
  }
}

/** `ai-ledger/<month>/key-<n>-resting.json`: when, why, and next daily run retry time. */
export const KeyRestReasonSchema = z.enum([
  'workspace_limit',
  'organization_limit',
  'tier_limit',
  'credit_balance',
  'auth_error',
]);
export const KeyRestingSchema = z.strictObject({
  key: z.union([z.literal(1), z.literal(2)]),
  at: IsoInstantSchema,
  reason: KeyRestReasonSchema,
  next_try: IsoInstantSchema,
});
export type KeyResting = z.infer<typeof KeyRestingSchema>;

export async function readKeyResting(
  bucket: DataBucket,
  month: string,
  key: 1 | 2,
): Promise<KeyResting | null> {
  return bucket.getJson(bucketKeys.aiKeyResting(month, key), KeyRestingSchema);
}

export async function writeKeyResting(
  bucket: DataBucket,
  month: string,
  resting: KeyResting,
): Promise<void> {
  await bucket.putJson(bucketKeys.aiKeyResting(month, resting.key), resting, KeyRestingSchema);
}

export async function clearKeyResting(
  bucket: DataBucket,
  month: string,
  key: 1 | 2,
): Promise<void> {
  const objectKey = bucketKeys.aiKeyResting(month, key);
  if ((await bucket.head(objectKey)) !== null) {
    await bucket.delete([objectKey]);
  }
}

/** `ai-ledger/<month>/pool-alerts.json`: deduplicates operator alerts to once per month. */
export const PoolAlertsSchema = z.strictObject({
  key_1_80_percent: IsoInstantSchema.optional(),
  key_2_80_percent: IsoInstantSchema.optional(),
  failover_to_key_2: IsoInstantSchema.optional(),
  all_keys_exhausted: IsoInstantSchema.optional(),
  key_1_auth_error: IsoInstantSchema.optional(),
  key_2_auth_error: IsoInstantSchema.optional(),
});
export type PoolAlerts = z.infer<typeof PoolAlertsSchema>;
export type PoolAlertId = keyof PoolAlerts;

export async function readPoolAlerts(bucket: DataBucket, month: string): Promise<PoolAlerts> {
  return (await bucket.getJson(bucketKeys.aiPoolAlerts(month), PoolAlertsSchema)) ?? {};
}

/**
 * Records an alert for the month if not yet sent. Returns true when newly recorded (caller should
 * emit the alert once), false when already sent earlier this month.
 */
export async function recordPoolAlert(
  bucket: DataBucket,
  month: string,
  alertId: PoolAlertId,
  now: Date,
): Promise<boolean> {
  const existing = await readPoolAlerts(bucket, month);
  if (existing[alertId] !== undefined) {
    return false;
  }
  const updated: PoolAlerts = { ...existing, [alertId]: now.toISOString() };
  await bucket.putJson(bucketKeys.aiPoolAlerts(month), updated, PoolAlertsSchema);
  return true;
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

/** Whether any entry of these objects is on the line. */
function hasLineEntry(objects: readonly LedgerObject[], line: LedgerLine): boolean {
  return objects.some((object) => object.entries.some((entry) => entry.line === line));
}

/** `minutes-stopped.json`: the `minutes` sub-cap refused a reservation; only minutes submissions stop. */
export const MinutesStoppedSchema = z.strictObject({
  at: IsoInstantSchema,
  reason: z.literal('minutes_exhausted'),
});
export type MinutesStopped = z.infer<typeof MinutesStoppedSchema>;

export async function readMinutesStopped(
  bucket: DataBucket,
  month: string,
): Promise<MinutesStopped | null> {
  return bucket.getJson(minutesStoppedKey(month), MinutesStoppedSchema);
}

export async function writeMinutesStopped(
  bucket: DataBucket,
  month: string,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    minutesStoppedKey(month),
    { at: now.toISOString(), reason: 'minutes_exhausted' },
    MinutesStoppedSchema,
  );
}

/** `donors-stopped.json`: the `donors` sub-cap refused a reservation; only donor submissions stop (D-946). */
export const DonorsStoppedSchema = z.strictObject({
  at: IsoInstantSchema,
  reason: z.literal('donors_exhausted'),
});
export type DonorsStopped = z.infer<typeof DonorsStoppedSchema>;

export async function readDonorsStopped(
  bucket: DataBucket,
  month: string,
): Promise<DonorsStopped | null> {
  return bucket.getJson(aiDonorsStoppedKey(month), DonorsStoppedSchema);
}

export async function writeDonorsStopped(
  bucket: DataBucket,
  month: string,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    aiDonorsStoppedKey(month),
    { at: now.toISOString(), reason: 'donors_exhausted' },
    DonorsStoppedSchema,
  );
}

/** `summaries-stopped.json`: the `summaries` sub-cap refused a reservation; only summary submissions stop (D-943). */
export const SummariesStoppedSchema = z.strictObject({
  at: IsoInstantSchema,
  reason: z.literal('summaries_exhausted'),
});
export type SummariesStopped = z.infer<typeof SummariesStoppedSchema>;

export async function readSummariesStopped(
  bucket: DataBucket,
  month: string,
): Promise<SummariesStopped | null> {
  return bucket.getJson(aiSummariesStoppedKey(month), SummariesStoppedSchema);
}

export async function writeSummariesStopped(
  bucket: DataBucket,
  month: string,
  now: Date,
): Promise<void> {
  await bucket.putJson(
    aiSummariesStoppedKey(month),
    { at: now.toISOString(), reason: 'summaries_exhausted' },
    SummariesStoppedSchema,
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
