// The dry recovery plan: the requested scopes compared with the completed outputs, every expected
// operation given exactly one disposition, and the smallest existing dispatches that would recover
// the due ones. Pure and deterministic: the same ledger, records, inputs and instant give the same
// plan and the same id. It writes nothing; `writes` lists the expected work a shadow run persists.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  LANES,
  STATE_JOB_CAP,
  admit,
  dispatchRunGroup,
  splitIntoLists,
} from '../resource-plan/index.ts';
import type {
  ActiveRun,
  DispatchRequest,
  HostCooldown,
  Lane,
  LiveWindow,
  RunGroup,
} from '../resource-plan/index.ts';
import {
  MANUAL_ROUTES,
  PARTITIONS,
  dispatchLine,
  manualRouteOf,
  partitionOf,
  weeklyWindows,
} from './catalog.ts';
import type { Partition } from './catalog.ts';
import { ExpectedEventSchema, foldLedger, stopCovers } from './ledger.ts';
import type { ExpectedEvent, LedgerEvent, OperationState, StopEvent } from './ledger.ts';
import {
  HEX64,
  OPERATION_ID,
  PARTITION_IDS,
  PLAN_ID,
  attemptIdOf,
  byteOrder,
  digestOf,
  iso,
  ms,
  operationIdOf,
  planIdOf,
  slotOf,
} from './operation.ts';
import type { OperationKey, PartitionId } from './operation.ts';
import { classifyFailure, jobRuns } from './reconcile.ts';
import type { JobRun, RunEvidence } from './reconcile.ts';

/** Tries of one generation of work before it is parked: the first and two retries. */
export const MAX_TRIES = 3;
/** The first retry waits this long after the failure, doubling for each further one. */
export const BACKOFF_MINUTES = 30;
/** At most this much deterministic jitter is added to a retry's wait. */
export const JITTER_MINUTES = 5;
/** An admitted attempt with no record that it was sent is lost after this long. */
export const CONFIRM_MINUTES = 15;
/** A dispatched run can wait this long in its groups before its own time limit starts. */
export const QUEUE_MINUTES = 60;
/** The longest look back for the Monday windows. */
export const MAX_WINDOW_DAYS = 14;

export const DISPOSITIONS = [
  'done',
  'scheduled',
  'not_yet_due',
  'due',
  'held',
  'in_flight',
  'retry_wait',
  'parked',
  'stopped',
  'superseded',
] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

/** A downstream load receipt supplied by the worker's lane, matched by publisher and time. */
export type WorkerLoad = {
  readonly publisher: 'filings' | 'full';
  readonly at: string;
  readonly status: 'loaded' | 'failed';
};

export type Repair = { readonly route: string; readonly period: string | null };

export type PlanInput = {
  readonly asOf: string;
  readonly states: readonly string[];
  readonly partitions: readonly string[];
  readonly repairs: readonly Repair[];
  /** How far back the Monday windows reach, in days (1 to 14). */
  readonly windowDays: number;
  /** Each partition's current input generation. */
  readonly inputHashes: Readonly<Record<PartitionId, string>>;
  readonly events: readonly LedgerEvent[];
  readonly records: readonly RunEvidence[];
  readonly workerLoads: readonly WorkerLoad[];
  readonly liveWindows: readonly LiveWindow[];
  readonly cooldowns: readonly HostCooldown[];
  readonly runGroups: Readonly<Record<string, RunGroup>>;
  readonly coordinated: ReadonlySet<string>;
  readonly knownStates: readonly string[];
};

/** A scope or repair the planner refuses; it is never read as every state. */
export class ReplayScopeError extends Error {
  override readonly name = 'ReplayScopeError';
}

const INSTANT = IsoInstantSchema;
const STATE = z.string().regex(/^[A-Z]{2}$/);

export const OperationDispositionSchema = z.strictObject({
  op: z.string().regex(OPERATION_ID),
  partition: z.enum(PARTITION_IDS),
  lane: z.enum(LANES),
  state: STATE,
  period: z.string(),
  generation: z.int().min(1),
  persisted: z.boolean(),
  disposition: z.enum(DISPOSITIONS),
  reasons: z.array(z.string()),
  tries: z.int().min(0),
  /** Attempts the ledger holds: the next one is this plus one. */
  attempts: z.int().min(0),
  not_before: INSTANT.nullable(),
  evidence: z.enum(['verified', 'unmeasured']).nullable(),
  dispatch: z.string().nullable(),
});
export type OperationDisposition = z.infer<typeof OperationDispositionSchema>;

export const ProposedDispatchSchema = z.strictObject({
  id: z.string().regex(/^dp-[0-9a-f]{12}$/),
  partition: z.enum(PARTITION_IDS),
  lane: z.enum(LANES),
  workflow: z.string(),
  inputs: z.record(z.string(), z.string()),
  states: z.array(STATE).min(1).max(STATE_JOB_CAP),
  run_group: z.string(),
  ops: z.array(z.string().regex(OPERATION_ID)).min(1),
  minutes: z.int().min(1),
  resources: z.array(z.string()),
  line: z.string(),
});
export type ProposedDispatch = z.infer<typeof ProposedDispatchSchema>;

export const ManualDispatchSchema = z.strictObject({
  route: z.string(),
  workflow: z.string(),
  inputs: z.record(z.string(), z.string()),
  reason: z.string(),
  line: z.string(),
});
export type ManualDispatch = z.infer<typeof ManualDispatchSchema>;

export const ReplayPlanSchema = z.strictObject({
  version: z.literal(1),
  id: z.string().regex(PLAN_ID),
  as_of: INSTANT,
  scope: z.strictObject({
    states: z.array(STATE).min(1).max(STATE_JOB_CAP),
    partitions: z.array(z.enum(PARTITION_IDS)).min(1),
    repairs: z.array(z.strictObject({ route: z.string(), period: z.string() })),
    window_days: z.int().min(1).max(MAX_WINDOW_DAYS),
  }),
  inputs_digest: z.string().regex(HEX64),
  operations: z.array(OperationDispositionSchema),
  dispatches: z.array(ProposedDispatchSchema),
  manual: z.array(ManualDispatchSchema),
  /** The expected work this plan names that the ledger does not hold yet. */
  writes: z.array(ExpectedEventSchema),
  counts: z.record(z.enum(DISPOSITIONS), z.int().min(0)),
  problems: z.array(z.string()),
});
export type ReplayPlan = z.infer<typeof ReplayPlanSchema>;

type Scope = {
  states: string[];
  partitions: Partition[];
  repairs: { route: string; period: string }[];
};

function readScope(input: PlanInput): Scope {
  if (input.states.length === 0) throw new ReplayScopeError('the scope names no state');
  if (input.states.length > STATE_JOB_CAP) {
    throw new ReplayScopeError(`the scope names more than ${String(STATE_JOB_CAP)} states`);
  }
  for (const state of input.states) {
    if (!/^[A-Z]{2}$/.test(state) || !input.knownStates.includes(state)) {
      throw new ReplayScopeError('the scope names a code that is not a state');
    }
  }
  if (
    !Number.isInteger(input.windowDays) ||
    input.windowDays < 1 ||
    input.windowDays > MAX_WINDOW_DAYS
  ) {
    throw new ReplayScopeError('the window is 1 to 14 days');
  }
  const named =
    input.partitions.length === 0 ? PARTITIONS.map((entry) => entry.id) : input.partitions;
  const partitions: Partition[] = [];
  for (const id of named) {
    const partition = partitionOf(id);
    if (partition === null) throw new ReplayScopeError('the scope names an unknown partition');
    if (!partitions.includes(partition)) partitions.push(partition);
  }
  const repairs: { route: string; period: string }[] = [];
  for (const repair of input.repairs) {
    const partition = partitionOf(repair.route);
    if (partition !== null) {
      const period = repair.period ?? partition.defaultPeriod(input.asOf);
      if (!partition.period.test(period)) throw new ReplayScopeError('a repair names a bad period');
      if (!partitions.includes(partition)) partitions.push(partition);
      repairs.push({ route: repair.route, period });
      continue;
    }
    if (manualRouteOf(repair.route) === null || repair.period !== null) {
      throw new ReplayScopeError('a repair names an unknown route');
    }
    repairs.push({ route: repair.route, period: '' });
  }
  return {
    states: [...new Set(input.states)].sort(byteOrder),
    partitions: partitions.sort((a, b) => byteOrder(a.id, b.id)),
    repairs: repairs.sort((a, b) => byteOrder(a.route, b.route) || byteOrder(a.period, b.period)),
  };
}

type Wanted = {
  key: OperationKey;
  source: 'weekly' | 'repair';
  notBefore: string;
  dueBy: string | null;
};

function keyOf(
  partition: Partition,
  state: string,
  period: string,
  inputHash: string,
): OperationKey {
  return {
    lane: partition.lane,
    publisher: partition.workflow,
    dataset: partition.steps.at(-1) ?? partition.job,
    parser: partition.job,
    rules: partition.rules,
    partition: partition.id,
    state,
    period,
    inputHash,
  };
}

function dueByOf(partition: Partition, notBefore: string): string | null {
  return partition.lane === 'live' ? iso(ms(notBefore) + 2 * partition.minutes * 60_000) : null;
}

/** A number in [0, JITTER_MINUTES) minutes, the same for the same operation and try. */
function jitterMs(op: string, tries: number): number {
  const value = Number.parseInt(digestOf({ op, tries }).slice(0, 8), 16);
  return (value % (JITTER_MINUTES * 60)) * 1000;
}

type Evaluation = {
  disposition: Exclude<Disposition, 'held' | 'superseded'>;
  reasons: string[];
  notBefore: string | null;
  evidence: 'verified' | 'unmeasured' | null;
  tries: number;
};

/** The runs that started inside an attempt's lease, for each attempt. */
function runsOfAttempt(op: OperationState, attempt: number, runs: readonly JobRun[]): JobRun[] {
  const entry = op.attempts[attempt - 1];
  if (entry === undefined) return [];
  return runs.filter(
    (run) => ms(run.startedAt) >= ms(entry.at) && ms(run.startedAt) < ms(entry.leaseUntil),
  );
}

function evaluate(
  op: OperationState,
  generation: number,
  partition: Partition,
  records: readonly RunEvidence[],
  loads: readonly WorkerLoad[],
  asOf: string,
): Evaluation {
  const now = ms(asOf);
  // A later generation's work can only be done by a run that started once its inputs were known.
  const from = generation === 1 ? ms(op.notBefore) : Math.max(ms(op.notBefore), ms(op.expectedAt));
  const runs = jobRuns(partition, op.key.state, records, asOf).filter(
    (run) => ms(run.startedAt) >= from,
  );
  const latest = op.attempts.at(-1);
  const eligible = runs.filter((run) => latest === undefined || ms(run.startedAt) >= ms(latest.at));
  const reasons: string[] = [];
  // A run that started before the newest attempt is that attempt's elder: its receipt is kept,
  // but it can neither finish the work nor replace what the newest attempt writes.
  if (runs.some((run) => !eligible.includes(run) && run.result.kind === 'success')) {
    reasons.push('late_receipt');
  }
  const success = eligible.find((run) => run.result.kind === 'success');
  if (success !== undefined && success.result.kind === 'success') {
    const zero = partition.unexplainedZero(success.result.counts);
    if (zero === true) {
      return {
        disposition: 'stopped',
        reasons: [...reasons, 'unexplained_zero'],
        notBefore: null,
        evidence: null,
        tries: op.attempts.length,
      };
    }
    let evidence: 'verified' | 'unmeasured' = zero === false ? 'verified' : 'unmeasured';
    if (partition.publishes !== null) {
      const load = loads
        .filter(
          (entry) =>
            entry.publisher === partition.publishes && ms(entry.at) >= ms(success.finishedAt),
        )
        .sort((a, b) => ms(a.at) - ms(b.at))[0];
      if (load?.status === 'failed') {
        return {
          disposition: 'stopped',
          reasons: [...reasons, 'load_failed'],
          notBefore: null,
          evidence: null,
          tries: op.attempts.length,
        };
      }
      if (load === undefined) evidence = 'unmeasured';
    }
    return { disposition: 'done', reasons, notBefore: null, evidence, tries: op.attempts.length };
  }
  if (eligible.some((run) => run.result.kind === 'running')) {
    return {
      disposition: 'in_flight',
      reasons: [...reasons, 'run_in_progress'],
      notBefore: null,
      evidence: null,
      tries: op.attempts.length,
    };
  }
  const failures: { at: number; errorClass: string | null }[] = [];
  for (const run of runs) {
    if (run.result.kind === 'failure')
      failures.push({ at: ms(run.finishedAt), errorClass: run.result.errorClass });
  }
  for (const attempt of op.attempts) {
    if (runsOfAttempt(op, attempt.attempt, runs).length > 0) continue;
    if (attempt.sent?.result === 'refused') {
      failures.push({ at: ms(attempt.at), errorClass: 'dispatch_refused' });
      continue;
    }
    const isLatest = attempt === latest;
    if (attempt.sent === null && now - ms(attempt.at) > CONFIRM_MINUTES * 60_000) {
      // Admitted, never recorded as sent: the sender stopped before or while dispatching.
      failures.push({ at: ms(attempt.at) + CONFIRM_MINUTES * 60_000, errorClass: 'lost' });
      continue;
    }
    if (isLatest && now < ms(attempt.leaseUntil)) {
      return {
        disposition: 'in_flight',
        reasons: [...reasons, attempt.sent === null ? 'unconfirmed' : 'awaiting_run'],
        notBefore: attempt.leaseUntil,
        evidence: null,
        tries: op.attempts.length,
      };
    }
    // The lease ran out with no run: GitHub cancelled or never started it.
    failures.push({ at: ms(attempt.leaseUntil), errorClass: 'lost' });
  }
  failures.sort((a, b) => a.at - b.at);
  const last = failures.at(-1);
  const tries = Math.max(op.attempts.length, failures.length);
  if (last === undefined) {
    if (now < ms(op.notBefore)) {
      return {
        disposition: 'not_yet_due',
        reasons,
        notBefore: op.notBefore,
        evidence: null,
        tries,
      };
    }
    if (op.source === 'weekly' && now < ms(op.notBefore) + partition.minutes * 60_000) {
      // The Monday run itself has until its time limit to do it.
      return {
        disposition: 'scheduled',
        reasons,
        notBefore: iso(ms(op.notBefore) + partition.minutes * 60_000),
        evidence: null,
        tries,
      };
    }
    return { disposition: 'due', reasons, notBefore: null, evidence: null, tries };
  }
  const kind = classifyFailure(last.errorClass);
  const cls = `class:${last.errorClass ?? 'none'}`;
  if (kind === 'invalid_schema' || kind === 'access_refused' || kind === 'unclassified') {
    return {
      disposition: 'stopped',
      reasons: [...reasons, kind, cls],
      notBefore: null,
      evidence: null,
      tries,
    };
  }
  if (kind === 'park') {
    const nextDay = new Date(last.at);
    const midnight = Date.UTC(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth(),
      nextDay.getUTCDate() + 1,
    );
    const until = last.errorClass === 'DailyCapError' ? midnight : null;
    if (until !== null && now >= until) {
      return {
        disposition: 'due',
        reasons: [...reasons, 'retry', cls],
        notBefore: null,
        evidence: null,
        tries,
      };
    }
    return {
      disposition: 'parked',
      reasons: [...reasons, 'waiting_input', cls],
      notBefore: until === null ? null : iso(until),
      evidence: null,
      tries,
    };
  }
  if (failures.length >= MAX_TRIES) {
    const next = op.source === 'weekly' ? iso(ms(op.notBefore) + 7 * 86_400_000) : null;
    return {
      disposition: 'parked',
      reasons: [...reasons, 'retries_exhausted', cls],
      notBefore: next,
      evidence: null,
      tries,
    };
  }
  const wait =
    last.at +
    BACKOFF_MINUTES * 60_000 * 2 ** (failures.length - 1) +
    jitterMs(op.op, failures.length);
  if (now < wait) {
    return {
      disposition: 'retry_wait',
      reasons: [...reasons, cls],
      notBefore: iso(wait),
      evidence: null,
      tries,
    };
  }
  return {
    disposition: 'due',
    reasons: [...reasons, 'retry', cls],
    notBefore: null,
    evidence: null,
    tries,
  };
}

/** The attempt still holding its resources: inside its lease, sent or not yet confirmed, no finished run. */
function activeAttempt(
  op: OperationState,
  partition: Partition,
  records: readonly RunEvidence[],
  asOf: string,
): OperationState['attempts'][number] | null {
  const latest = op.attempts.at(-1);
  if (latest === undefined || latest.sent?.result === 'refused') return null;
  if (ms(asOf) >= ms(latest.leaseUntil)) return null;
  if (latest.sent === null && ms(asOf) - ms(latest.at) > CONFIRM_MINUTES * 60_000) return null;
  const finished = runsOfAttempt(
    op,
    latest.attempt,
    jobRuns(partition, op.key.state, records, asOf),
  );
  return finished.some((run) => run.result.kind !== 'running') ? null : latest;
}

type Current = {
  state: OperationState;
  generation: number;
  persisted: boolean;
  superseded: { state: OperationState; generation: number }[];
};

function newOperation(wanted: Wanted, asOf: string): OperationState {
  return {
    op: operationIdOf(wanted.key),
    key: wanted.key,
    slot: slotOf(wanted.key),
    source: wanted.source,
    notBefore: wanted.notBefore,
    dueBy: wanted.dueBy,
    expectedAt: asOf,
    attempts: [],
  };
}

function laneOrder(lane: Lane): number {
  return LANES.indexOf(lane);
}

/** The dry plan. Throws ReplayScopeError for an empty, wide or unknown scope. */
export function planWork(input: PlanInput): ReplayPlan {
  const scope = readScope(input);
  const ledger = foldLedger(input.events);
  const inScope = (key: OperationKey): boolean =>
    scope.states.includes(key.state) &&
    scope.partitions.some((entry) => entry.id === key.partition);

  const wanted = new Map<string, Wanted>();
  const want = (entry: Wanted): void => {
    const slot = slotOf(entry.key);
    if (!wanted.has(slot)) wanted.set(slot, entry);
  };
  for (const partition of scope.partitions) {
    if (partition.source !== 'weekly') continue;
    for (const window of weeklyWindows(input.asOf, input.windowDays)) {
      for (const state of scope.states) {
        want({
          key: keyOf(partition, state, window.slice(0, 10), input.inputHashes[partition.id]),
          source: 'weekly',
          notBefore: window,
          dueBy: dueByOf(partition, window),
        });
      }
    }
  }
  for (const repair of scope.repairs) {
    const partition = partitionOf(repair.route);
    if (partition === null) continue;
    for (const state of scope.states) {
      want({
        key: keyOf(partition, state, repair.period, input.inputHashes[partition.id]),
        source: 'repair',
        notBefore: input.asOf,
        dueBy: dueByOf(partition, input.asOf),
      });
    }
  }

  const slots = new Map<string, OperationState[]>();
  for (const op of ledger.operations.values()) {
    if (!inScope(op.key)) continue;
    slots.set(op.slot, [...(slots.get(op.slot) ?? []), op]);
  }
  for (const slot of wanted.keys()) if (!slots.has(slot)) slots.set(slot, []);

  const evaluations = new Map<string, Evaluation>();
  const evaluationOf = (op: OperationState, generation: number): Evaluation => {
    const partition = partitionOf(op.key.partition);
    if (partition === null) throw new ReplayScopeError('an operation names an unknown partition');
    const cached = evaluations.get(op.op);
    if (cached !== undefined) return cached;
    const value = evaluate(op, generation, partition, input.records, input.workerLoads, input.asOf);
    evaluations.set(op.op, value);
    return value;
  };

  const currents: Current[] = [];
  for (const [slot, list] of [...slots].sort(([a], [b]) => byteOrder(a, b))) {
    const persisted = [...list].sort(
      (a, b) => ms(a.expectedAt) - ms(b.expectedAt) || byteOrder(a.op, b.op),
    );
    const generations = new Map(persisted.map((op, index) => [op.op, index + 1]));
    const sample = wanted.get(slot) ?? null;
    const partitionId = (sample?.key ?? persisted[0]?.key)?.partition;
    if (partitionId === undefined) continue;
    const hash = input.inputHashes[partitionId];
    const matching = persisted.find((op) => op.key.inputHash === hash);
    const latest = persisted.at(-1);
    let current: OperationState;
    let isNew = false;
    if (matching !== undefined) {
      current = matching;
    } else if (latest === undefined) {
      if (sample === null) continue;
      current = newOperation(sample, input.asOf);
      isNew = true;
    } else {
      const repairAsked = sample?.source === 'repair';
      const latestDone =
        evaluationOf(latest, generations.get(latest.op) ?? 1).disposition === 'done';
      if (latestDone && !repairAsked) {
        // Finished work is not redone because its inputs moved on; a repair asks for that.
        current = latest;
      } else {
        current = newOperation(
          {
            key: { ...latest.key, inputHash: hash },
            source: latest.source,
            notBefore: latest.notBefore,
            dueBy: latest.dueBy,
          },
          input.asOf,
        );
        isNew = true;
      }
    }
    const generation = isNew ? persisted.length + 1 : (generations.get(current.op) ?? 1);
    currents.push({
      state: current,
      generation,
      persisted: !isNew,
      superseded: persisted
        .filter((op) => op.op !== current.op)
        .map((op) => ({ state: op, generation: generations.get(op.op) ?? 1 })),
    });
  }

  // What holds resources now: every attempt in flight, in scope or not, superseded or current.
  const active: ActiveRun[] = [];
  for (const op of ledger.operations.values()) {
    const partition = partitionOf(op.key.partition);
    if (partition === null) continue;
    const attempt = activeAttempt(op, partition, input.records, input.asOf);
    if (attempt === null) continue;
    const group = input.runGroups[partition.workflow];
    active.push({
      id: attemptIdOf(op.op, attempt.attempt),
      workflow: partition.workflow,
      runGroup:
        group === undefined
          ? partition.workflow
          : dispatchRunGroup(
              group,
              attempt.dispatch.inputs.command ?? '',
              attempt.dispatch.inputs.states ?? '',
            ),
      states: partition.stateResource === null ? [] : [op.key.state],
      stateResource: partition.stateResource,
      resources: partition.resources,
      endsBy: attempt.leaseUntil,
    });
  }
  active.sort((a, b) => byteOrder(a.id, b.id));

  const dispositions = new Map<string, OperationDisposition>();
  const record = (
    current: { state: OperationState; generation: number; persisted: boolean },
    disposition: Disposition,
    evaluation: Pick<Evaluation, 'reasons' | 'notBefore' | 'evidence' | 'tries'>,
  ): void => {
    dispositions.set(current.state.op, {
      op: current.state.op,
      partition: current.state.key.partition,
      lane: current.state.key.lane,
      state: current.state.key.state,
      period: current.state.key.period,
      generation: current.generation,
      persisted: current.persisted,
      disposition,
      reasons: evaluation.reasons,
      tries: evaluation.tries,
      attempts: current.state.attempts.length,
      not_before: evaluation.notBefore,
      evidence: evaluation.evidence,
      dispatch: null,
    });
  };

  const due: Current[] = [];
  const stopOf = (key: OperationKey): StopEvent | undefined =>
    ledger.stops.find((stop) =>
      stopCovers(stop.scope, { lane: key.lane, partition: key.partition, state: key.state }),
    );
  for (const current of currents) {
    for (const old of current.superseded) {
      if (dispositions.has(old.state.op)) continue;
      record({ ...old, persisted: true }, 'superseded', {
        reasons: ['newer_generation'],
        notBefore: null,
        evidence: null,
        tries: old.state.attempts.length,
      });
    }
    const evaluation = evaluationOf(current.state, current.generation);
    const reasons = [...evaluation.reasons];
    if (
      current.state.dueBy !== null &&
      evaluation.disposition !== 'done' &&
      ms(input.asOf) > ms(current.state.dueBy)
    ) {
      reasons.push('overdue');
    }
    const stop = stopOf(current.state.key);
    if (
      stop !== undefined &&
      (evaluation.disposition === 'due' || evaluation.disposition === 'retry_wait')
    ) {
      record(current, 'stopped', { ...evaluation, reasons: [...reasons, `stop:${stop.reason}`] });
      continue;
    }
    record(current, evaluation.disposition, { ...evaluation, reasons });
    if (evaluation.disposition === 'due') due.push(current);
  }

  // A publisher whose last release failed its load is frozen: nothing more is sent to it.
  const frozen = new Set<string>();
  for (const entry of dispositions.values()) {
    if (entry.disposition === 'stopped' && entry.reasons.includes('load_failed')) {
      const partition = partitionOf(entry.partition);
      if (partition !== null && partition.publishes !== null) frozen.add(partition.publishes);
    }
  }
  for (const stop of ledger.stops) {
    if (stop.reason !== 'load_failed') continue;
    for (const partition of PARTITIONS) {
      if (partition.publishes !== null && (stop.scope.partitions ?? []).includes(partition.id)) {
        frozen.add(partition.publishes);
      }
    }
  }

  const hold = (current: Current, reasons: readonly string[], notBefore: string | null): void => {
    const entry = dispositions.get(current.state.op);
    if (entry === undefined) return;
    dispositions.set(current.state.op, {
      ...entry,
      disposition: 'held',
      reasons: [...entry.reasons, ...reasons],
      not_before: notBefore,
    });
  };

  // Group due work by its dispatch: one partition, one set of period inputs.
  const groups = new Map<
    string,
    { partition: Partition; inputs: Record<string, string>; ops: Current[] }
  >();
  for (const current of due) {
    const partition = partitionOf(current.state.key.partition);
    if (partition === null) continue;
    if (partition.publishes !== null && frozen.has(partition.publishes)) {
      hold(current, ['publisher_frozen'], null);
      continue;
    }
    const inputs: Record<string, string> = { ...partition.periodInputs(current.state.key.period) };
    if (partition.dispatchCommand !== null) inputs.command = partition.dispatchCommand;
    const groupKey = digestOf({ partition: partition.id, inputs });
    const entry = groups.get(groupKey) ?? { partition, inputs, ops: [] };
    entry.ops.push(current);
    groups.set(groupKey, entry);
  }

  const requestOf = (
    id: string,
    partition: Partition,
    inputs: Record<string, string>,
    states: string,
    requestedAt: string,
  ): DispatchRequest => ({
    id,
    workflow: partition.workflow,
    command: inputs.command ?? partition.job,
    states,
    lane: partition.lane,
    requestedAt,
    minutes: partition.minutes,
    resources: partition.resources,
    stateResource: partition.stateResource,
    hosts: [],
  });
  const admission = {
    now: input.asOf,
    knownStates: input.knownStates,
    runGroups: input.runGroups,
    liveWindows: input.liveWindows,
    cooldowns: input.cooldowns,
    coordinated: input.coordinated,
  };

  type Candidate = {
    partition: Partition;
    inputs: Record<string, string>;
    states: string[];
    ops: Current[];
    requestedAt: string;
  };
  const candidates: Candidate[] = [];
  for (const group of [...groups.values()].sort(
    (a, b) =>
      byteOrder(a.partition.id, b.partition.id) ||
      byteOrder(digestOf(a.inputs), digestOf(b.inputs)),
  )) {
    // A state that one of its own conflicts holds waits alone; the rest go together.
    const free: Current[] = [];
    for (const current of group.ops) {
      const [decision] = admit({
        ...admission,
        requests: [
          requestOf(
            current.state.op,
            group.partition,
            group.inputs,
            current.state.key.state,
            current.state.expectedAt,
          ),
        ],
        active,
      });
      const own =
        decision?.verdict === 'hold'
          ? decision.reasons.filter((reason) => reason === 'state_busy' || reason === 'live_window')
          : [];
      if (decision?.verdict === 'hold' && own.length > 0) {
        hold(current, own, decision.notBefore);
      } else {
        free.push(current);
      }
    }
    // Work of one state in several periods with the same inputs is recovered by one run.
    const byState = new Map<string, Current[]>();
    for (const current of free) {
      const state = current.state.key.state;
      byState.set(state, [...(byState.get(state) ?? []), current]);
    }
    for (const list of splitIntoLists([...byState.keys()])) {
      const ops = list.split(',').flatMap((state) => byState.get(state) ?? []);
      const requestedAt = iso(Math.min(...ops.map((current) => ms(current.state.expectedAt))));
      candidates.push({
        partition: group.partition,
        inputs: group.inputs,
        states: list.split(','),
        ops,
        requestedAt,
      });
    }
  }

  const requestIds = candidates.map(
    (candidate) =>
      `dp-${digestOf({ workflow: candidate.partition.workflow, inputs: { ...candidate.inputs, states: candidate.states.join(',') } }).slice(0, 12)}`,
  );
  const decisions = admit({
    ...admission,
    requests: candidates.map((candidate, index) =>
      requestOf(
        requestIds[index] ?? '',
        candidate.partition,
        candidate.inputs,
        candidate.states.join(','),
        candidate.requestedAt,
      ),
    ),
    active,
  });
  const dispatches: ProposedDispatch[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const id = requestIds[index] ?? '';
    const decision = decisions.find((entry) => entry.id === id);
    if (decision === undefined || decision.verdict === 'reject') {
      for (const current of candidate.ops) {
        hold(
          current,
          decision === undefined
            ? ['no_decision']
            : decision.reasons.map((reason) => `rejected:${reason}`),
          null,
        );
      }
      continue;
    }
    if (decision.verdict === 'hold') {
      for (const current of candidate.ops) hold(current, decision.reasons, decision.notBefore);
      continue;
    }
    const inputs = { ...candidate.inputs, states: candidate.states.join(',') };
    dispatches.push({
      id,
      partition: candidate.partition.id,
      lane: candidate.partition.lane,
      workflow: candidate.partition.workflow,
      inputs,
      states: candidate.states,
      run_group: decision.runGroup,
      ops: candidate.ops.map((current) => current.state.op),
      minutes: candidate.partition.minutes,
      resources: [...candidate.partition.resources],
      line: dispatchLine(candidate.partition.workflow, inputs),
    });
    for (const current of candidate.ops) {
      const entry = dispositions.get(current.state.op);
      if (entry !== undefined) dispositions.set(current.state.op, { ...entry, dispatch: id });
    }
  }
  dispatches.sort(
    (a, b) =>
      laneOrder(a.lane) - laneOrder(b.lane) ||
      byteOrder(a.partition, b.partition) ||
      byteOrder(a.id, b.id),
  );

  const manual: ManualDispatch[] = [];
  for (const repair of scope.repairs) {
    const route = manualRouteOf(repair.route);
    if (route === null) continue;
    const inputs = { ...route.inputs, states: scope.states.join(',') };
    manual.push({
      route: route.id,
      workflow: route.workflow,
      inputs,
      reason: route.reason,
      line: dispatchLine(route.workflow, inputs),
    });
  }

  const operations = [...dispositions.values()].sort(
    (a, b) =>
      laneOrder(a.lane) - laneOrder(b.lane) ||
      byteOrder(a.partition, b.partition) ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.period, b.period) ||
      a.generation - b.generation ||
      byteOrder(a.op, b.op),
  );
  const writes: ExpectedEvent[] = currents
    .filter((current) => !current.persisted)
    .map((current) => ({
      version: 1 as const,
      kind: 'expected' as const,
      op: current.state.op,
      key: current.state.key,
      source: current.state.source,
      not_before: current.state.notBefore,
      due_by: current.state.dueBy,
      at: current.state.expectedAt,
    }))
    .sort((a, b) => byteOrder(a.op, b.op));
  const counts = Object.fromEntries(DISPOSITIONS.map((name) => [name, 0])) as Record<
    Disposition,
    number
  >;
  for (const entry of operations) counts[entry.disposition] += 1;

  const inputsDigest = digestOf({
    events: input.events.map((event) => digestOf(event)).sort(byteOrder),
    records: input.records.map((entry) => digestOf(entry)).sort(byteOrder),
    loads: input.workerLoads.map((entry) => digestOf(entry)).sort(byteOrder),
    liveWindows: input.liveWindows.map((entry) => digestOf(entry)).sort(byteOrder),
    cooldowns: input.cooldowns.map((entry) => digestOf(entry)).sort(byteOrder),
    inputHashes: input.inputHashes,
    coordinated: [...input.coordinated].sort(byteOrder),
  });
  const content = {
    version: 1 as const,
    as_of: input.asOf,
    scope: {
      states: scope.states,
      partitions: scope.partitions.map((entry) => entry.id),
      repairs: scope.repairs,
      window_days: input.windowDays,
    },
    inputs_digest: inputsDigest,
    operations,
    dispatches,
    manual,
    writes,
    counts,
    problems: [...ledger.problems],
  };
  return { id: planIdOf(input.asOf, content), ...content };
}

/** Every route the planner knows, supported or manual, for a usage line. */
export function routeIds(): string[] {
  return [...PARTITIONS.map((entry) => entry.id), ...MANUAL_ROUTES.map((entry) => entry.id)].sort(
    byteOrder,
  );
}

/**
 * A plan's decisions as a digest: what it disposes and proposes, without what persisting its own
 * expected work changes. The executor sends nothing when the decisions planned again differ.
 */
export function decisionsOf(plan: ReplayPlan): string {
  return digestOf({
    as_of: plan.as_of,
    scope: plan.scope,
    operations: plan.operations.map((entry) => ({ ...entry, persisted: null })),
    dispatches: plan.dispatches,
    manual: plan.manual,
    problems: plan.problems,
  });
}
