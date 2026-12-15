// Where the recovery work lives: reports/replay/, a folder no loader reads and housekeeping never
// prunes. Every object is written once: a second write of the same bytes changes nothing, and a
// write of other bytes to a key that holds something is refused, so an interrupted or repeated
// run can never replace what an earlier one wrote. The store has no conditional write, so one
// coordinator writes at a time (the pipeline-ops group; a hand run waits for it).
import { RunRecordSchema } from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { canonicalJson } from '../office-coverage/report/keys.ts';
import { PARTITIONS } from './catalog.ts';
import { LedgerEventSchema } from './ledger.ts';
import type { LedgerEvent } from './ledger.ts';
import { OPERATION_ID, PLAN_ID, STOP_ID, byteOrder, ms } from './operation.ts';
import { ReplayPlanSchema } from './plan.ts';
import type { ReplayPlan } from './plan.ts';
import type { RunEvidence } from './reconcile.ts';
import { ShadowRecordSchema } from './shadow.ts';
import type { ShadowRecord } from './shadow.ts';

const JSON_TYPE = 'application/json';
const DAY_MS = 86_400_000;
/** The furthest back the run records are read for work the ledger still holds. */
export const MAX_RECORD_DAYS = 60;

function check(value: string, pattern: RegExp, what: string): string {
  if (!pattern.test(value)) throw new RangeError(`not a ${what}`);
  return value;
}

function attemptNumber(value: number): string {
  if (!Number.isInteger(value) || value < 1 || value > 99) throw new RangeError('not an attempt');
  return String(value);
}

export function replayPrefix(): string {
  return `${bucketKeys.reportsPrefix()}replay/`;
}

export const replayKeys = {
  ledgerPrefix: () => `${replayPrefix()}ledger/`,
  expected: (op: string) =>
    `${replayPrefix()}ledger/${check(op, OPERATION_ID, 'operation')}/expected.json`,
  admitted: (op: string, attempt: number) =>
    `${replayPrefix()}ledger/${check(op, OPERATION_ID, 'operation')}/attempt-${attemptNumber(attempt)}.json`,
  sent: (op: string, attempt: number) =>
    `${replayPrefix()}ledger/${check(op, OPERATION_ID, 'operation')}/attempt-${attemptNumber(attempt)}-sent.json`,
  stopsPrefix: () => `${replayPrefix()}stops/`,
  stop: (id: string) => `${replayPrefix()}stops/${check(id, STOP_ID, 'stop')}.json`,
  lift: (id: string) => `${replayPrefix()}stops/${check(id, STOP_ID, 'stop')}-lifted.json`,
  plan: (id: string) => `${replayPrefix()}plans/${check(id, PLAN_ID, 'plan')}.json`,
  shadowsPrefix: () => `${replayPrefix()}shadows/`,
  shadow: (id: string) => `${replayPrefix()}shadows/${check(id, PLAN_ID, 'plan')}.json`,
} as const;

export function eventKey(event: LedgerEvent): string {
  switch (event.kind) {
    case 'expected':
      return replayKeys.expected(event.op);
    case 'admitted':
      return replayKeys.admitted(event.op, event.attempt);
    case 'sent':
      return replayKeys.sent(event.op, event.attempt);
    case 'stop':
      return replayKeys.stop(event.id);
    case 'lift':
      return replayKeys.lift(event.stop);
  }
}

/** A key that already holds other bytes: another writer got there first. Nothing is written. */
export class ImmutableConflict extends Error {
  override readonly name = 'ImmutableConflict';
}

/** A ledger object at a key that its content does not name. */
export class ReplayLedgerError extends Error {
  override readonly name = 'ReplayLedgerError';
}

export type WriteOutcome = 'written' | 'unchanged';

/** Writes `value` (validated, as canonical JSON) once; the same bytes again change nothing. */
export async function putImmutable<T>(
  bucket: DataBucket,
  key: string,
  value: T,
  schema: z.ZodType<T>,
): Promise<WriteOutcome> {
  const body = Buffer.from(`${canonicalJson(schema.parse(value))}\n`);
  const existing = await bucket.getBytes(key);
  if (existing !== null) {
    if (Buffer.compare(Buffer.from(existing), body) === 0) return 'unchanged';
    throw new ImmutableConflict(`${key} already holds other content`);
  }
  await bucket.putBytes(key, body, JSON_TYPE);
  return 'written';
}

export function writeEvent(bucket: DataBucket, event: LedgerEvent): Promise<WriteOutcome> {
  return putImmutable(bucket, eventKey(event), event, LedgerEventSchema);
}

async function keysUnder(bucket: DataBucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) {
    if (info.key.endsWith('.json')) keys.push(info.key);
  }
  return keys.sort(byteOrder);
}

/** Every ledger event: expected work, attempts, sends, stops and lifts. */
export async function readEvents(bucket: DataBucket): Promise<LedgerEvent[]> {
  const events: LedgerEvent[] = [];
  for (const prefix of [replayKeys.ledgerPrefix(), replayKeys.stopsPrefix()]) {
    for (const key of await keysUnder(bucket, prefix)) {
      const event = await bucket.getJson(key, LedgerEventSchema);
      if (event === null) continue;
      if (eventKey(event) !== key)
        throw new ReplayLedgerError(`${key} holds an event of another key`);
      events.push(event);
    }
  }
  return events;
}

const WORKFLOWS: ReadonlySet<string> = new Set(PARTITIONS.map((entry) => entry.workflow));

/** The run records of the partitions' workflows, from the UTC day of `from` to that of `to`. */
export async function readRunEvidence(
  bucket: DataBucket,
  from: string,
  to: string,
): Promise<RunEvidence[]> {
  const out: RunEvidence[] = [];
  const first = Date.parse(`${from.slice(0, 10)}T00:00:00.000Z`);
  const last = Date.parse(`${to.slice(0, 10)}T00:00:00.000Z`);
  for (let day = first; day <= last; day += DAY_MS) {
    const prefix = bucketKeys.runRecordsPrefix(new Date(day).toISOString().slice(0, 10));
    for (const key of await keysUnder(bucket, prefix)) {
      const record = await bucket.getJson(key, RunRecordSchema);
      if (record === null || record.workflow === null || !WORKFLOWS.has(record.workflow)) continue;
      out.push({
        record_id: record.record_id,
        run_id: record.run_id,
        workflow: record.workflow,
        job: record.job,
        trigger: record.trigger,
        command: record.command,
        scope: record.scope,
        started_at: record.started_at,
        finished_at: record.finished_at,
        outcome: record.outcome,
        error_class: record.error_class,
        counts: record.counts,
      });
    }
  }
  return out.sort(
    (a, b) => ms(a.started_at) - ms(b.started_at) || byteOrder(a.record_id, b.record_id),
  );
}

export function writePlan(bucket: DataBucket, plan: ReplayPlan): Promise<WriteOutcome> {
  return putImmutable(bucket, replayKeys.plan(plan.id), plan, ReplayPlanSchema);
}

export function readPlan(bucket: DataBucket, id: string): Promise<ReplayPlan | null> {
  return bucket.getJson(replayKeys.plan(id), ReplayPlanSchema);
}

export function writeShadow(bucket: DataBucket, shadow: ShadowRecord): Promise<WriteOutcome> {
  return putImmutable(bucket, replayKeys.shadow(shadow.plan), shadow, ShadowRecordSchema);
}

export async function readShadows(bucket: DataBucket): Promise<ShadowRecord[]> {
  const out: ShadowRecord[] = [];
  for (const key of await keysUnder(bucket, replayKeys.shadowsPrefix())) {
    const shadow = await bucket.getJson(key, ShadowRecordSchema);
    if (shadow !== null) out.push(shadow);
  }
  return out.sort((a, b) => ms(a.as_of) - ms(b.as_of) || byteOrder(a.plan, b.plan));
}
