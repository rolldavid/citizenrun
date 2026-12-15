// The identity of one unit of due work. An operation's key names its lane, publisher, dataset,
// parser, rules, partition, state, period and input generation; its id is a digest of that key, so
// the same work planned twice is the same operation. An attempt is a numbered try of an operation,
// never its identity.
import { createHash } from 'node:crypto';
import { canonicalJson, stampOf } from '../office-coverage/report/keys.ts';
import type { Lane } from '../resource-plan/index.ts';

export const PARTITION_IDS = ['filings.state', 'results.history', 'results.weekly'] as const;
export type PartitionId = (typeof PARTITION_IDS)[number];

export const OPERATION_ID = /^op-[0-9a-f]{24}$/;
export const PLAN_ID = /^rp-\d{8}T\d{6}Z-[0-9a-f]{12}$/;
export const STOP_ID = /^st-[0-9a-f]{24}$/;
export const HEX64 = /^[0-9a-f]{64}$/;

export type OperationKey = {
  readonly lane: Lane;
  /** The workflow file that runs it. */
  readonly publisher: string;
  /** The pipeline command whose record completes it. */
  readonly dataset: string;
  /** The workflow job that runs it. */
  readonly parser: string;
  /** The partition's rules version: a change makes new work, never a rewrite of old. */
  readonly rules: string;
  readonly partition: PartitionId;
  readonly state: string;
  readonly period: string;
  /** The digest of the checked-in inputs the work reads (its input generation). */
  readonly inputHash: string;
};

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The sha256 hex of a value's canonical JSON (keys in byte order at every depth). */
export function digestOf(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** The operation id: the key's digest. The same key always gives the same id. */
export function operationIdOf(key: OperationKey): string {
  return `op-${digestOf(key).slice(0, 24)}`;
}

/** The slot: the key without its input generation. Generations of one slot replace each other. */
export function slotOf(key: OperationKey): string {
  return digestOf({
    lane: key.lane,
    publisher: key.publisher,
    dataset: key.dataset,
    parser: key.parser,
    rules: key.rules,
    partition: key.partition,
    state: key.state,
    period: key.period,
  }).slice(0, 24);
}

/** An attempt's id: the operation and its number, which only grows. */
export function attemptIdOf(op: string, attempt: number): string {
  return `${op}.a${String(attempt)}`;
}

/** The plan id: its as-of stamp and the first 12 hex of its content's digest. */
export function planIdOf(asOf: string, content: unknown): string {
  return `rp-${stampOf(asOf)}-${digestOf(content).slice(0, 12)}`;
}

export function ms(iso: string): number {
  const value = Date.parse(iso);
  if (Number.isNaN(value)) throw new RangeError('not an instant');
  return value;
}

export function iso(value: number): string {
  return new Date(value).toISOString();
}
