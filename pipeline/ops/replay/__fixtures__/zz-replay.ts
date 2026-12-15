// Fixtures of the replay tests: run records, ledger events and plan inputs. Every id, digest and
// instant is made up; nothing here is a real run.
import { PIPELINE_STATES } from '../../../lib/states.ts';
import type { RunGroup } from '../../resource-plan/index.ts';
import { partitionOf } from '../catalog.ts';
import type { AdmittedEvent, ExpectedEvent, LedgerEvent, SentEvent } from '../ledger.ts';
import { operationIdOf } from '../operation.ts';
import type { OperationKey, PartitionId } from '../operation.ts';
import type { PlanInput } from '../plan.ts';
import type { RunEvidence } from '../reconcile.ts';

/** A Tuesday afternoon, the day after a Monday run. */
export const NOW = '2027-01-05T15:00:00.000Z';
/** That Monday's run. */
export const MONDAY = '2027-01-04T11:00:00.000Z';
export const HASH_A = 'a'.repeat(64);
export const HASH_B = 'b'.repeat(64);
export const PLAN = 'rp-20270105T140000Z-0123456789ab';

export const KNOWN_STATES: readonly string[] = PIPELINE_STATES.map((entry) => entry.code);

/** The run groups as pipeline-results.yml and pipeline-filings.yml set them. */
export const RUN_GROUPS: Readonly<Record<string, RunGroup>> = {
  'pipeline-results.yml': { name: 'pipeline-results', splitCommands: ['history', 'results'] },
  'pipeline-filings.yml': { name: 'pipeline-filings', splitCommands: [] },
};

export function minutesAfter(instant: string, minutes: number): string {
  return new Date(Date.parse(instant) + minutes * 60_000).toISOString();
}

/** A plan input with nothing in the ledger, no records and every hash at A. */
export function planInput(fields: Partial<PlanInput> = {}): PlanInput {
  return {
    asOf: NOW,
    states: ['WA'],
    partitions: ['results.weekly'],
    repairs: [],
    windowDays: 3,
    inputHashes: { 'filings.state': HASH_A, 'results.history': HASH_A, 'results.weekly': HASH_A },
    events: [],
    records: [],
    workerLoads: [],
    liveWindows: [],
    cooldowns: [],
    runGroups: RUN_GROUPS,
    coordinated: new Set(),
    knownStates: KNOWN_STATES,
    ...fields,
  };
}

export function keyOf(
  partition: PartitionId,
  state: string,
  period: string,
  inputHash: string = HASH_A,
): OperationKey {
  const entry = partitionOf(partition);
  if (entry === null) throw new Error('no such partition');
  return {
    lane: entry.lane,
    publisher: entry.workflow,
    dataset: entry.steps.at(-1) ?? entry.job,
    parser: entry.job,
    rules: entry.rules,
    partition,
    state,
    period,
    inputHash,
  };
}

export function expected(
  key: OperationKey,
  fields: Partial<Omit<ExpectedEvent, 'key' | 'op'>> = {},
): ExpectedEvent {
  return {
    version: 1,
    kind: 'expected',
    op: operationIdOf(key),
    key,
    source: key.partition === 'results.weekly' ? 'weekly' : 'repair',
    not_before: key.partition === 'results.weekly' ? `${key.period}T11:00:00.000Z` : '2027-01-05T09:00:00.000Z',
    due_by: null,
    at: '2027-01-05T09:00:00.000Z',
    ...fields,
  };
}

export function admitted(
  op: string,
  attempt: number,
  at: string,
  fields: Partial<AdmittedEvent> = {},
): AdmittedEvent {
  return {
    version: 1,
    kind: 'admitted',
    op,
    attempt,
    at,
    lease_until: minutesAfter(at, 435),
    dispatch: { workflow: 'pipeline-results.yml', inputs: { command: 'history', from_year: '2018', states: 'WA' } },
    plan: PLAN,
    ...fields,
  };
}

export function sent(op: string, attempt: number, at: string, result: 'sent' | 'refused' = 'sent'): SentEvent {
  return { version: 1, kind: 'sent', op, attempt, at, result, error_class: result === 'sent' ? null : 'GhDispatchError' };
}

let counter = 0;

/** One step record of a partition's job for one state. */
export function record(fields: Partial<RunEvidence> & { started_at: string }): RunEvidence {
  counter += 1;
  return {
    record_id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    run_id: '1000-1',
    workflow: 'pipeline-results.yml',
    job: 'results',
    trigger: 'schedule',
    command: 'results',
    scope: 'state WA',
    finished_at: minutesAfter(fields.started_at, 20),
    outcome: 'success',
    error_class: null,
    counts: { states_done: 1, states_failed: 0, rows_written: 120 },
    ...fields,
  };
}

/** The two step records (contests, then results) of one job's run. */
export function jobRecords(
  fields: Partial<RunEvidence> & { started_at: string; run_id: string },
  last: Partial<RunEvidence> = {},
): RunEvidence[] {
  return [
    record({ ...fields, command: 'contests', counts: { states_done: 1, states_failed: 0, rows_written: 30 } }),
    record({ ...fields, started_at: minutesAfter(fields.started_at, 25), command: 'results', ...last }),
  ];
}

export function events(...list: LedgerEvent[]): LedgerEvent[] {
  return list;
}
