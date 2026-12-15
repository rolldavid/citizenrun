// `pnpm pipeline replay ...`: the recovery planner's commands. `plan` reads the ledger, the run
// records and the checkout and writes nothing; `shadow` persists the plan and its expected work and
// checks the cycle; `execute` sends at most a few dispatches of a shadowed plan, staging only;
// `stop` and `resume` hold and release planned work. None fetches from a source.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PIPELINE_STATES } from '../../lib/states.ts';
import type { RunContext } from '../../lib/runner.ts';
import { conflictMatrix, coordinatedResources, readWorkflowFacts } from '../resource-plan/index.ts';
import type { LiveWindow, RunGroup } from '../resource-plan/index.ts';
import type { Lane } from '../resource-plan/index.ts';
import { PARTITIONS, weeklyWindowStart } from './catalog.ts';
import { executePlan } from './executor.ts';
import type { Dispatcher, ExecuteResult } from './executor.ts';
import { foldLedger, stopIdOf } from './ledger.ts';
import type { StopEvent, StopScope } from './ledger.ts';
import { byteOrder, iso, ms } from './operation.ts';
import type { PartitionId } from './operation.ts';
import { DISPOSITIONS, decisionsOf, planWork } from './plan.ts';
import type { PlanInput, ReplayPlan, Repair } from './plan.ts';
import { shadowChecks } from './shadow.ts';
import type { ShadowRecord, WriteTally } from './shadow.ts';
import {
  MAX_RECORD_DAYS,
  readEvents,
  readPlan,
  readRunEvidence,
  readShadows,
  writeEvent,
  writePlan,
  writeShadow,
} from './store.ts';
import type { WriteOutcome } from './store.ts';

const DAY_MS = 86_400_000;
/** The Monday run's state jobs hold their states this long (its plan and results jobs). */
const MONDAY_MINUTES = 375;

export type ReplayScopeOptions = {
  readonly states: readonly string[];
  readonly partitions: readonly string[];
  readonly repairs: readonly Repair[];
  /** The plan's instant; the run's start when absent. */
  readonly asOf?: string;
  readonly windowDays: number;
  readonly repoRoot: string;
};

async function filesUnder(root: string, path: string): Promise<string[]> {
  const full = join(root, path);
  const info = await stat(full).catch(() => null);
  if (info === null) return [];
  if (info.isFile()) return [path];
  const out: string[] = [];
  for (const entry of (await readdir(full)).sort(byteOrder)) {
    out.push(...(await filesUnder(root, `${path}/${entry}`)));
  }
  return out;
}

/** The digest of the checked-in files under `paths`, by path then content: one input generation. */
export async function inputHashOf(root: string, paths: readonly string[]): Promise<string> {
  const hash = createHash('sha256');
  const files: string[] = [];
  for (const path of paths) files.push(...(await filesUnder(root, path)));
  for (const file of [...new Set(files)].sort(byteOrder)) {
    hash.update(`${file}\0`);
    hash.update(await readFile(join(root, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** The Monday runs of pipeline-results that hold every state: this week's and next week's. */
export function mondayWindows(asOf: string): LiveWindow[] {
  const start = ms(weeklyWindowStart(asOf));
  return [start, start + 7 * DAY_MS].map((from) => ({
    workflow: 'pipeline-results.yml',
    state: '*',
    from: iso(from),
    to: iso(from + MONDAY_MINUTES * 60_000),
  }));
}

type Checkout = {
  readonly facts: Awaited<ReturnType<typeof readWorkflowFacts>>;
  readonly inputHashes: Readonly<Record<PartitionId, string>>;
};

// A command reads its checkout once; a shadow plans the same checkout up to three times.
const checkouts = new Map<string, Promise<Checkout>>();

function readCheckout(root: string): Promise<Checkout> {
  const known = checkouts.get(root);
  if (known !== undefined) return known;
  const reading = (async (): Promise<Checkout> => {
    const inputHashes = {} as Record<PartitionId, string>;
    for (const partition of PARTITIONS) {
      inputHashes[partition.id] = await inputHashOf(root, partition.inputs);
    }
    return { facts: await readWorkflowFacts(root), inputHashes };
  })();
  checkouts.set(root, reading);
  return reading;
}

/** Everything the plan reads: the ledger, the run records, the checkout's workflows and inputs. */
export async function gatherPlanInput(
  ctx: RunContext,
  opts: ReplayScopeOptions,
): Promise<PlanInput> {
  const asOf = opts.asOf ?? ctx.now.toISOString();
  const events = await readEvents(ctx.bucket);
  const ledger = foldLedger(events);
  let from = ms(asOf) - opts.windowDays * DAY_MS;
  for (const op of ledger.operations.values()) {
    if (opts.states.includes(op.key.state)) from = Math.min(from, ms(op.notBefore));
  }
  from = Math.max(from, ms(asOf) - MAX_RECORD_DAYS * DAY_MS);
  const records = (await readRunEvidence(ctx.bucket, iso(from), asOf)).filter(
    (record) => ms(record.started_at) <= ms(asOf),
  );
  const { facts, inputHashes } = await readCheckout(opts.repoRoot);
  const runGroups: Record<string, RunGroup> = {};
  for (const entry of facts) runGroups[entry.workflow] ??= entry.runGroup;
  return {
    asOf,
    states: opts.states,
    partitions: opts.partitions,
    repairs: opts.repairs,
    windowDays: opts.windowDays,
    inputHashes,
    events,
    records,
    // Worker load receipts come from the worker's lane; until one is supplied, loads are unmeasured.
    workerLoads: [],
    liveWindows: mondayWindows(asOf),
    cooldowns: [],
    runGroups,
    coordinated: coordinatedResources(conflictMatrix(facts)),
    knownStates: PIPELINE_STATES.map((entry) => entry.code),
  };
}

export async function runReplayPlan(
  ctx: RunContext,
  opts: ReplayScopeOptions,
): Promise<ReplayPlan> {
  return planWork(await gatherPlanInput(ctx, opts));
}

function sameDecisions(a: ReplayPlan, b: ReplayPlan): boolean {
  return decisionsOf(a) === decisionsOf(b);
}

export type ShadowResult = { readonly plan: ReplayPlan; readonly shadow: ShadowRecord };

/**
 * Persists the plan and its expected work, then checks the cycle. `interruption` stops after half
 * of the expected work, plans again from what the ledger then holds, writes the rest, and requires
 * the second pass to write exactly the rest and the result to decide as the first plan did. An
 * interruption with fewer than two writes proves nothing and does not pass.
 */
export async function runReplayShadow(
  ctx: RunContext,
  opts: ReplayScopeOptions & { readonly cycle: 'normal' | 'interruption' },
): Promise<ShadowResult> {
  const input = await gatherPlanInput(ctx, opts);
  const plan = planWork(input);
  await writePlan(ctx.bucket, plan);
  const tally = { written: 0, unchanged: 0 };
  const count = (outcome: WriteOutcome): void => {
    if (outcome === 'written') tally.written += 1;
    else tally.unchanged += 1;
  };
  let resumed = true;
  if (opts.cycle === 'normal') {
    for (const event of plan.writes) count(await writeEvent(ctx.bucket, event));
  } else {
    const half = Math.floor(plan.writes.length / 2);
    for (const event of plan.writes.slice(0, half)) count(await writeEvent(ctx.bucket, event));
    // The run stops here; the next pass knows only what the ledger holds.
    const second = planWork({ ...input, events: await readEvents(ctx.bucket) });
    const rest = plan.writes.slice(half).map((event) => event.op);
    resumed =
      plan.writes.length >= 2 &&
      second.writes.map((event) => event.op).join(',') === rest.join(',');
    for (const event of second.writes) count(await writeEvent(ctx.bucket, event));
    const third = planWork({ ...input, events: await readEvents(ctx.bucket) });
    resumed = resumed && third.writes.length === 0 && sameDecisions(third, plan);
  }
  const shadows = await readShadows(ctx.bucket);
  const sameScope = (shadow: ShadowRecord): boolean =>
    shadow.states.join(',') === plan.scope.states.join(',') &&
    shadow.partitions.join(',') === plan.scope.partitions.join(',') &&
    ms(shadow.as_of) < ms(plan.as_of);
  const before = shadows.filter(sameScope).at(-1);
  const previous = before === undefined ? null : await readPlan(ctx.bucket, before.plan);
  const checks = shadowChecks(plan, previous, tally satisfies WriteTally, resumed);
  const shadow: ShadowRecord = {
    version: 1,
    plan: plan.id,
    as_of: plan.as_of,
    cycle: opts.cycle,
    states: plan.scope.states,
    partitions: plan.scope.partitions,
    checks,
    writes: tally,
    passed: Object.values(checks).every(Boolean),
  };
  await writeShadow(ctx.bucket, shadow);
  return { plan, shadow };
}

/** A plan id the store does not hold. */
export class ReplayPlanMissing extends Error {
  override readonly name = 'ReplayPlanMissing';
}

const execFileAsync = promisify(execFile);

/** Runs a dispatch on main through the GitHub command line of the machine it runs on. */
export function ghDispatcher(): Dispatcher {
  return {
    mode: 'gh',
    async send(dispatch) {
      const fields = Object.keys(dispatch.inputs)
        .sort(byteOrder)
        .flatMap((name) => ['-f', `${name}=${dispatch.inputs[name] ?? ''}`]);
      try {
        await execFileAsync(
          'gh',
          ['workflow', 'run', dispatch.workflow, '--ref', 'main', ...fields],
          {
            timeout: 60_000,
          },
        );
        return { result: 'sent', errorClass: null };
      } catch {
        return { result: 'refused', errorClass: 'GhDispatchError' };
      }
    },
  };
}

/** Prints the dispatches and sends none: the default, and the fallback. */
export const MANUAL_DISPATCHER: Dispatcher = {
  mode: 'manual',
  send: () => Promise.resolve({ result: 'refused', errorClass: 'ManualDispatch' }),
};

export async function runReplayExecute(
  ctx: RunContext,
  opts: {
    readonly plan: string;
    readonly max: number;
    readonly dispatcher: Dispatcher;
    readonly repoRoot: string;
  },
): Promise<ExecuteResult> {
  const plan = await readPlan(ctx.bucket, opts.plan);
  if (plan === null) throw new ReplayPlanMissing(`no replay plan ${opts.plan}`);
  const input = await gatherPlanInput(ctx, {
    states: plan.scope.states,
    partitions: plan.scope.partitions,
    repairs: plan.scope.repairs.map((repair) => ({
      route: repair.route,
      period: repair.period === '' ? null : repair.period,
    })),
    asOf: plan.as_of,
    windowDays: plan.scope.window_days,
    repoRoot: opts.repoRoot,
  });
  const fresh = planWork(input);
  return executePlan({
    plan,
    fresh,
    now: ctx.now.toISOString(),
    shadows: await readShadows(ctx.bucket),
    max: opts.max,
    dispatcher: opts.dispatcher,
    readStops: async () => foldLedger(await readEvents(ctx.bucket)).stops,
    writeEvent: (event) => writeEvent(ctx.bucket, event),
  });
}

/** Holds every planned operation the scope covers until it is lifted. */
export async function runReplayStop(ctx: RunContext, scope: StopScope): Promise<StopEvent> {
  const at = ctx.now.toISOString();
  const stop: StopEvent = {
    version: 1,
    kind: 'stop',
    id: stopIdOf(scope, 'operator', at),
    at,
    scope,
    reason: 'operator',
  };
  await writeEvent(ctx.bucket, stop);
  return stop;
}

/** Lifts every active stop whose states are exactly these (null: the stops of every state). */
export async function runReplayResume(
  ctx: RunContext,
  states: readonly string[] | null,
): Promise<string[]> {
  const wanted = states === null ? null : [...states].sort(byteOrder).join(',');
  const lifted: string[] = [];
  for (const stop of foldLedger(await readEvents(ctx.bucket)).stops) {
    const held =
      stop.scope.states === null ? null : [...stop.scope.states].sort(byteOrder).join(',');
    if (held !== wanted) continue;
    await writeEvent(ctx.bucket, {
      version: 1,
      kind: 'lift',
      stop: stop.id,
      at: ctx.now.toISOString(),
    });
    lifted.push(stop.id);
  }
  return lifted;
}

/** The plan as log lines: state codes, partitions, periods, counts and dispatch lines only. */
export function replayPlanLines(plan: ReplayPlan): string[] {
  const lines = [
    `replay plan ${plan.id} as of ${plan.as_of}`,
    `scope states ${plan.scope.states.join(',')} partitions ${plan.scope.partitions.join(',')}`,
    `counts ${DISPOSITIONS.map((name) => `${name}=${String(plan.counts[name])}`).join(' ')}`,
  ];
  for (const entry of plan.operations) {
    const reasons = entry.reasons.length === 0 ? '' : ` ${entry.reasons.join(',')}`;
    lines.push(
      `op ${entry.partition} ${entry.state} ${entry.period} g${String(entry.generation)} ${entry.disposition}${reasons}`,
    );
  }
  for (const dispatch of plan.dispatches) lines.push(`dispatch ${dispatch.id} ${dispatch.line}`);
  for (const manual of plan.manual)
    lines.push(`manual ${manual.route} ${manual.reason} ${manual.line}`);
  for (const problem of plan.problems) lines.push(`problem ${problem}`);
  return lines;
}

export function replayShadowLines(result: ShadowResult): string[] {
  const { shadow } = result;
  return [
    ...replayPlanLines(result.plan),
    `shadow ${shadow.cycle} ${shadow.passed ? 'passed' : 'failed'} written=${String(shadow.writes.written)} unchanged=${String(shadow.writes.unchanged)}`,
    ...Object.entries(shadow.checks).map(([name, ok]) => `check ${name} ${ok ? 'ok' : 'failed'}`),
  ];
}

export function replayExecuteLines(result: ExecuteResult): string[] {
  return [
    ...result.refused.map((reason) => `refused ${reason}`),
    ...result.sent.map(
      (entry) =>
        `sent ${entry.dispatch} ${entry.result.result}${entry.result.errorClass === null ? '' : ` ${entry.result.errorClass}`}`,
    ),
    ...result.skipped.map((entry) => `skipped ${entry.dispatch} ${entry.reason}`),
    ...result.manual.map((line) => `manual ${line}`),
  ];
}

/** The lanes a stop may name. */
export function readLanes(value: string): Lane[] | null {
  const lanes = value.split(',');
  const known: readonly string[] = ['live', 'current', 'correction', 'history'];
  return lanes.every((lane) => known.includes(lane)) ? [...new Set(lanes as Lane[])] : null;
}
