// The work ledger: immutable events under reports/replay/, each written once at a key of its own.
// Expected work is written before any dispatch; an attempt is admitted (numbered, with a lease)
// before it is sent; a stop holds matching work until it is lifted. The ledger's state is a pure
// fold of its events, so a run that stopped halfway leaves nothing a later run cannot read.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { LANES } from '../resource-plan/index.ts';
import type { Lane } from '../resource-plan/index.ts';
import {
  HEX64,
  OPERATION_ID,
  PARTITION_IDS,
  PLAN_ID,
  STOP_ID,
  byteOrder,
  digestOf,
  ms,
  operationIdOf,
  slotOf,
} from './operation.ts';
import type { OperationKey, PartitionId } from './operation.ts';

const INSTANT = IsoInstantSchema;
const STATE = /^[A-Z]{2}$/;
const WORKFLOW = /^pipeline-[a-z0-9-]+\.yml$/;
const INPUT_NAME = /^[a-z][a-z_]{0,30}$/;
const INPUT_VALUE = /^[A-Za-z0-9,._-]{0,200}$/;
const ERROR_CLASS = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;

export const OperationKeySchema = z.strictObject({
  lane: z.enum(LANES),
  publisher: z.string().regex(WORKFLOW),
  dataset: z.string().regex(/^[a-z][a-z0-9 -]{0,59}$/),
  parser: z.string().regex(/^[a-z][a-z0-9-]{0,59}$/),
  rules: z.string().regex(/^[a-z][a-z0-9-]{0,59}$/),
  partition: z.enum(PARTITION_IDS),
  state: z.string().regex(STATE),
  period: z.string().regex(/^[a-z0-9-]{1,40}$/),
  inputHash: z.string().regex(HEX64),
});

export const DispatchSchema = z.strictObject({
  workflow: z.string().regex(WORKFLOW),
  inputs: z.record(z.string().regex(INPUT_NAME), z.string().regex(INPUT_VALUE)),
});
export type DispatchSpec = z.infer<typeof DispatchSchema>;

export const ExpectedEventSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('expected'),
  op: z.string().regex(OPERATION_ID),
  key: OperationKeySchema,
  source: z.enum(['weekly', 'repair']),
  /** Work that a run started before this instant cannot have done. */
  not_before: INSTANT,
  /** For live work, when it is late; null otherwise. */
  due_by: INSTANT.nullable(),
  at: INSTANT,
});

export const AdmittedEventSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('admitted'),
  op: z.string().regex(OPERATION_ID),
  attempt: z.int().min(1).max(99),
  at: INSTANT,
  lease_until: INSTANT,
  dispatch: DispatchSchema,
  plan: z.string().regex(PLAN_ID),
});

export const SentEventSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('sent'),
  op: z.string().regex(OPERATION_ID),
  attempt: z.int().min(1).max(99),
  at: INSTANT,
  result: z.enum(['sent', 'refused']),
  error_class: z.string().regex(ERROR_CLASS).nullable(),
});

export const StopScopeSchema = z.strictObject({
  /** null: every one. */
  states: z.array(z.string().regex(STATE)).min(1).nullable(),
  lanes: z.array(z.enum(LANES)).min(1).nullable(),
  partitions: z.array(z.enum(PARTITION_IDS)).min(1).nullable(),
});
export type StopScope = z.infer<typeof StopScopeSchema>;

export const StopEventSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('stop'),
  id: z.string().regex(STOP_ID),
  at: INSTANT,
  scope: StopScopeSchema,
  reason: z.enum(['operator', 'drift', 'budget', 'live_latency', 'load_failed']),
});

export const LiftEventSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('lift'),
  stop: z.string().regex(STOP_ID),
  at: INSTANT,
});

export const LedgerEventSchema = z.discriminatedUnion('kind', [
  ExpectedEventSchema,
  AdmittedEventSchema,
  SentEventSchema,
  StopEventSchema,
  LiftEventSchema,
]);
export type ExpectedEvent = z.infer<typeof ExpectedEventSchema>;
export type AdmittedEvent = z.infer<typeof AdmittedEventSchema>;
export type SentEvent = z.infer<typeof SentEventSchema>;
export type StopEvent = z.infer<typeof StopEventSchema>;
export type LiftEvent = z.infer<typeof LiftEventSchema>;
export type LedgerEvent = z.infer<typeof LedgerEventSchema>;

/** A stop's id: the digest of its scope, reason and instant. */
export function stopIdOf(scope: StopScope, reason: StopEvent['reason'], at: string): string {
  return `st-${digestOf({ scope, reason, at }).slice(0, 24)}`;
}

export type AttemptState = {
  readonly attempt: number;
  readonly at: string;
  readonly leaseUntil: string;
  readonly dispatch: DispatchSpec;
  readonly plan: string;
  /** null: admitted, and no record that it was sent (the sender stopped, or has not finished). */
  readonly sent: { readonly result: 'sent' | 'refused'; readonly errorClass: string | null } | null;
};

export type OperationState = {
  readonly op: string;
  readonly key: OperationKey;
  readonly slot: string;
  readonly source: 'weekly' | 'repair';
  readonly notBefore: string;
  readonly dueBy: string | null;
  readonly expectedAt: string;
  readonly attempts: readonly AttemptState[];
};

export type LedgerState = {
  readonly operations: ReadonlyMap<string, OperationState>;
  readonly stops: readonly StopEvent[];
  /** Events the fold could not place: an attempt with no expected work, a gap in attempt numbers. */
  readonly problems: readonly string[];
};

/** Whether a stop holds work of this lane, partition and state. */
export function stopCovers(
  scope: StopScope,
  work: { lane: Lane; partition: PartitionId; state: string },
): boolean {
  return (
    (scope.states === null || scope.states.includes(work.state)) &&
    (scope.lanes === null || scope.lanes.includes(work.lane)) &&
    (scope.partitions === null || scope.partitions.includes(work.partition))
  );
}

/** The ledger's state from its events, in any order: the same events always give the same state. */
export function foldLedger(events: readonly LedgerEvent[]): LedgerState {
  const problems: string[] = [];
  const expected = new Map<string, ExpectedEvent>();
  const admitted = new Map<string, AdmittedEvent[]>();
  const sent = new Map<string, SentEvent>();
  const stops = new Map<string, StopEvent>();
  const lifted = new Set<string>();
  for (const event of events) {
    switch (event.kind) {
      case 'expected':
        if (operationIdOf(event.key) !== event.op) problems.push(`${event.op}: key does not match`);
        else expected.set(event.op, event);
        break;
      case 'admitted':
        admitted.set(event.op, [...(admitted.get(event.op) ?? []), event]);
        break;
      case 'sent':
        sent.set(`${event.op}#${String(event.attempt)}`, event);
        break;
      case 'stop':
        stops.set(event.id, event);
        break;
      case 'lift':
        lifted.add(event.stop);
        break;
    }
  }
  const operations = new Map<string, OperationState>();
  for (const [op, event] of [...expected].sort(([a], [b]) => byteOrder(a, b))) {
    const tries = [...(admitted.get(op) ?? [])].sort((a, b) => a.attempt - b.attempt);
    const attempts: AttemptState[] = [];
    for (const [index, entry] of tries.entries()) {
      if (entry.attempt !== index + 1) {
        problems.push(`${op}: attempt ${String(entry.attempt)} out of order`);
        break;
      }
      const record = sent.get(`${op}#${String(entry.attempt)}`);
      attempts.push({
        attempt: entry.attempt,
        at: entry.at,
        leaseUntil: entry.lease_until,
        dispatch: entry.dispatch,
        plan: entry.plan,
        sent:
          record === undefined ? null : { result: record.result, errorClass: record.error_class },
      });
    }
    operations.set(op, {
      op,
      key: event.key,
      slot: slotOf(event.key),
      source: event.source,
      notBefore: event.not_before,
      dueBy: event.due_by,
      expectedAt: event.at,
      attempts,
    });
  }
  for (const op of admitted.keys()) {
    if (!expected.has(op)) problems.push(`${op}: attempt without expected work`);
  }
  const active = [...stops.values()]
    .filter((stop) => !lifted.has(stop.id))
    .sort((a, b) => ms(a.at) - ms(b.at) || byteOrder(a.id, b.id));
  return { operations, stops: active, problems: problems.sort(byteOrder) };
}
