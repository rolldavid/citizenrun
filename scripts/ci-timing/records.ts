// The evidence each test job writes (D-1038): the shard plan the sequencer chose and the result
// the reporter saw. Shapes are checked by hand so the checking jobs need no install.
import type { Shard } from './partition.ts';

export type PlanRecord = {
  readonly kind: 'plan';
  readonly suite: string;
  readonly shard: Shard;
  /** Every test file identity the full invocation discovered, sorted. */
  readonly discovery: string[];
  /** The identities this shard runs, sorted. */
  readonly assigned: string[];
  readonly estimatesMs: number[];
  readonly unseen: string[];
};

export type TestRecord = {
  readonly id: string;
  readonly name: string;
  /** Vitest's test state: passed, failed, skipped or pending. */
  readonly state: string;
  /** Passed only after a retry. */
  readonly flaky: boolean;
};

export type ModuleRecord = {
  readonly id: string;
  /** Vitest's module state: queued, pending, passed, failed or skipped. */
  readonly state: string;
  readonly durationMs: number;
  readonly tests: TestRecord[];
};

export type ResultRecord = {
  readonly kind: 'result';
  readonly suite: string;
  /** Null for the unsplit run. */
  readonly shard: Shard | null;
  /** Vitest's run end reason: passed, failed or interrupted. */
  readonly reason: string;
  readonly unhandledErrors: number;
  readonly modules: ModuleRecord[];
};

/** The folder the records are written to, from CI_TIMING_OUT; null writes nothing. */
export const OUT_VARIABLE = 'CI_TIMING_OUT';
/** The suite name records carry, from CI_TIMING_SUITE (unit or integration). */
export const SUITE_VARIABLE = 'CI_TIMING_SUITE';

export function planFileName(suite: string, shard: Shard): string {
  return `plan-${suite}-${String(shard.index)}-of-${String(shard.count)}.json`;
}

export function resultFileName(suite: string, shard: Shard | null): string {
  const part = shard === null ? 'full' : `${String(shard.index)}-of-${String(shard.count)}`;
  return `result-${suite}-${part}.json`;
}

type Loose = Record<string, unknown>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'number');
}

function isShard(value: unknown): value is Shard {
  return (
    isLoose(value) &&
    Number.isInteger(value.index) &&
    Number.isInteger(value.count) &&
    (value.index as number) >= 1 &&
    (value.index as number) <= (value.count as number)
  );
}

export function isPlanRecord(value: unknown): value is PlanRecord {
  return (
    isLoose(value) &&
    value.kind === 'plan' &&
    typeof value.suite === 'string' &&
    isShard(value.shard) &&
    isStringList(value.discovery) &&
    isStringList(value.assigned) &&
    isNumberList(value.estimatesMs) &&
    isStringList(value.unseen)
  );
}

function isTestRecord(value: unknown): value is TestRecord {
  return (
    isLoose(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.state === 'string' &&
    typeof value.flaky === 'boolean'
  );
}

function isModuleRecord(value: unknown): value is ModuleRecord {
  return (
    isLoose(value) &&
    typeof value.id === 'string' &&
    typeof value.state === 'string' &&
    typeof value.durationMs === 'number' &&
    Array.isArray(value.tests) &&
    value.tests.every(isTestRecord)
  );
}

export function isResultRecord(value: unknown): value is ResultRecord {
  return (
    isLoose(value) &&
    value.kind === 'result' &&
    typeof value.suite === 'string' &&
    (value.shard === null || isShard(value.shard)) &&
    typeof value.reason === 'string' &&
    typeof value.unhandledErrors === 'number' &&
    Array.isArray(value.modules) &&
    value.modules.every(isModuleRecord)
  );
}
